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
  const status=report?.validationStatus==='INCOMPLETE_CALENDAR'?'Calendar coverage incomplete':report?.validationStatus==='INSUFFICIENT_HOLDOUT_TRADES'?'Insufficient sample — not validated':'Research review required';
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
    {error&&<p role="alert" className="text-sm text-red-300">{error}</p>}
    {report&&<div className="space-y-4" aria-live="polite">
      <div className="flex flex-wrap justify-between gap-2 items-center"><span className="rounded-full px-3 py-1 bg-amber-400/10 border border-amber-400/25 text-xs text-amber-300">{status}</span><span className="text-xs text-slate-500">{malta(report.updatedAt)} Malta · {report.policy.version}</span></div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
        {[[report.candles.toLocaleString(),'5m candles'],[report.scheduledEvents,'Scheduled releases'],[report.eligibleEvents,'Usable events'],[report.holdoutEvents,'Holdout events']].map(([value,name])=><div key={name} className="rounded-lg border border-white/10 p-3"><p className="text-xl font-mono font-bold text-slate-100">{value}</p><p className="text-xs text-slate-400">{name}</p></div>)}
      </div>
      <div className="overflow-x-auto"><table className="w-full text-xs text-left tabular-nums">
        <thead className="text-slate-400"><tr className="border-b border-white/10"><th className="py-2 pr-3">Strategy / sample</th><th className="pr-3">Trades</th><th className="pr-3">Net R</th><th className="pr-3">R / event</th><th className="pr-3">Win rate</th><th className="pr-3">Profit factor</th><th className="pr-3">Closed DD (R)</th><th>Adverse DD (R)*</th></tr></thead>
        <tbody>{(['confirmation','momentum'] as const).flatMap(k=>(['development','holdout','stressHoldout','full'] as const).map(s=>{const m=report.summary[k][s];return <tr key={k+s} className="border-b border-white/5"><td className="py-2 pr-3 font-medium">{k==='confirmation'?'Breakout':'Momentum'} · {s==='stressHoldout'?'Holdout 2× costs':s==='full'?'All events':s==='holdout'?'Holdout':'Development'}</td><td>{m.trades}/{m.events}</td><td>{num(m.netR)}</td><td>{num(m.netRPerEvent)}</td><td>{num(m.winRatePct,'%')}</td><td>{num(m.profitFactor)}</td><td>{num(m.maxClosedDrawdownR)}</td><td>{num(m.adverseDrawdownR)}</td></tr>;}))}</tbody>
      </table></div>
      <p className="text-xs text-slate-400">Risk unit (R) is the initial stop distance. Costs {report.policy.feePct}% round trip; stress {report.policy.stressFeePct}%. *Adverse loss from prior closed-trade equity peak; not full tick-level drawdown. Undefined metrics shown as —. Chronological 60/40 split is preliminary, not unseen forward performance.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="rounded-lg border border-white/10 p-3"><h3 className="text-sm font-semibold mb-2">Excluded events</h3>{Object.entries(report.exclusionCounts).length?Object.entries(report.exclusionCounts).map(([k,v])=><div className="flex justify-between gap-2 text-xs text-slate-400 py-1" key={k}><span>{label(k)}</span><span>{v}</span></div>):<p className="text-xs text-slate-500">None</p>}</div>
        <div className="rounded-lg border border-white/10 p-3"><h3 className="text-sm font-semibold mb-2">Breakout no-trade reasons</h3>{Object.entries(report.skipCounts).length?Object.entries(report.skipCounts).map(([k,v])=><div className="flex justify-between gap-2 text-xs text-slate-400 py-1" key={k}><span>{label(k)}</span><span>{v}</span></div>):<p className="text-xs text-slate-500">None</p>}</div>
      </div>
      <details className="rounded-lg border border-white/10 p-3"><summary className="cursor-pointer text-sm font-semibold"><FlaskConical className="inline h-4 w-4 mr-1"/> Event-by-event evidence</summary><div className="mt-3 space-y-2">{report.rows.map(r=><div key={r.id} className="flex flex-wrap justify-between gap-2 border-b border-white/5 pb-2 text-xs"><div><p className="font-medium text-slate-200">{r.title}</p><p className="text-slate-500">{malta(r.time)} Malta · {r.source}</p></div><p className="text-slate-300">{r.excluded?label(r.excluded):r.baseCase?.confirmation.status==='trade'?num(r.baseCase.confirmation.netR,'R'):label(r.baseCase?.confirmation.reason||'No trade')}</p></div>)}</div></details>
    </div>}
  </section>;
}
