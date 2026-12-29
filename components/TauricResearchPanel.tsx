import React, {useEffect, useRef, useState} from 'react';
import {Activity, ChartCandlestick, Clock, Globe, LockKeyhole, RefreshCw, ShieldCheck, BrainCircuit} from 'lucide-react';
import {BrokerCandleChart} from './FuturesDecisionPanel';

type Quote={key:string;name:string;price:number;observedAt:number;ageSeconds:number;kind:string;marketState:string|null;currency:string|null;changePct:number|null;stale:boolean};
type Bar={time:number;closeTime:number;open:number;high:number;low:number;close:number;volume:number;contract:string};
type PrivateForecast={model:string;updatedAt:string;lastCandleTime:string;horizonBars:number;bias:'BULLISH'|'BEARISH'|'NEUTRAL';targetPrice:number;targetQ10:number;targetQ90:number};
type Evidence={label:string;value:string;observedAt?:number;scheduled?:boolean};
type Specialist={id:string;title:string;status:'limited'|'observed'|'caution';summary:string;evidence:Evidence[]};
type Intelligence={version:'gold-specialists-v1';source:'TAURIC_RESEARCH';generatedAt:number;executionEligible:false;verdict:'RESEARCH_ONLY';cards:Specialist[]};
type Capture={status:'waiting'|'collecting'|'unavailable'|'not-activated';lastCapture:number|null;features:number};
type AgentReport={source:'TRADINGAGENTS';createdAt:string;executionEligible:false;report:string};
type Research={intelligence?:Intelligence;capture?:Capture;agentReport?:AgentReport|null;forecast:PrivateForecast|null;status:'available';source:'TAURIC_RESEARCH';executionEligible:false;interval:'15m'|'1h';retrievedAt:number;quote:Quote;bars:Bar[];barsStatus:string;latestBarEnd:number|null;context:Quote[];positioning:{observedAt:number;long:number;short:number;net:number;changeNet:number|null}|null;news:{id:string;title:string;url:string;source:string;availableAt:number;impact:string|null;sentiment:string|null}[];unavailable:string[]};
type Connection={origin:string;passcode:string};
let session:Connection|null=null;
const number=(n:number)=>Number.isFinite(n)?n.toLocaleString('en-GB',{maximumFractionDigits:2}):'—';
const time=(n:number)=>new Date(n).toLocaleString('en-GB',{timeZone:'Europe/Malta',dateStyle:'short',timeStyle:'short'});
const isQuote=(q:Quote)=>!!q&&typeof q.key==='string'&&typeof q.name==='string'&&Number.isFinite(q.price)&&q.price>0&&Number.isFinite(q.observedAt)&&q.observedAt<=Date.now()&&typeof q.stale==='boolean'&&(q.changePct===null||Number.isFinite(q.changePct));
function validIntelligence(x:unknown):x is Intelligence{
  if(!x||typeof x!=='object')return false;
  const r=x as Intelligence;
  const ids=['macro','news','technical','quant','risk'];
  return r.version==='gold-specialists-v1'&&r.source==='TAURIC_RESEARCH'&&r.verdict==='RESEARCH_ONLY'&&r.executionEligible===false&&Number.isFinite(r.generatedAt)&&r.generatedAt<=Date.now()+5000&&
    Array.isArray(r.cards)&&r.cards.length===5&&r.cards.every((c,i)=>c.id===ids[i]&&typeof c.title==='string'&&c.title.length<=80&&['limited','observed','caution'].includes(c.status)&&typeof c.summary==='string'&&c.summary.length<=480&&Array.isArray(c.evidence)&&c.evidence.length<=5&&c.evidence.every(e=>typeof e.label==='string'&&e.label.length<=140&&typeof e.value==='string'&&e.value.length<=400&&(e.observedAt==null||Number.isFinite(e.observedAt)&&(e.scheduled===true||e.observedAt<=Date.now()+5000))));
}
function validCapture(x:unknown):x is Capture{
  if(!x||typeof x!=='object')return false;const c=x as Capture;
  return ['waiting','collecting','unavailable','not-activated'].includes(c.status)&&Number.isInteger(c.features)&&c.features>=0&&c.features<=12&&(c.lastCapture===null||Number.isFinite(c.lastCapture)&&c.lastCapture<=Date.now()+5000);
}
function validAgentReport(x:unknown):x is AgentReport{
  if(!x||typeof x!=='object')return false;const r=x as AgentReport;
  return r.source==='TRADINGAGENTS'&&r.executionEligible===false&&typeof r.report==='string'&&r.report.length>0&&r.report.length<=12000&&Number.isFinite(Date.parse(r.createdAt))&&Date.parse(r.createdAt)<=Date.now()+5000;
}
function isResearch(x:Research,interval:string):x is Research {
  const step=interval==='15m'?900000:3600000;
  return !!x&&x.status==='available'&&x.source==='TAURIC_RESEARCH'&&x.executionEligible===false&&x.interval===interval&&Number.isFinite(x.retrievedAt)&&x.retrievedAt<=Date.now()+5000&&isQuote(x.quote)&&/^future:XCEC:GC\/continuous$/.test(x.quote.key)&&
    Array.isArray(x.bars)&&x.bars.length<=180&&x.bars.every((b,i)=>Number.isFinite(b.time)&&b.closeTime===b.time+step&&b.closeTime<=Date.now()&&(!i||x.bars[i-1].time<b.time)&&[b.open,b.high,b.low,b.close].every(n=>Number.isFinite(n)&&n>0)&&b.low<=Math.min(b.open,b.close)&&b.high>=Math.max(b.open,b.close)&&Number.isSafeInteger(b.volume)&&b.volume>=0&&/^GC[FGHJKMNQUVXZ]\d{1,4}$/.test(b.contract)&&b.contract===x.bars[0].contract)&&
    Array.isArray(x.context)&&x.context.length<=8&&x.context.every(isQuote)&&Array.isArray(x.news)&&x.news.length<=8&&x.news.every(n=>typeof n.title==='string'&&typeof n.source==='string'&&typeof n.url==='string'&&n.url.startsWith('https://')&&Number.isFinite(n.availableAt)&&n.availableAt<=Date.now())&&Array.isArray(x.unavailable)&&
    (!x.positioning||[x.positioning.observedAt,x.positioning.long,x.positioning.short,x.positioning.net].every(Number.isFinite))&&(!x.forecast||(x.forecast.model==='TimesFM 2.5'&&['BULLISH','BEARISH','NEUTRAL'].includes(x.forecast.bias)&&Number.isInteger(x.forecast.horizonBars)&&x.forecast.horizonBars>0&&[x.forecast.targetQ10,x.forecast.targetPrice,x.forecast.targetQ90].every(n=>Number.isFinite(n)&&n>0)&&x.forecast.targetQ10<=x.forecast.targetPrice&&x.forecast.targetPrice<=x.forecast.targetQ90&&Number.isFinite(Date.parse(x.forecast.updatedAt))&&Date.parse(x.forecast.updatedAt)<=Date.now()+5000));
}
const field='w-full rounded-lg border border-white/10 bg-[#0b0e12] px-3 py-2.5 text-sm text-slate-100';
export default function TauricResearchPanel(){
  const [conn,setConn]=useState<Connection|null>(session),[address,setAddress]=useState(session?.origin||''),[pass,setPass]=useState(''),[interval,setIntervalKey]=useState<'15m'|'1h'>('15m');
  const [data,setData]=useState<Research|null>(null),[status,setStatus]=useState('Not connected'),[busy,setBusy]=useState(false),[now,setNow]=useState(Date.now());
  const abort=useRef<AbortController|null>(null),sequence=useRef(0);
  async function refresh(c:Connection,tf:'15m'|'1h'){
    abort.current?.abort();const id=++sequence.current,controller=new AbortController();abort.current=controller;setBusy(true);
    const timer=window.setTimeout(()=>controller.abort(),23000);
    try{
      const res=await fetch(c.origin+'/api/research/tauric?interval='+tf,{headers:{Authorization:'Bearer '+c.passcode},credentials:'omit',cache:'no-store',redirect:'error',signal:controller.signal});
      if(id!==sequence.current)return;
      if(!res.ok){setData(null);setStatus(res.status===401?'Access denied':res.status===503?'Not activated':'Research unavailable');return;}
      const payload=await res.json();if(id!==sequence.current)return;if(!isResearch(payload,tf))throw new Error('Invalid data');
      setData(payload);setStatus('Connected');setNow(Date.now());
    }catch{if(id===sequence.current){setData(null);setStatus('Research unavailable');}}
    finally{window.clearTimeout(timer);if(id===sequence.current)setBusy(false);}
  }
  useEffect(()=>{if(!conn)return;setData(null);void refresh(conn,interval);const timeout=window.setInterval(()=>{if(!document.hidden)void refresh(conn,interval)},5*60000);const clock=window.setInterval(()=>setNow(Date.now()),15000);return()=>{++sequence.current;abort.current?.abort();window.clearInterval(timeout);window.clearInterval(clock);};},[conn,interval]);
  function connect(e:React.FormEvent){e.preventDefault();try{const u=new URL(address.trim()||location.origin);if(u.username||u.password||u.search||u.hash||u.pathname!=='/'||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname))||pass.length<32)throw new Error('Invalid connection');const next={origin:u.origin,passcode:pass};session=next;setConn(next);setPass('');setStatus('Connecting…');setData(null);}catch{setStatus('Check your private connection details');}}
  function disconnect(){++sequence.current;abort.current?.abort();session=null;setConn(null);setPass('');setData(null);setBusy(false);setStatus('Not connected');}
  const quote=data?.quote;
  const intelligence=validIntelligence(data?.intelligence)&&now-data!.intelligence!.generatedAt<=6*60000?data!.intelligence:null;
  const capture=validCapture(data?.capture)?data!.capture:null;
  const report=validAgentReport(data?.agentReport)&&now-Date.parse(data!.agentReport!.createdAt)<=2*3600000?data!.agentReport:null;
  const stale=!!quote&&(quote.stale||now-quote.observedAt>900000||now-(data?.retrievedAt||0)>360000);
  return <section className="market-summary rounded-2xl p-4 sm:p-6 space-y-4" aria-label="Tauric market intelligence">
    <header className="flex items-start justify-between gap-3 flex-wrap"><div><p className="text-xs text-gold-400 flex gap-2 items-center"><Globe className="h-4 w-4"/> MARKET INTELLIGENCE</p><h2 className="mt-1 font-display text-xl font-bold text-slate-100">Tauric research</h2><p className="mt-1 text-xs text-slate-400">COMEX continuous futures · Cross-market context · Institutional positioning</p></div><span className={'rounded-full border px-3 py-1 text-xs '+(data&&!stale?'border-emerald-500/30 text-emerald-300':'border-amber-500/30 text-amber-300')}>{busy?'Refreshing…':data?stale?'Delayed / stale':'Research snapshot':status}</span></header>
    {!data&&<div className="rounded-xl bg-[#0b111b] border border-white/10 p-4 text-sm text-slate-400" role="status">{conn?status:'Connect your private research access to view additional market data.'} <span className="block mt-2 text-xs text-amber-300">Research only — not a verified live trading feed.</span></div>}
    {data&&quote&&<><div className="flex flex-wrap justify-between gap-4"><div><p className="text-xs text-slate-400">COMEX continuous · research snapshot</p><div className="my-2 text-4xl font-display font-extrabold text-gold-300 tabular-nums">${number(quote.price)}</div><p className="text-xs text-slate-400"><Clock className="inline h-3 w-3"/> {time(quote.observedAt)} Malta · {Math.max(0,Math.floor((now-quote.observedAt)/60000))} min old</p></div><div className="self-center flex gap-2">{(['15m','1h'] as const).map(tf=><button type="button" key={tf} onClick={()=>setIntervalKey(tf)} className={'rounded-lg border px-3 py-2 text-xs '+(interval===tf?'border-gold-400/50 text-gold-300':'border-white/10 text-slate-400')}>{tf}</button>)}</div></div>
      {data.bars.length>0?<><BrokerCandleChart candles={data.bars}/><p className="text-xs text-slate-400">{data.bars.at(-1)?.contract} · Finalized {interval} bars · Last bar {time(data.bars.at(-1)!.closeTime)} Malta</p></>:<p className="rounded-lg border border-white/10 p-3 text-xs text-amber-300">Finalized intraday chart data is not available for this interval.</p>}
      {data.forecast&&!stale&&now-Date.parse(data.forecast.updatedAt)<=90*60000&&now-Date.parse(data.forecast.lastCandleTime)<data.forecast.horizonBars*(interval==='15m'?900000:3600000)&&Date.parse(data.forecast.lastCandleTime)===data.latestBarEnd?<div className="rounded-xl bg-gold-500/5 border border-gold-500/25 p-4"><div className="flex justify-between gap-2"><h3 className="text-sm font-semibold text-gold-300">TimesFM 2.5 · private gold forecast</h3><span className="text-xs text-slate-400">Research only</span></div><div className="grid grid-cols-3 gap-2 mt-3"><div><p className="text-xs text-slate-400">Bias</p><p className="font-display font-bold text-gold-300">{data.forecast.bias}</p></div><div><p className="text-xs text-slate-400">Median</p><p className="font-mono text-lg text-slate-100">${number(data.forecast.targetPrice)}</p></div><div><p className="text-xs text-slate-400">q10–q90 range</p><p className="font-mono text-sm text-slate-100">${number(data.forecast.targetQ10)}–${number(data.forecast.targetQ90)}</p></div></div><p className="mt-2 text-xs text-slate-400">Next {data.forecast.horizonBars} trading bars · Unvalidated forecast, not an entry target</p></div>:<p className="text-xs text-slate-400">Private forecast not available for the latest verified bar.</p>}
      <div className="rounded-xl border border-white/10 bg-[#0b111b] p-4 sm:p-5 space-y-4">
        <div className="flex items-start gap-2"><BrainCircuit className="h-5 w-5 shrink-0 text-gold-400"/><div><h3 className="font-display font-semibold text-slate-100">Gold specialist research</h3><p className="text-xs text-slate-400 mt-1">Independent macro, news, technical, forecast and risk checks.</p></div></div>
        <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs font-medium text-amber-300">Research only · no verified trading recommendation</div>
        {intelligence?<div className="grid gap-3 md:grid-cols-2">
          {intelligence.cards.map(card=><div key={card.id} className={'min-w-0 rounded-lg border p-3 '+(card.status==='caution'?'border-amber-500/20 bg-amber-500/[0.03]':'border-white/10')}>
            <div className="flex items-center justify-between gap-2 flex-wrap"><h4 className="text-sm font-semibold text-slate-100">{card.title}</h4><span className={'text-[10px] '+(card.status==='observed'?'text-emerald-300':card.status==='caution'?'text-amber-300':'text-slate-400')}>{card.status==='observed'?'Observed':card.status==='caution'?'Caution':'Insufficient data'}</span></div>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">{card.summary}</p>
            {card.evidence.length>0&&<dl className="mt-3 space-y-2 border-t border-white/[0.06] pt-2">{card.evidence.map((e,i)=><div key={i} className="min-w-0"><dt className="text-[11px] text-slate-400">{e.label}</dt><dd className="text-xs text-slate-200 break-words">{e.value}</dd>{e.observedAt!=null&&<dd className="text-[10px] text-slate-500">{e.scheduled?'Scheduled':'Observed'} {time(e.observedAt)} Malta</dd>}</div>)}</dl>}
          </div>)}
        </div>:<p className="text-xs text-slate-400">Waiting for the latest specialist research.</p>}
        <div className="rounded-lg border border-white/10 p-3">
          <h4 className="text-sm font-semibold text-slate-100">TimesFM 3.0 challenger research</h4>
          <p className="text-xs text-slate-400 mt-1">Collects past-only market observations for an independent model comparison. Production uses TimesFM 2.5.</p>
          <p className="mt-2 text-xs text-gold-300">{capture?.status==='collecting'&&capture.lastCapture!=null&&now-capture.lastCapture<=45*60000?`Collecting · ${capture.features} features · ${time(capture.lastCapture)} Malta`:capture?.status==='unavailable'?'Collection interrupted · awaiting valid observations':capture?.status==='waiting'?'Waiting for first capture':'Private evidence collection not active'}</p>
        </div>
        {report?<details className="rounded-lg border border-white/10 p-3"><summary className="cursor-pointer text-sm font-medium text-gold-300">TradingAgents research brief</summary><p className="mt-2 text-[11px] text-slate-400">AI-generated, unverified commentary · {time(Date.parse(report.createdAt))} Malta</p><p className="mt-2 text-xs text-slate-300 whitespace-pre-wrap break-words">{report.report}</p></details>:<p className="text-xs text-slate-500">No recent upstream TradingAgents brief. Specialist checks above are calculated directly from observed data.</p>}
      </div>
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">{data.context.map(q=><div className="macro-tile" key={q.key}><p className="text-[11px] text-slate-400">{q.name}</p><p className="mt-1 font-mono text-lg text-slate-100">{number(q.price)}</p><p className="text-[10px] text-slate-400">{q.stale||now-q.observedAt>900000?'Delayed / stale':'Observed'} · {time(q.observedAt)} Malta</p></div>)}</div>
      {data.positioning&&<div className="rounded-xl border border-white/10 p-4"><h3 className="font-display font-semibold text-sm text-slate-100">CFTC managed money</h3><div className="grid grid-cols-3 gap-2 mt-3"><div><p className="text-xs text-slate-400">Long</p><p className="text-emerald-300 font-mono">{number(data.positioning.long)}</p></div><div><p className="text-xs text-slate-400">Short</p><p className="text-red-300 font-mono">{number(data.positioning.short)}</p></div><div><p className="text-xs text-slate-400">Net</p><p className="text-slate-100 font-mono">{number(data.positioning.net)}</p></div></div><p className="mt-2 text-xs text-slate-400">Weekly report · Available {time(data.positioning.observedAt)} Malta · Not a live position feed</p></div>}
      {data.news.length>0&&<div className="space-y-2"><h3 className="font-display font-semibold text-sm">Market news research</h3>{data.news.map(n=><a key={n.id} href={n.url} target="_blank" rel="noopener noreferrer" className="block rounded-lg border border-white/10 p-3 hover:border-gold-500/40"><p className="text-sm font-medium text-slate-200">{n.title}</p><p className="mt-1 text-xs text-slate-400">{n.source} · Available {time(n.availableAt)} Malta</p></a>)}</div>}
      {data.unavailable.length>0&&<p className="text-xs text-amber-300">Some research sections are unavailable. No substitute data has been used.</p>}
      <p className="text-xs text-slate-400"><ShieldCheck className="inline h-4 w-4 text-gold-300"/> Independent research only. No confirmed trade alerts are generated from these prices.</p></>}
    {conn&&<div className="flex gap-2"><button className="secondary-btn" type="button" disabled={busy} onClick={()=>void refresh(conn,interval)}><RefreshCw className="h-4 w-4"/> Refresh</button><button type="button" className="secondary-btn" onClick={disconnect}>Disconnect</button></div>}
    <details className="border-t border-white/10 pt-3"><summary className="cursor-pointer text-sm font-medium text-slate-300"><LockKeyhole className="inline h-4 w-4 mr-2"/> Private research connection</summary><form onSubmit={connect} className="mt-3 max-w-md space-y-3"><label className="block text-xs text-slate-400">Private connection address<input type="url" className={field} value={address} onChange={e=>setAddress(e.target.value)} placeholder="Use this website if left blank" autoComplete="off"/></label><label className="block text-xs text-slate-400">Research access passcode<input type="password" className={field} value={pass} onChange={e=>setPass(e.target.value)} required autoComplete="off"/></label><button className="primary-btn" type="submit">Connect research</button><p className="text-xs text-slate-400">Your passcode is kept only for this session. The provider API key never belongs in the application.</p></form></details>
  </section>;
}
