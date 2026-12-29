import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, RefreshCw } from 'lucide-react';
import { fetchTimesFmAudit } from '../services/timesfmService';
import { TimesFmAuditResponse } from '../types';

const metric = (n: number | null, suffix = '', prefix = '') => n == null ? '—' : `${prefix}${n.toFixed(1)}${suffix}`;

export default function TimesFmAuditPanel() {
  const [data, setData] = useState<TimesFmAuditResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [unavailable, setUnavailable] = useState(false);
  const load = useCallback(async () => {
    setLoading(true);
    try { setData(await fetchTimesFmAudit()); setUnavailable(false); }
    catch { setUnavailable(true); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  return <section aria-label="Forward forecast validation" className="rounded-xl border border-white/[0.08] bg-[#11161d] p-4 sm:p-6 space-y-4">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 className="flex items-center gap-2 text-base font-semibold text-slate-100"><ShieldCheck className="h-4 w-4 text-gold-400" /> Forward forecast validation</h2>
        <p className="mt-1 text-xs text-slate-400">Published predictions are checked against later completed gold candles.</p>
      </div>
      <button type="button" onClick={load} disabled={loading} className="inline-flex items-center gap-1.5 rounded-lg border border-gold-500/35 bg-gold-500/10 px-3 py-2 text-xs text-gold-300 disabled:opacity-50" aria-label="Refresh forward validation"><RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Refresh</button>
    </div>
    <div className="rounded-lg border border-amber-500/25 bg-amber-500/5 p-3 text-xs text-amber-200 font-medium">Research only · no validated trading edge</div>
    {!data && <p className="text-sm text-slate-400">{loading ? 'Loading forward results…' : 'Waiting for published forward results. No accuracy or trading-performance claim can be made yet.'}</p>}
    {data && <>
      {(unavailable || Boolean(data.unavailableIntervals?.length)) && <p className="text-xs text-amber-200">Some market observations are unavailable. Pending forecasts will be checked when data returns.</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        {(['15m','1h','4h'] as const).map(key => {
          const f = data.timeframes[key];
          return <div key={key} className="min-w-0 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-2"><h3 className="font-semibold text-gold-300">{key}</h3><span className="text-xs text-slate-400">{f.scored} scored</span></div>
            <div><p className="text-[11px] text-slate-400">Error improvement vs last close</p><p className={`font-mono text-lg font-semibold ${f.maeSkillVsLastClosePct == null ? 'text-slate-400' : f.maeSkillVsLastClosePct > 0 ? 'text-emerald-300' : 'text-amber-300'}`}>{metric(f.maeSkillVsLastClosePct, '%')}</p></div>
            <div className="grid grid-cols-2 gap-3 text-xs text-slate-400">
              <div>Model error<div className="font-mono text-slate-100">{metric(f.maeUsd, '', '$')}</div></div>
              <div>Naive error<div className="font-mono text-slate-100">{metric(f.naiveMaeUsd, '', '$')}</div></div>
              <div>Range coverage<div className="font-mono text-slate-100">{metric(f.coveragePct, '%')}</div></div>
              <div>Direction<div className="font-mono text-slate-100">{metric(f.directionalHitRatePct, '%')}</div></div>
            </div>
            <p className="border-t border-white/[0.07] pt-2 text-[11px] text-slate-400">{f.pending} pending · {f.excluded} excluded · {f.overlapping} overlapping</p>
            <p className="text-xs text-slate-400">{f.scored < 30 ? 'Collecting evidence; sample too small.' : 'Accuracy evidence only; not a trade validation.'}</p>
          </div>;
        })}
      </div>
      <p className="text-[11px] text-slate-500">Last audit (Malta): {new Date(data.updatedAt).toLocaleString('en-GB', {timeZone:'Europe/Malta', dateStyle:'short', timeStyle:'short'})}. Uses delayed rolling COMEX data and publication timestamps; does not simulate fills, spreads or returns.</p>
    </>}
  </section>;
}
