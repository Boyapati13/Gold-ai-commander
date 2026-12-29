import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, RefreshCw } from 'lucide-react';
import { fetchTimesFmBacktest } from '../services/timesfmService';
import { TimesFmBacktestInterval, TimesFmBacktestResponse } from '../types';

function fmtUsd(val: number | null | undefined): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '0.00';
  return val.toLocaleString('en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

function fmtNum(val: number | null | undefined, decimals = 2): string {
  if (typeof val !== 'number' || !Number.isFinite(val)) return '—';
  return val.toFixed(decimals);
}

const EquityCurveChart: React.FC<{ data: TimesFmBacktestInterval }> = ({ data }) => {
  const width = 760;
  const height = 190;
  const padL = 62;
  const padR = 16;
  const padT = 16;
  const padB = 24;

  const geo = useMemo(() => {
    const pts = data.equityCurve;
    if (!Array.isArray(pts) || pts.length < 2) return null;
    const vals = pts.map((p) => p.equity).filter(Number.isFinite);
    if (vals.length < 2) return null;
    const minRaw = Math.min(...vals, 10000);
    const maxRaw = Math.max(...vals, 10000);
    const margin = Math.max((maxRaw - minRaw) * 0.14, 25);
    const minVal = minRaw - margin;
    const maxVal = maxRaw + margin;

    const xAt = (i: number) =>
      padL + (i / Math.max(1, pts.length - 1)) * (width - padL - padR);
    const yAt = (v: number) =>
      padT + ((maxVal - v) / Math.max(0.01, maxVal - minVal)) * (height - padT - padB);

    const line = pts
      .map((p, i) => `${i === 0 ? 'M' : 'L'}${xAt(i).toFixed(1)},${yAt(p.equity).toFixed(1)}`)
      .join(' ');
    const baseY = yAt(10000);
    const lastEq = pts[pts.length - 1]?.equity ?? 10000;

    const grid = [0, 0.5, 1].map((t) => {
      const v = minVal + (maxVal - minVal) * (1 - t);
      return { y: yAt(v), v };
    });

    return { line, baseY, lastEq, grid };
  }, [data]);

  if (!geo) return null;
  const stroke = geo.lastEq >= 10000 ? '#34d399' : '#f87171';

  return (
    <div className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="h-auto w-full min-w-[520px]"
        role="img"
        aria-label={`TimesFM 2.5 equity curve for ${data.interval}`}
      >
        {geo.grid.map((g, i) => (
          <g key={i}>
            <line
              x1={padL}
              y1={g.y}
              x2={width - padR}
              y2={g.y}
              stroke="rgba(255,255,255,0.06)"
              strokeDasharray="3 4"
            />
            <text
              x={padL - 8}
              y={g.y + 3.5}
              textAnchor="end"
              fill="#64748b"
              fontSize="10"
              fontFamily="IBM Plex Mono, monospace"
            >
              ${Math.round(g.v)}
            </text>
          </g>
        ))}

        <line
          x1={padL}
          y1={geo.baseY}
          x2={width - padR}
          y2={geo.baseY}
          stroke="rgba(229,190,92,0.35)"
          strokeDasharray="4 4"
        />

        <path d={geo.line} fill="none" stroke={stroke} strokeWidth="2.2" strokeLinejoin="round" />

        <text
          x={padL}
          y={height - 6}
          fill="#64748b"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          $10,000 start · {data.windows} walk-forward windows (fee {data.feePctRoundTrip}% RT)
        </text>
      </svg>
    </div>
  );
};

const TimesFmBacktestSection: React.FC = () => {
  const [data, setData] = useState<TimesFmBacktestResponse | null>(null);
  const [selectedTf, setSelectedTf] = useState<string>('1h');
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetchTimesFmBacktest();
      setData(res);
      const keys = Object.keys(res.timeframes || {});
      setSelectedTf(current => res.timeframes[current] ? current : keys[0]);
    } catch (err: any) {
      setData(null);
      setError(err?.message || 'Unable to fetch TimesFM backtest report.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const active = data?.timeframes?.[selectedTf] || null;
  const notPublished = error?.startsWith('BACKTEST_NOT_PUBLISHED');

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <BarChart3 className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              TimesFM 2.5 Walk-Forward Backtest
            </h2>
            <span className="font-mono text-[11px] text-slate-400">
              Chronological research test
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Tests model directional hit rate, q10–q90 calibration, and simulated fee-adjusted returns on past completed COMEX GC=F bars (rolling series; not executable contract returns).
          </p>
        </div>

        <button
          type="button"
          onClick={load}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-gold-500/35 bg-gold-500/10 px-3 py-2 text-xs font-medium text-gold-300 transition-colors hover:bg-gold-500/20 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {loading && !data && (
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] px-5 py-8 text-center text-xs text-slate-400">
          Loading TimesFM 2.5 backtest results...
        </div>
      )}

      {error && !data && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/5 p-5 space-y-3">
          <div className="text-sm font-semibold text-amber-300">
            {notPublished
              ? 'Waiting for first TimesFM 2.5 backtest run'
              : 'TimesFM backtest report unavailable'}
          </div>
          <p className="text-xs leading-relaxed text-slate-300">No verified backtest report is available. Please refresh later.</p>
        </div>
      )}

      {data && active && (
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.values(data.timeframes || {}).map((tf) => {
                const isSelected = tf.intervalKey === active.intervalKey;
                return (
                  <button
                    key={tf.intervalKey}
                    type="button"
                    onClick={() => setSelectedTf(tf.intervalKey)}
                    className={`rounded-lg border px-3 py-1.5 font-mono text-xs font-medium transition-colors ${
                      isSelected
                        ? 'border-gold-500/50 bg-gold-500/15 text-gold-300'
                        : 'border-white/[0.08] bg-[#0b0e12] text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {tf.interval} · Hit {tf.directionalSampleCount === 0 ? '—' : fmtNum(tf.directionalHitRatePct, 1) + '%'} · {tf.tradesTaken ? 'Net' : 'No trades'}{' '}
                    {tf.tradesTaken > 0 && ((tf.netReturnPct ?? 0) >= 0 ? '+' : '') + fmtNum(tf.netReturnPct, 2) + '%'}
                  </button>
                );
              })}
            </div>
            <div className="font-mono text-[11px] text-slate-500 tabular-nums">
              {active.startTime?.slice(0, 10)} → {active.endTime?.slice(0, 10)}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
              <div className="text-[11px] text-slate-500">Directional Hit Rate</div>
              <div
                className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                  (active.directionalHitRatePct ?? 0) >= 55
                    ? 'text-emerald-400'
                    : (active.directionalHitRatePct ?? 0) >= 48
                      ? 'text-gold-300'
                      : 'text-red-400'
                }`}
              >
                {active.directionalSampleCount === 0 ? '—' : fmtNum(active.directionalHitRatePct, 1) + '%'}
              </div>
              <div className="text-[10px] text-slate-500">{active.windows} windows</div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
              <div className="text-[11px] text-slate-500">q10–q90 Coverage</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                {fmtNum(active.bandCoveragePct, 1)}%
              </div>
              <div className="text-[10px] text-slate-500">Target ≈ 80%</div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
              <div className="text-[11px] text-slate-500">Net Return (after fees)</div>
              <div
                className={`mt-1 font-mono text-lg font-bold tabular-nums ${
                  (active.netReturnPct ?? 0) >= 0 ? 'text-emerald-400' : 'text-red-400'
                }`}
              >
                {active.tradesTaken ? ((active.netReturnPct ?? 0) >= 0 ? '+' : '') + fmtNum(active.netReturnPct, 2) + '%' : '—'}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                B&amp;H {(active.buyHoldReturnPct ?? 0) >= 0 ? '+' : ''}
                {fmtNum(active.buyHoldReturnPct, 2)}%
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
              <div className="text-[11px] text-slate-500">Profit Factor / WR</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                {active.profitFactor == null ? 'N/A' : fmtNum(active.profitFactor, 2)}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                {active.tradesTaken ? active.tradesTaken + ' trades · ' + fmtNum(active.winRatePct, 1) + '% WR' : 'No qualifying trades'}
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
              <div className="text-[11px] text-slate-500">MAE / Max DD</div>
              <div className="mt-1 font-mono text-lg font-bold text-slate-100 tabular-nums">
                ${fmtUsd(active.maeUsd)}
              </div>
              <div className="text-[10px] text-slate-500 tabular-nums">
                MAPE {fmtNum(active.mapePct, 2)}% · DD {active.tradesTaken ? fmtNum(active.maxDrawdownPct, 2) + '%' : '—'}
              </div>
            </div>
          </div>

          <div className="rounded-xl border border-white/10 p-4 space-y-2">
            <h3 className="text-sm font-semibold text-slate-200">Validation · research only</h3>
            <p className="text-xs font-medium text-amber-300">No validated trading edge. {active.tradesTaken === 0 ? 'The strategy skipped every tested window.' : 'Simulated results do not authorize execution.'}</p>
            {data.policyVersion ? (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs text-slate-400">
                <div>
                  Last-close baseline MAE
                  <div className="text-lg font-mono text-slate-200">
                    {active.naiveMaeUsd == null ? '—' : `$${fmtUsd(active.naiveMaeUsd)}`}
                  </div>
                </div>
                <div>
                  MAE improvement
                  <div className="text-lg font-mono text-slate-200">
                    {active.maeSkillVsLastClosePct == null ? '—' : `${fmtNum(active.maeSkillVsLastClosePct, 1)}%`}
                  </div>
                </div>
                <div>
                  Momentum baseline
                  <div className="text-lg font-mono text-slate-200">
                    {active.momentumDirectionalHitRatePct == null ? '—' : `${fmtNum(active.momentumDirectionalHitRatePct, 1)}%`}
                  </div>
                </div>
                <div>
                  Test sample
                  <div className="text-lg font-mono text-slate-200">{active.windows} windows</div>
                </div>
              </div>
            ) : (
              <p className="text-xs text-amber-200">Previous methodology. The updated aligned-horizon backtest has not been published yet.</p>
            )}
            <p className="text-xs text-slate-400">
              {(active.tradesTaken ?? 0) < 30 ? 'Small directional trade sample; results are inconclusive. ' : ''}
              Simulated research returns are not prop-firm performance. Forecast skill, real spreads, latency and account limits require further testing.
            </p>
          </div>
          {active.rangeBaseline && <div className="rounded-xl border border-white/10 p-4 space-y-3">
            <h3 className="text-sm font-semibold text-slate-200">Range forecast vs historical benchmark</h3>
            <div className="grid grid-cols-3 gap-2 text-xs text-slate-400">
              <div>Measure</div><div>TimesFM</div><div>Past returns</div>
              <div>Coverage</div><div className="font-mono text-slate-100">{fmtNum(active.bandCoveragePct,1)}%</div><div className="font-mono text-slate-100">{fmtNum(active.rangeBaseline.coveragePct,1)}%</div>
              <div>Avg. width</div><div className="font-mono text-slate-100">${fmtUsd(active.rangeBaseline.modelMeanBandWidthUsd)}</div><div className="font-mono text-slate-100">${fmtUsd(active.rangeBaseline.meanBandWidthUsd)}</div>
              <div>Range score</div><div className="font-mono text-slate-100">{fmtNum(active.meanIntervalScore,2)}</div><div className="font-mono text-slate-100">{fmtNum(active.rangeBaseline.meanIntervalScore,2)}</div>
            </div>
            <p className="text-xs text-slate-400">Lower score is better: it penalizes wide ranges and misses. {active.rangeBaseline.scoreSkillPct != null && `TimesFM improvement: ${fmtNum(active.rangeBaseline.scoreSkillPct,1)}%.`}</p>
          </div>}
          {active.gateDiagnostics && <div className="rounded-xl border border-white/10 p-4 space-y-2">
            <h3 className="text-sm font-semibold text-slate-200">Why the policy waited</h3>
            <div className="flex h-2.5 overflow-hidden rounded-full bg-white/10" aria-hidden="true">
              {([['moveOnly','bg-slate-500'],['uncertaintyOnly','bg-amber-500'],['both','bg-orange-400'],['qualified','bg-emerald-500']] as const).map(([k,color]) => <div key={k} className={color} style={{width: `${100*active.gateDiagnostics![k]/active.windows}%`}} />)}
            </div>
            <div className="grid grid-cols-2 gap-2 text-xs text-slate-400">
              <div>Move too small: {active.gateDiagnostics.moveOnly}</div><div>Uncertainty too high: {active.gateDiagnostics.uncertaintyOnly}</div>
              <div>Both: {active.gateDiagnostics.both}</div><div>Qualified: {active.gateDiagnostics.qualified}</div>
            </div>
          </div>}
          {active.tradesTaken > 0 && <EquityCurveChart data={active} />}

          <div className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12]">
            <table className="w-full min-w-[700px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Entry (Malta)</th>
                  <th className="px-4 py-2.5 text-right font-medium">Entry</th>
                  <th className="px-4 py-2.5 text-right font-medium">Predicted q50</th>
                  <th className="px-4 py-2.5 text-right font-medium">Actual Exit</th>
                  <th className="px-4 py-2.5 font-medium">Signal</th>
                  <th className="px-4 py-2.5 text-right font-medium">Trade Return</th>
                  <th className="px-4 py-2.5 font-medium">In q10–q90?</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {Array.isArray(active.windowsDetail) &&
                  active.windowsDetail.slice(-12).reverse().map((w, idx) => (
                    <tr key={idx} className="hover:bg-white/[0.02]">
                      <td className="px-4 py-2 font-mono text-slate-400 whitespace-nowrap">
                        {w.entryTime
                          ? new Date(w.entryTime).toLocaleString('en-GB', { timeZone: 'Europe/Malta', dateStyle: 'short', timeStyle: 'short' })
                          : '—'}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-200 tabular-nums">
                        ${fmtUsd(w.entryPrice)}
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-gold-300 tabular-nums">
                        ${fmtUsd(w.predQ50)}{' '}
                        <span className="text-[10px] text-slate-500">
                          ({(w.predMovePct ?? 0) >= 0 ? '+' : ''}
                          {fmtNum(w.predMovePct, 2)}%)
                        </span>
                      </td>
                      <td className="px-4 py-2 text-right font-mono text-slate-100 tabular-nums">
                        ${fmtUsd(w.actualExit)}{' '}
                        <span className="text-[10px] text-slate-500">
                          ({(w.actualMovePct ?? 0) >= 0 ? '+' : ''}
                          {fmtNum(w.actualMovePct, 2)}%)
                        </span>
                      </td>
                      <td
                        className={`px-4 py-2 font-mono font-semibold ${
                          w.signal === 'LONG'
                            ? 'text-emerald-400'
                            : w.signal === 'SHORT'
                              ? 'text-red-400'
                              : 'text-slate-500'
                        }`}
                      >
                        {w.signal || '—'}
                      </td>
                      <td
                        className={`px-4 py-2 text-right font-mono font-semibold tabular-nums ${
                          w.signal === 'SKIP'
                            ? 'text-slate-500'
                            : (w.tradeRetPct ?? 0) >= 0
                              ? 'text-emerald-400'
                              : 'text-red-400'
                        }`}
                      >
                        {w.signal === 'SKIP'
                          ? '—'
                          : `${(w.tradeRetPct ?? 0) >= 0 ? '+' : ''}${fmtNum(w.tradeRetPct, 2)}%`}
                      </td>
                      <td
                        className={`px-4 py-2 font-mono text-[11px] ${
                          w.inBand ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {w.inBand ? 'YES' : 'MISS'}
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
};

export default TimesFmBacktestSection;
