import {useState} from 'react';
import {CalendarClock,FlaskConical,Play,ShieldAlert} from 'lucide-react';
import {fetchNewsStrategyStudy} from '../services/signalService';
import type {NewsStrategyReport} from '../types';

const reasonText:Record<string,string>={
  'overlapping-release':'Overlapping scheduled releases',
  'missing-or-duplicate-bars':'Missing or duplicate candles',
  'not-aligned-to-5m':'Schedule not aligned to 5m',
  'event-horizon-incomplete':'Event window incomplete',
  'no-pre-release-volatility':'No valid pre-event volatility',
  'no-direction':'No direction',
  'no-range-break':'No confirmed range break',
  'no-follow-through':'No follow-through',
  'extended-or-volatile':'Extended move / excessive volatility',
  'late-or-invalidated-entry':'Late or invalidated entry',
  'cost-too-high':'Estimated costs too large',
};
const num=(n:number|null|undefined,suffix='')=>n==null?'—':n.toFixed(2)+suffix;
const malta=(s:string)=>new Date(s).toLocaleString('en-GB',{timeZone:'Europe/Malta',dateStyle:'medium',timeStyle:'short'});
const label=(s:string)=>reasonText[s]||s.replaceAll('-',' ');
export default function NewsStrategyPanel(){
  const [report,setReport]=useState<NewsStrategyReport|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
  async function run(){setBusy(true);setError('');setReport(null);try{setReport(await fetchNewsStrategyStudy());}catch{setError('Could not access the official calendar or COMEX history. No results were substituted.');}finally{setBusy(false);}}
  async function loadArchive(file:File|undefined){
    if(!file)return;
    setBusy(true);setError('');setReport(null);
    try{if(file.size>64*1024*1024)throw new Error('Archive exceeds 64 MB.');const {studyPrivateNewsHistory}=await import('../research/news-strategy.js');setReport(studyPrivateNewsHistory(JSON.parse(await file.text())));}
    catch(e){setError(e instanceof Error?e.message:'Invalid archive.');}
    finally{setBusy(false);}
  }
  const status=report?.validationStatus==='USER_DATA_REVIEW_REQUIRED'?'Private archive — provenance and sample require review':report?.validationStatus==='INCOMPLETE_CALENDAR'?'Calendar coverage incomplete':report?.validationStatus==='INSUFFICIENT_HOLDOUT_TRADES'?'Insufficient sample — not validated':'Research review required';
  return <section className="rounded-2xl border border-gold-500/25 bg-[#111821] p-4 sm:p-5 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="flex items-center gap-2 text-gold-300"><CalendarClock className="h-5 w-5"/><h2 className="font-display font-bold text-xl">Gold news strategy lab</h2></div><p className="mt-1 text-sm text-slate-400">Compare post-release breakout confirmation against simple momentum on the same scheduled events.</p></div>
      <button type="button" className="primary-btn" disabled={busy} onClick={run}><Play className="h-4 w-4"/>{busy?'Testing events…':'Run news backtest'}</button>
    </div>
    <div className="grid gap-2 sm:grid-cols-3">
      <div className="rounded-xl border border-white/10 bg-[#0b111b] p-3"><p className="text-sm font-semibold">30m before release</p><p className="text-xs text-slate-400 mt-1">Measure the high, low and volatility of six 5m bars.</p></div>
      <div className="rounded-xl border border-white/10 bg-[#0b111b] p-3"><p className="text-sm font-semibold">10m confirmation + 5m delay</p><p className="text-xs text-slate-400 mt-1">Require breakout and follow-through. Reject extended or invalidated entries.</p></div>
      <div className="rounded-xl border border-white/10 bg-[#0b111b] p-3"><p className="text-sm font-semibold">2R target · 60m cutoff</p><p className="text-xs text-slate-400 mt-1">Volatility stop, cost deduction and stop-first on ambiguous candles.</p></div>
    </div>
    <p className="flex gap-2 text-xs text-amber-300"><ShieldAlert className="h-4 w-4 shrink-0"/> Scheduled-event research on delayed rolling COMEX data, not verified news arrival, XAUUSD execution or a prop-firm simulation. No trading alerts or orders.</p>
    <details className="rounded-lg border border-white/10 bg-[#0b111b] p-3">
      <summary className="cursor-pointer text-sm font-semibold text-gold-300">Import private historical data</summary>
      <p className="mt-2 text-xs text-slate-400">Use licensed 5-minute gold history and archived economic releases. The JSON is processed on this device only, never sent to an API. Include all conflicting scheduled releases, not just winning events.</p>
      <p className="mt-2 text-xs text-slate-400">Optional initial-release surprise data tests whether macro surprise direction agrees with observed price momentum. Matched events only; timestamp and source checks do not prove data authenticity. Higher-than-consensus prints are treated as a bearish-gold hypothesis, not a rule.</p>
      <label className="mt-3 block text-xs text-slate-300">Historical archive (JSON, up to 64 MB)<input type="file" accept=".json,application/json" disabled={busy} onChange={e=>{const f=e.currentTarget.files?.[0];e.currentTarget.value='';void loadArchive(f);}} className="mt-1 block w-full text-xs"/></label>
      <details className="mt-3 text-xs"><summary className="cursor-pointer text-slate-400">Archive format &amp; example</summary><pre className="mt-2 overflow-auto text-[11px] text-slate-400">{JSON.stringify({provenance:'Data vendor / instrument / dates / price basis',candles:[{time:1796909400000,closeTime:1796909699999,open:3000,high:3002,low:2998,close:3001,volume:100}],events:[{id:'release-001',title:'CPI',category:'CPI inflation',source:'BLS',time:'2026-12-10T13:30:00Z',surprise:{metric:'headline-cpi-mom',actual:0.2,consensus:0.3,consensusKnownAt:'2026-12-10T13:00:00Z',actualKnownAt:'2026-12-10T13:30:02Z',source:'Archived release and consensus vendor'}}]},null,2)}</pre><p className="mt-2 text-slate-400">Illustrative format only; supply real completed candles, including 30 minutes before and 60 after each release. For other metrics use nonfarm-payrolls-change, headline-ppi-mom, headline-pce-mom, real-gdp-qoq-annualized. Include FOMC and other release conflicts in events. Use identical units for actual and consensus, initial print only.</p></details>
    </details>
    {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
    {report&&<div className="space-y-4" aria-live="polite">
      <div className="flex flex-wrap justify-between gap-2 items-center"><span className="rounded-full px-3 py-1 bg-amber-400/10 border border-amber-400/25 text-xs text-amber-300">{status}</span><span className="text-xs text-slate-500">{malta(report.updatedAt)} Malta · {report.policy.version}</span></div>
      {report.provenance&&<p className="text-xs text-slate-400 break-words">Archive provenance (user supplied): {report.provenance}</p>}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[[report.candles.toLocaleString(),'5m candles'],[report.scheduledEvents,'Scheduled releases'],[report.eligibleEvents,'Usable events'],[report.holdoutEvents,'Holdout events']].map(([value,name])=><div key={name} className="rounded-lg border border-white/10 p-3"><p className="text-xl font-mono font-bold text-slate-100">{value}</p><p className="text-xs text-slate-400">{name}</p></div>)}
      </div>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left tabular-nums">
        <thead className="text-slate-400"><tr className="border-b border-white/10"><th className="py-2 pr-3">Strategy / sample</th><th className="pr-3">Trades</th><th className="pr-3">Net R</th><th className="pr-3">R / event</th><th className="pr-3">Win rate</th><th className="pr-3">Profit factor</th><th className="pr-3">Closed DD (R)</th><th>Adverse DD (R)*</th></tr></thead>
        <tbody>{(['confirmation','momentum'] as const).flatMap(k=>(['development','holdout','stressHoldout','full'] as const).map(s=>{const m=report.summary[k][s];return <tr key={k+s} className="border-b border-white/5"><td className="py-2 pr-3 font-medium">{k==='confirmation'?'Breakout':'Momentum'} · {s==='stressHoldout'?'Holdout 2× costs':s==='full'?'All events':s==='holdout'?'Holdout':'Development'}</td><td>{m.trades}/{m.events}</td><td>{num(m.netR)}</td><td>{num(m.netRPerEvent)}</td><td>{num(m.winRatePct,'%')}</td><td>{num(m.profitFactor)}</td><td>{num(m.maxClosedDrawdownR)}</td><td>{num(m.adverseDrawdownR)}</td></tr>;}))}</tbody>
      </table></div>
      <p className="text-xs text-slate-400">Risk unit (R) is the initial stop distance. Costs {report.policy.feePct}% round trip; stress {report.policy.stressFeePct}%. *Adverse loss from prior closed-trade equity peak; not full tick-level drawdown. Undefined metrics shown as —. Chronological 60/40 split is preliminary, not unseen forward performance.</p>
      {report.surpriseComparison&&<section className="rounded-lg border border-white/10 p-3 space-y-2"><h3 className="text-sm font-bold">Macro surprise agreement · exploratory</h3><div className="overflow-x-auto"><table className="w-full text-xs text-left"><thead><tr className="text-slate-400"><th className="pr-3">Sample</th><th className="pr-3">Matched / eligible</th><th className="pr-3">Baseline R</th><th className="pr-3">Aligned R</th><th className="pr-3">Aligned trades</th><th>2× cost aligned R</th></tr></thead><tbody>{(['development','holdout'] as const).map(k=>{const m=report.surpriseComparison![k];return <tr key={k} className="border-t border-white/10"><td className="py-2">{k}</td><td>{m.matched}/{m.eligible}</td><td>{num(m.baseline.netR)}</td><td>{num(m.aligned.netR)}</td><td>{m.aligned.trades}</td><td>{num(m.stressAligned.netR)}</td></tr>;})}</tbody></table></div><p className="text-xs text-amber-300">No promotion: consensus must predate the release, actual must arrive by the 10-minute confirmation cutoff. User-supplied coverage is not independently verified.</p></section>}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-white/10 p-3"><h3 className="text-sm font-semibold mb-2">Excluded events</h3>{Object.entries(report.exclusionCounts).length?Object.entries(report.exclusionCounts).map(([k,v])=><div className="flex justify-between gap-2 text-xs text-slate-400 py-1" key={k}><span>{label(k)}</span><span>{v}</span></div>):<p className="text-xs text-slate-500">None</p>}</div>
        <div className="rounded-lg border border-white/10 p-3"><h3 className="text-sm font-semibold mb-2">Breakout no-trade reasons</h3>{Object.entries(report.skipCounts).length?Object.entries(report.skipCounts).map(([k,v])=><div className="flex justify-between gap-2 text-xs text-slate-400 py-1" key={k}><span>{label(k)}</span><span>{v}</span></div>):<p className="text-xs text-slate-500">None</p>}</div>
      </div>
      <details className="rounded-lg border border-white/10 p-3"><summary className="cursor-pointer text-sm font-semibold"><FlaskConical className="inline h-4 w-4 mr-1"/> Event-by-event evidence</summary><div className="mt-3 space-y-2">{report.rows.map(r=><div key={r.id} className="flex flex-wrap justify-between gap-2 border-b border-white/5 pb-2 text-xs"><div><p className="font-medium text-slate-200">{r.title}</p><p className="text-slate-500">{malta(r.time)} Malta · {r.source}</p></div><p className="text-slate-300">{r.excluded?label(r.excluded):r.baseCase?.confirmation.status==='trade'?num(r.baseCase.confirmation.netR,'R'):label(r.baseCase?.confirmation.reason||'No trade')}</p></div>)}</div></details>
    </div>}
  </section>;
}
