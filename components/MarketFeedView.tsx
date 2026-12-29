import React, { useEffect, useRef, useState } from 'react';
import { Activity, LockKeyhole, RefreshCw, Radio, ShieldCheck, Clock, ChartCandlestick, ArrowRight } from 'lucide-react';
import { BrokerCandleChart } from './FuturesDecisionPanel';
import TradingViewResearchView from './TradingViewResearchView';
import TauricResearchPanel from './TauricResearchPanel';

type DesktopQuote={price:number;receivedAt:number};
type Feed = {status:'available'; source:'Massive'|'NinjaTrader Desktop'; product:string; ticker:string; expiry:string|null;
  mode:'historical'|'delayed'|'realtime'|'desktop'; interval:'1min'; bars:{time:number;open:number;high:number;low:number;close:number;volume:number}[];
  retrievedAt:number; lastBarEnd:number; delaySeconds:number|null; stale:boolean; executionEnabled:false;
  generatedAt?:number; quote?:{last:DesktopQuote|null;bid:DesktopQuote|null;ask:DesktopQuote|null}; research?:{interval:'5m'|'15m';barCount:number;asOf:number;verdict:string;score:number;rsi:number}[]};
type Connection = {origin:string; passcode:string};
const fmt = (n:number) => n.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
const malta = (ms:number) => new Date(ms).toLocaleString('en-GB',{timeZone:'Europe/Malta'});
// Session memory only: never write the passcode, prices or licensed charts to persistent storage.
let activeConnection:Connection|null = null;
const field = 'w-full rounded-lg border border-white/10 bg-[#0b0e12] px-3 py-2.5 text-sm text-slate-100';

function validFeed(value: unknown): value is Feed {
  const x = value as Feed;
  const now=Date.now(),desktop=x?.source==='NinjaTrader Desktop';
  const validQuote=(q:DesktopQuote|null)=>q===null||!!q&&Number.isFinite(q.price)&&q.price>0&&Number.isSafeInteger(q.receivedAt)&&q.receivedAt>0&&q.receivedAt<=now+2000;
  if(!x||x.status!=='available'||x.product!=='COMEX Gold futures'||x.interval!=='1min'||x.executionEnabled!==false||typeof x.stale!=='boolean'||!Number.isSafeInteger(x.lastBarEnd)||!Number.isSafeInteger(x.retrievedAt)||x.retrievedAt>now+5000||x.lastBarEnd>now+5000)return false;
  if(desktop){
    if(x.mode!=='desktop'||x.expiry!==null||x.delaySeconds!==null||!(/^(GC|MGC) (0[1-9]|1[0-2])-\d{2}$/.test(x.ticker))||!Number.isSafeInteger(x.generatedAt)||x.generatedAt>now+5000||!x.quote||!validQuote(x.quote.last)||!validQuote(x.quote.bid)||!validQuote(x.quote.ask)||(x.quote.bid&&x.quote.ask&&x.quote.bid.price>x.quote.ask.price))return false;
    if(!Array.isArray(x.research)||x.research.length>2||!x.research.every(r=>['5m','15m'].includes(r.interval)&&Number.isSafeInteger(r.barCount)&&r.barCount>=200&&Number.isSafeInteger(r.asOf)&&r.asOf<=x.lastBarEnd&&typeof r.verdict==='string'&&Number.isFinite(r.score)&&Math.abs(r.score)<=100&&Number.isFinite(r.rsi)&&r.rsi>=0&&r.rsi<=100))return false;
  } else if (x.source!=='Massive'||!(/^GC[FGHJKMNQUVXZ][0-9]{1,4}$/.test(x.ticker))||!['historical','delayed','realtime'].includes(x.mode)||x.delaySeconds!==({historical:28800,delayed:600,realtime:0}[x.mode]))return false;
  return Array.isArray(x.bars)&&x.bars.length>0&&x.bars.length<=(desktop?240:120)&&x.bars.every((b,i)=>Number.isSafeInteger(b.time)&&b.time%60000===0&&b.time+60000<=x.lastBarEnd&&(!i||x.bars[i-1].time<b.time)&&[b.open,b.high,b.low,b.close].every(n=>Number.isFinite(n)&&n>0)&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&Number.isSafeInteger(b.volume)&&b.volume>=0)&&x.bars.at(-1)!.time+60000===x.lastBarEnd;
}
function validateOrigin(raw:string) {
  const u=new URL(raw.trim()||window.location.origin);
  const local=u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname);
  if ((!local&&u.protocol!=='https:')||u.username||u.password||u.search||u.hash||u.pathname!=='/') throw new Error('address');
  return u.origin;
}
async function requestFeed(c:Connection,signal:AbortSignal){
  const url=c.origin+'/api/market-feed',headers={Authorization:'Bearer '+c.passcode,Accept:'application/json','Cache-Control':'no-store'};
  const cap=(window as any).Capacitor;
  if(cap?.isNativePlatform?.()){
    if(!cap.Plugins?.CapacitorHttp?.request)throw Error('Native HTTP unavailable');
    const r=await cap.Plugins.CapacitorHttp.request({url,method:'GET',headers,disableRedirects:true,connectTimeout:10000,readTimeout:12000,responseType:'json'});
    if(signal.aborted||r.url&&new URL(r.url).origin!==c.origin)throw Error('Cancelled or redirected');
    return {status:r.status,data:r.data};
  }
  const r=await fetch(url,{headers,cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer',signal});
  return {status:r.status,data:r.ok?await r.json():null};
}

export default function MarketFeedView({profile}:{profile:string|null}) {
  const [connection,setConnection] = useState<Connection|null>(activeConnection);
  const [origin,setOrigin]=useState(activeConnection?.origin||'');
  const [passcode,setPasscode]=useState('');
  const [feed,setFeed]=useState<Feed|null>(null);
  const [status,setStatus]=useState('Not connected');
  const [loading,setLoading]=useState(false);
  const [now,setNow]=useState(Date.now());
  const [research,setResearch]=useState(false);
  const settingsRef=useRef<HTMLDetailsElement>(null);
  const abort=useRef<AbortController|null>(null);
  const generation=useRef(0);
  const pendingRef=useRef(false);
  const sourceRef=useRef<string|null>(null);
  const attemptRef=useRef(0);

  const refresh=async(c:Connection) => {
    abort.current?.abort();
    const id=++generation.current;
    const controller=new AbortController();
    abort.current=controller;
    setLoading(true);pendingRef.current=true;attemptRef.current=Date.now();
    const timeout=window.setTimeout(()=>controller.abort(),15000);
    try {
      const response=await requestFeed(c,controller.signal);
      if (id!==generation.current) return;
      if (response.status!==200) {
        setFeed(null);
        setStatus(response.status===401?'Access denied. Check your passcode.':response.status===503?'Not activated':'Feed unavailable');
        return;
      }
      const result=response.data;
      if(id!==generation.current) return;
      if(!validFeed(result)) throw new Error('invalid');
      sourceRef.current=result.source;setFeed(result); setStatus('Connected'); setNow(Date.now());
    } catch { if(id===generation.current){setFeed(null);setStatus('Feed unavailable');} }
    finally {window.clearTimeout(timeout);if(id===generation.current){setLoading(false);pendingRef.current=false;}}
  };
  useEffect(()=>{
    if(!connection)return;
    void refresh(connection);
    const interval=window.setInterval(()=>{if(!document.hidden&&!pendingRef.current&&Date.now()-attemptRef.current>=(sourceRef.current==='NinjaTrader Desktop'?3000:30000))void refresh(connection);},3000);
    const timer=window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>{++generation.current;pendingRef.current=false;abort.current?.abort();window.clearInterval(interval);window.clearInterval(timer);};
  },[connection]);

  const connect=(event:React.FormEvent)=>{
    event.preventDefault();
    try {
      const address=validateOrigin(origin);
      const u=new URL(address);
      if(u.protocol!=='https:' && !(u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))throw new Error('address');
      if(passcode.length<32) {setStatus('Enter your private access passcode.');return;}
      const next={origin:address,passcode};
      setFeed(null);sourceRef.current=null;setStatus('Connecting…');activeConnection=next;setConnection(next);setPasscode('');
    } catch {setStatus('Enter a valid secure address.');}
  };
  const disconnect=()=>{++generation.current;pendingRef.current=false;sourceRef.current=null;abort.current?.abort();activeConnection=null;setConnection(null);setFeed(null);setLoading(false);setStatus('Not connected');setPasscode('');};
  const latest=feed?.bars.at(-1);
  const desktop=feed?.source==='NinjaTrader Desktop';
  const liveQuote=(q?:DesktopQuote|null)=>!!q&&now-q.receivedAt>=0&&now-q.receivedAt<=15000?q:null;
  const stale=!!feed&&(feed.stale||now-feed.lastBarEnd>(feed.delaySeconds??0)*1000+180000||now-feed.retrievedAt>90000||(desktop&&(now-(feed.generatedAt??0)>10000||!liveQuote(feed.quote?.last))));
  const mode=desktop?'Desktop updates · delay unverified':feed?.mode==='realtime'?'Real-time source · completed candles':feed?.mode==='delayed'?'10-minute delayed':'Historical · 8-hour delay';
  return <section className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6 lg:p-8" aria-label="COMEX market feed">
    <div className="market-summary quote-card rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs text-gold-400 flex gap-2 items-center"><Activity className="h-4 w-4"/> COMEX</p><h1 className="mt-1 text-2xl sm:text-3xl font-display font-extrabold">Gold futures</h1><p className="mt-1 text-xs text-slate-400">Contract market data · COMEX</p></div>
        <span className={'rounded-full border px-3 py-1 text-xs '+ (feed&&!stale&&!desktop?'border-emerald-500/30 text-emerald-300':'border-amber-500/30 text-amber-300')}>{feed?stale?'Stale / market closed':mode:loading?'Connecting…':status}</span>
      </div>
      {feed && latest ? <>
        <div className="flex flex-wrap justify-between gap-4">
          <div><p className="text-xs text-slate-400">{feed.ticker} · Latest completed 1-min close</p><div className="my-2 font-display text-4xl sm:text-5xl font-extrabold text-gold-300 tabular-nums">${fmt(latest.close)}</div><p className="mt-1 text-xs text-slate-400">{malta(feed.lastBarEnd)} Malta</p></div>
          <div className="text-xs text-slate-400 space-y-1"><div>Volume · {latest.volume.toLocaleString('en-GB')} contracts</div>{feed.expiry&&<div>Last trade date · {feed.expiry}</div>}<div>Source · {feed.source}</div></div>
        </div>
        {desktop&&<div className="grid gap-2 sm:grid-cols-3">{(['last','bid','ask'] as const).map(k=>{const q=stale?null:liveQuote(feed.quote?.[k]);return <div key={k} className="macro-tile"><div className="text-xs text-slate-400">{k==='last'?'Last received':k==='bid'?'Bid received':'Ask received'}</div><div className="mt-1 text-xl font-mono font-bold">{q?'$'+fmt(q.price):'—'}</div><div className="text-[11px] text-slate-500">{q?malta(q.receivedAt)+' Malta':'No recent update'}</div></div>;})}</div>}
        <BrokerCandleChart candles={feed.bars.map(b=>({...b,closeTime:b.time+60000}))}/>
        {desktop&&<section className="rounded-xl border border-white/10 p-4 space-y-3"><h2 className="font-semibold text-sm text-gold-300">Desktop chart analysis · read-only</h2>{!stale&&feed.research?.length?<div className="grid gap-2 sm:grid-cols-2">{feed.research.map(r=><div key={r.interval} className="macro-tile"><div className="text-xs text-slate-400">{r.interval} · {r.barCount} completed bars</div><div className="mt-1 font-semibold">{r.verdict} bias · score {r.score}</div><p className="text-xs text-slate-400">RSI {r.rsi.toFixed(1)} · {malta(r.asOf)} Malta</p></div>)}</div>:<p className="text-xs text-slate-400">{stale?'Analysis paused while updates are stale.':'Waiting for at least 200 complete 5m or 15m candles. Load more 1m history in NinjaTrader.'}</p>}<p className="text-xs text-amber-300">Technical research, not a confirmed trading signal. Provider entitlement, delay and playback state are unverified.</p></section>}
        <p className="text-xs text-slate-400">{desktop?'Refreshes about every 3 seconds while open. Quote times are local receipt times, not exchange timestamps. No execution or automatic trading alerts.':'Refreshes every 30 seconds while open. Completed candles, not an executable quote or tick stream. Existing alerts and strategies are unchanged.'}</p>
      </> : <div className="rounded-xl border border-white/[0.08] bg-[#0b111b]/80 p-5 sm:p-8">
        <div className="flex items-start gap-4">
          <span className="notice-icon notice-amber"><Radio className="h-5 w-5"/></span>
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold">No verified COMEX feed</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">Connect your licensed feed or your own NinjaTrader Desktop chart to view gold futures prices and completed candles.</p>
            <button type="button" className="primary-btn mt-4" onClick={()=>{if(settingsRef.current){settingsRef.current.open=true;settingsRef.current.scrollIntoView({block:'nearest',behavior:'smooth'});}}}>Set up connection <ArrowRight className="h-4 w-4"/></button>
          </div>
        </div>
        <div className="mt-5 grid gap-2 sm:grid-cols-3">
          {([{icon:ChartCandlestick,title:'Contract candles',detail:'Actual exchange OHLCV'},{icon:Clock,title:'Freshness',detail:'Provider time in Malta'},{icon:ShieldCheck,title:'Read-only',detail:'No order execution'}]).map(({icon:Icon,title,detail})=><div key={title} className="macro-tile flex items-center gap-3"><Icon className="h-5 w-5 shrink-0 text-gold-300"/><div><div className="text-xs font-semibold">{title}</div><div className="mt-0.5 text-[11px] text-slate-400">{detail}</div></div></div>)}
        </div>
        <p className="mt-4 text-xs text-amber-300">Delayed research is still available on the desk. A verified live trading quote is required for confirmed trade alerts.</p>
      </div>}
      {connection&&<div className="flex gap-2"><button type="button" disabled={loading} onClick={()=>void refresh(connection)} className="rounded-lg border border-white/10 px-4 py-2 text-xs inline-flex items-center gap-2"><RefreshCw className="h-4 w-4"/> Refresh</button><button type="button" onClick={disconnect} className="rounded-lg border border-white/10 px-4 py-2 text-xs">Disconnect</button></div>}
      <details ref={settingsRef} className="border-t border-white/10 pt-3">
        <summary className="cursor-pointer text-sm text-slate-300 font-medium"><LockKeyhole className="inline h-4 w-4 mr-2"/> Private feed settings</summary>
        <form className="mt-4 max-w-md space-y-3" onSubmit={connect}>
          <label className="block text-xs text-slate-400">Private connection address (optional)<input className={field} type="url" value={origin} onChange={e=>setOrigin(e.target.value)} placeholder="Use this website if left blank" autoComplete="off"/></label>
          <label className="block text-xs text-slate-400">Access passcode<input className={field} type="password" value={passcode} onChange={e=>setPasscode(e.target.value)} required autoComplete="off"/></label>
          <button type="submit" className="rounded-lg bg-gold-500 px-4 py-2 text-sm text-canvas font-semibold">Connect feed</button>
          <p className="text-xs text-slate-400">For NinjaTrader Desktop, use your laptop’s local Aurum address or your private HTTPS address on Android. Your passcode stays in this session.</p>
        </form>
      </details>
    </div>
    {profile!==null&&<TauricResearchPanel key={profile} profile={profile}/>}
    <details className="rounded-xl border border-white/[0.09] bg-[#11161d] p-4" onToggle={e=>setResearch(e.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-medium text-slate-300">Personal TradingView research</summary>
      {research&&<TradingViewResearchView/>}
    </details>
  </section>;
}
