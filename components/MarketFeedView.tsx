import React, { useEffect, useRef, useState } from 'react';
import { Activity, LockKeyhole, RefreshCw, Radio, ShieldCheck, Clock, ChartCandlestick, ArrowRight } from 'lucide-react';
import { BrokerCandleChart } from './FuturesDecisionPanel';
import TradingViewResearchView from './TradingViewResearchView';
import TauricResearchPanel from './TauricResearchPanel';

type Feed = {status:'available'; source:string; product:string; ticker:string; expiry:string;
  mode:'historical'|'delayed'|'realtime'; interval:'1min'; bars:{time:number;open:number;high:number;low:number;close:number;volume:number}[];
  retrievedAt:number; lastBarEnd:number; delaySeconds:number; stale:boolean; executionEnabled:false};
type Connection = {origin:string; passcode:string};
const fmt = (n:number) => n.toLocaleString('en-GB',{minimumFractionDigits:2,maximumFractionDigits:2});
const malta = (ms:number) => new Date(ms).toLocaleString('en-GB',{timeZone:'Europe/Malta'});
// Session memory only: never write the passcode, prices or licensed charts to persistent storage.
let activeConnection:Connection|null = null;
const field = 'w-full rounded-lg border border-white/10 bg-[#0b0e12] px-3 py-2.5 text-sm text-slate-100';

function validFeed(value: unknown): value is Feed {
  const x = value as Feed;
  return !!x && x.status==='available' && x.source==='Massive' && x.product==='COMEX Gold futures' &&
    /^GC[FGHJKMNQUVXZ][0-9]{1,4}$/.test(x.ticker) && ['historical','delayed','realtime'].includes(x.mode) &&
    x.interval==='1min' && x.executionEnabled===false && Number.isFinite(x.lastBarEnd) &&
    Number.isFinite(x.retrievedAt) && x.lastBarEnd<=Date.now()+5000 &&
    x.delaySeconds===({historical:28800,delayed:600,realtime:0}[x.mode]) &&
    Array.isArray(x.bars) && x.bars.length>0 && x.bars.length<=120 &&
    x.bars.every((b,i)=>Number.isFinite(b.time)&& b.time+60000<=x.lastBarEnd &&
      (!i||x.bars[i-1].time<b.time)&&[b.open,b.high,b.low,b.close].every(n=>Number.isFinite(n)&&n>0) &&
      b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&Number.isSafeInteger(b.volume)&&b.volume>=0) &&
    x.bars.at(-1)!.time+60000===x.lastBarEnd;
}
function validateOrigin(raw:string) {
  if (!raw.trim()) return window.location.origin;
  const u = new URL(raw.trim());
  if (u.protocol!=='https:' || u.username || u.password || u.search || u.hash || u.pathname!=='/') throw new Error('address');
  return u.origin;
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

  const refresh=async(c:Connection) => {
    abort.current?.abort();
    const id=++generation.current;
    const controller=new AbortController();
    abort.current=controller;
    setLoading(true);
    const timeout=window.setTimeout(()=>controller.abort(),15000);
    try {
      const response=await fetch(c.origin+'/api/market-feed',{headers:{Authorization:'Bearer '+c.passcode},
        cache:'no-store', credentials:'omit', redirect:'error', signal:controller.signal});
      if (id!==generation.current) return;
      if (!response.ok) {
        setFeed(null);
        setStatus(response.status===401?'Access denied. Check your passcode.':response.status===503?'Not activated':'Feed unavailable');
        return;
      }
      const result=await response.json();
      if(id!==generation.current) return;
      if(!validFeed(result)) throw new Error('invalid');
      setFeed(result); setStatus('Connected'); setNow(Date.now());
    } catch { if(id===generation.current){setFeed(null);setStatus('Feed unavailable');} }
    finally {window.clearTimeout(timeout);if(id===generation.current)setLoading(false);}
  };
  useEffect(()=>{
    if(!connection)return;
    void refresh(connection);
    const interval=window.setInterval(()=>{if(!document.hidden)void refresh(connection);},30000);
    const timer=window.setInterval(()=>setNow(Date.now()),5000);
    return ()=>{++generation.current;abort.current?.abort();window.clearInterval(interval);window.clearInterval(timer);};
  },[connection]);

  const connect=(event:React.FormEvent)=>{
    event.preventDefault();
    try {
      const address=validateOrigin(origin);
      const u=new URL(address);
      if(u.protocol!=='https:' && !(u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))throw new Error('address');
      if(passcode.length<32) {setStatus('Enter your private access passcode.');return;}
      const next={origin:address,passcode};
      setFeed(null);setStatus('Connecting…');activeConnection=next;setConnection(next);setPasscode('');
    } catch {setStatus('Enter a valid secure address.');}
  };
  const disconnect=()=>{++generation.current;abort.current?.abort();activeConnection=null;setConnection(null);setFeed(null);setLoading(false);setStatus('Not connected');setPasscode('');};
  const latest=feed?.bars.at(-1);
  const stale=!!feed&&(feed.stale||now-feed.lastBarEnd>feed.delaySeconds*1000+180000||now-feed.retrievedAt>90000);
  const mode=feed?.mode==='realtime'?'Real-time source · completed candles':feed?.mode==='delayed'?'10-minute delayed':'Historical · 8-hour delay';
  return <section className="mx-auto max-w-6xl space-y-4 p-3 sm:p-6 lg:p-8" aria-label="COMEX market feed">
    <div className="market-summary quote-card rounded-2xl p-4 sm:p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><p className="text-xs text-gold-400 flex gap-2 items-center"><Activity className="h-4 w-4"/> COMEX</p><h1 className="mt-1 text-2xl sm:text-3xl font-display font-extrabold">Gold futures</h1><p className="mt-1 text-xs text-slate-400">Contract market data · COMEX</p></div>
        <span className={'rounded-full border px-3 py-1 text-xs '+ (feed&&!stale?'border-emerald-500/30 text-emerald-300':'border-amber-500/30 text-amber-300')}>{feed?stale?'Stale / market closed':mode:loading?'Connecting…':status}</span>
      </div>
      {feed && latest ? <>
        <div className="flex flex-wrap justify-between gap-4">
          <div><p className="text-xs text-slate-400">{feed.ticker} · Latest completed 1-min close</p><div className="my-2 font-display text-4xl sm:text-5xl font-extrabold text-gold-300 tabular-nums">${fmt(latest.close)}</div><p className="mt-1 text-xs text-slate-400">{malta(feed.lastBarEnd)} Malta</p></div>
          <div className="text-xs text-slate-400 space-y-1"><div>Volume · {latest.volume.toLocaleString('en-GB')} contracts</div><div>Last trade date · {feed.expiry}</div><div>Source · {feed.source}</div></div>
        </div>
        <BrokerCandleChart candles={feed.bars.map(b=>({...b,closeTime:b.time+60000}))}/>
        <p className="text-xs text-slate-400">Refreshes every 30 seconds while open. Completed candles, not an executable quote or tick stream. Existing alerts and strategies are unchanged.</p>
      </> : <div className="rounded-xl border border-white/[0.08] bg-[#0b111b]/80 p-5 sm:p-8">
        <div className="flex items-start gap-4">
          <span className="notice-icon notice-amber"><Radio className="h-5 w-5"/></span>
          <div className="min-w-0">
            <h2 className="font-display text-lg font-bold">No verified COMEX feed</h2>
            <p className="mt-2 text-sm leading-relaxed text-slate-400">Connect your licensed feed to view fixed-expiry gold futures prices and completed candles.</p>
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
          <p className="text-xs text-slate-400">Use only a private connection you trust. Your passcode stays in this session.</p>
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
