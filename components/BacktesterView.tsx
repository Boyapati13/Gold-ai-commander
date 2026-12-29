import React, { useCallback, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, Play, TrendingDown, TrendingUp } from 'lucide-react';
import NewsStrategyPanel from './NewsStrategyPanel';
import { runBacktest } from '../services/signalService';
import { BacktestResponse, BacktestStrategyResult } from '../types';

const INTERVALS = [
  { id: '5m', label: '5m' },
  { id: '15m', label: '15m' },
  { id: '1h', label: '1H' },
  { id: '4h', label: '4H' },
  { id: '1d', label: '1D' },
];

const BAR_OPTIONS = [
  { value: 1000, label: '1,000 bars' },
  { value: 2000, label: '2,000 bars' },
  { value: 3000, label: '3,000 bars' },
  { value: 5000, label: '5,000 bars (futures)' },
  { value: 15000, label: 'All available up to 15,000 (futures)' },
];

const RR_OPTIONS = [1.5, 2.0, 2.5, 3.0, 3.5];

function verdictStyle(verdict: string): string {
  if (verdict === 'Both historical splits positive') return 'text-emerald-300 bg-emerald-500/15 border-emerald-500/35';
  if (verdict === 'OOS Positive') return 'text-emerald-400 bg-emerald-500/10 border-emerald-500/25';
  if (verdict.startsWith('Mixed')) return 'text-slate-300 bg-white/[0.05] border-white/[0.1]';
  if (verdict.startsWith('Low Sample')) return 'text-amber-300 bg-amber-500/10 border-amber-500/25';
  return 'text-red-400 bg-red-500/10 border-red-500/25';
}

const EquityChart: React.FC<{ result: BacktestStrategyResult }> = ({ result }) => {
  const { points, minEq, maxEq, startEq, endEq } = useMemo(() => {
    const curve = result.equityCurve;
    if (!curve.length) return { points: '', minEq: 9000, maxEq: 11000, startEq: 10000, endEq: 10000 };
    const values = curve.map((p) => p.equity);
    const min = Math.min(...values, 10000) * 0.985;
    const max = Math.max(...values, 10000) * 1.015;
    const span = max - min || 1;
    const w = 720;
    const h = 190;
    const padX = 8;
    const padY = 12;
    const pts = curve
      .map((p, idx) => {
        const x = padX + (idx / Math.max(1, curve.length - 1)) * (w - padX * 2);
        const y = h - padY - ((p.equity - min) / span) * (h - padY * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(' ');
    return { points: pts, minEq: min, maxEq: max, startEq: 10000, endEq: curve[curve.length - 1].equity };
  }, [result]);

  const baseY = (() => {
    const span = maxEq - minEq || 1;
    return 190 - 12 - ((startEq - minEq) / span) * (190 - 24);
  })();
  const isUp = endEq >= startEq;

  return (
    <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
      <div className="mb-2 flex items-center justify-between gap-2 text-xs">
        <span className="font-medium text-slate-300">
          Development Equity Curve ($10,000 start · {result.strategyName})
        </span>
        <span className={`font-mono font-semibold tabular-nums ${isUp ? 'text-emerald-400' : 'text-red-400'}`}>
          ${endEq.toLocaleString(undefined, { maximumFractionDigits: 0 })} ({result.netReturnPct >= 0 ? '+' : ''}
          {result.netReturnPct}%)
        </span>
      </div>
      <svg viewBox="0 0 720 190" className="h-44 w-full overflow-visible" role="img" aria-label="Strategy equity curve">
        <line
          x1="8"
          y1={baseY}
          x2="712"
          y2={baseY}
          stroke="rgba(255,255,255,0.14)"
          strokeDasharray="4 4"
          strokeWidth="1"
        />
        <polyline
          fill="none"
          stroke={isUp ? '#34d399' : '#f87171'}
          strokeWidth="2.2"
          strokeLinejoin="round"
          strokeLinecap="round"
          points={points}
        />
      </svg>
      <div className="mt-1 flex justify-between font-mono text-[11px] text-slate-500 tabular-nums">
        <span>Peak/Base: ${startEq.toLocaleString()}</span>
        <span>Closed-trade DD: -{result.maxDrawdownPct}%</span>
      </div>
    </div>
  );
};

const BacktesterView: React.FC = () => {
  const [interval, setIntervalValue] = useState<string>('4h');
  const [bars, setBars] = useState<number>(3000);
  const [rrTarget, setRrTarget] = useState<number>(2.5);
  const [feePct, setFeePct] = useState<number>(0.08);
  const [allowShorts, setAllowShorts] = useState<boolean>(true);
  const [riskPct, setRiskPct] = useState<number>(1.0);

  const [data, setData] = useState<BacktestResponse | null>(null);
  const [selectedStrategyId, setSelectedStrategyId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const execute = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    setData(null);
    try {
      const res = await runBacktest({
        market: 'GC_FUTURES',
        interval,
        bars,
        rrTarget,
        feePctRoundTrip: feePct,
        allowShorts,
        riskPerTradePct: riskPct,
      });
      setData(res);
      setSelectedStrategyId(res.topStrategyId);
    } catch (err: any) {
      setError(err?.message || 'Unable to run historical backtest.');
    } finally {
      setIsLoading(false);
    }
  }, [interval, bars, rrTarget, feePct, allowShorts, riskPct]);

  const selectedStrategy =
    data?.results.find((r) => r.strategyId === selectedStrategyId) || data?.results[0] || null;
  const winner = data?.results.find(r=>r.strategyId===data.topStrategyId) || null;
  const metric = (n:number|null, suffix='') => n==null ? '—' : n.toFixed(2)+suffix;

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-4 p-3 sm:space-y-6 sm:p-6 lg:p-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-100">
            Historical Strategy Backtester
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Historical strategy research on closed COMEX gold futures bars. Next-bar entries and signal exits, gap-aware stops, cost-adjusted risk sizing.
          </p>
        </div>

        <button
          type="button"
          onClick={execute}
          disabled={isLoading}
          className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 disabled:opacity-50 whitespace-nowrap shrink-0"
        >
          <Play className="h-3.5 w-3.5" />
          {isLoading ? 'Running Backtest...' : 'Run Backtest'}
        </button>
      </div>

      <NewsStrategyPanel />

      {/* Controls Bar */}
      <section className="grid grid-cols-1 gap-4 rounded-xl border border-white/[0.08] bg-[#11161d] p-5 sm:grid-cols-2 lg:grid-cols-6">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-slate-400">Historical market</p>
          <div className="rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3 py-2 text-xs text-slate-100">COMEX Gold Futures · GC=F</div>
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400">Timeframe</label>
          <div className="grid grid-cols-5 gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-1">
            {INTERVALS.map((iv) => (
              <button
                key={iv.id}
                type="button"
                onClick={() => setIntervalValue(iv.id)}
                className={`rounded-md py-1.5 font-mono text-xs font-medium transition-colors ${
                  interval === iv.id ? 'bg-[#1a1f28] text-slate-100' : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {iv.label}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="bt-bars" className="text-xs font-medium text-slate-400">
            History Depth
          </label>
          <select
            id="bt-bars"
            value={bars}
            onChange={(e) => setBars(Number(e.target.value))}
            className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3 py-2 text-xs text-slate-100 focus:border-gold-500 focus:outline-none"
          >
            {BAR_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="bt-rr" className="text-xs font-medium text-slate-400">
            Fixed R:R Target
          </label>
          <select
            id="bt-rr"
            value={rrTarget}
            onChange={(e) => setRrTarget(Number(e.target.value))}
            className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 focus:border-gold-500 focus:outline-none"
          >
            {RR_OPTIONS.map((rr) => (
              <option key={rr} value={rr}>
                1:{rr.toFixed(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="space-y-1.5">
          <label htmlFor="bt-fee" className="text-xs font-medium text-slate-400">
            Round-Trip Fee (%)
          </label>
          <input
            id="bt-fee"
            type="number"
            min="0"
            max="0.5"
            step="0.01"
            value={feePct}
            onChange={(e) => setFeePct(Math.max(0, Math.min(0.5, Number(e.target.value) || 0)))}
            className="w-full rounded-lg border border-white/[0.08] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 focus:border-gold-500 focus:outline-none"
          />
        </div>

        <div className="space-y-1.5">
          <label className="text-xs font-medium text-slate-400">Sides &amp; Risk/Trade</label>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setAllowShorts((v) => !v)}
              className="flex-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] px-2.5 py-2 text-xs font-medium text-slate-200 hover:border-gold-500/40 whitespace-nowrap"
            >
              {allowShorts ? 'Long+Short' : 'Long Only'}
            </button>
            <input
              type="number"
              min="0.25"
              max="3"
              step="0.25"
              value={riskPct}
              aria-label="Risk percent per trade"
              onChange={(e) => setRiskPct(Math.max(0.25, Math.min(3, Number(e.target.value) || 1)))}
              className="w-16 rounded-lg border border-white/[0.08] bg-[#0b0e12] px-2 py-2 text-center font-mono text-xs text-slate-100 focus:border-gold-500 focus:outline-none"
            />
          </div>
        </div>
      </section>

      {error && (
        <div className="flex items-center gap-2.5 rounded-xl border border-red-500/25 bg-red-500/[0.07] px-5 py-3.5 text-sm text-red-200">
          <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {!data && !isLoading && !error && <p className="rounded-xl border border-white/10 bg-[#11161d] p-4 text-sm text-slate-400">Choose your timeframe and settings, then select Run Backtest.</p>}

      {data && (
        <>
          <div className="rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-xs text-slate-300 space-y-1">
            <div className="font-semibold text-gold-400">{data.dataSource}</div>
            <div>{data.historyNote}</div>
            {data.historyQuality && <div>Feed: {(data.historyQuality.availableBars??data.totalBarsFetched).toLocaleString()} completed bars available · {data.historyQuality.emptyBars} empty and {data.historyQuality.invalidBars} malformed rows excluded · {data.historyQuality.partial4hBuckets} session-short/incomplete 4H buckets in fetched history.</div>}
          </div>
          <section className="rounded-xl border border-amber-500/25 bg-[#11161d] p-4 space-y-3">
            <h2 className="text-sm font-bold text-gold-300">Validation · research only</h2>
            <p className="text-xs text-slate-300">Strategies are ranked on the first 60% of bars after 205 warm-up bars. Only a candidate with at least 20 trades, positive expectancy and profit factor above 1 is evaluated on the last 40%. Repeated testing is not independent forward validation. Intraday UTC-session systems are excluded on 4H and daily bars.</p>
            <p className="text-sm font-semibold text-amber-300">{!winner?'No development candidate qualified':data.validationStatus==='INSUFFICIENT_HOLDOUT_TRADES'?'Fewer than 30 holdout trades — not validated':data.validationStatus==='HOLDOUT_OR_STRESS_FAILED'?'Holdout or cost stress failed':'Further forward review required'}</p>
            {data.holdout && <div className="grid gap-3 sm:grid-cols-2">{([['Holdout',data.holdout.base],['Holdout · 2× costs',data.holdout.stress]] as const).map(([label,m])=><div key={label} className="rounded-lg border border-white/10 p-3"><h3 className="text-xs font-semibold">{label}</h3><p className="mt-1 font-mono text-lg">{metric(m.totalR,'R')}</p><p className="text-xs text-slate-400">{m.totalTrades} trades · PF {metric(m.profitFactor)} · expectancy {metric(m.expectancyR,'R')} · closed DD {metric(m.maxDrawdownPct,'%')}</p></div>)}</div>}
            <p className="text-xs text-slate-500">No live execution or trade alerts. — means undefined or intentionally untested.</p>
          </section>
          {/* Summary KPI Row */}
          {winner && (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-xl border border-white/[0.08] bg-[#11161d] p-5">
              <div className="text-xs text-slate-400">Development candidate</div>
              <div className="mt-1.5 font-display text-sm font-bold text-gold-400 truncate">
                {winner.strategyName}
              </div>
              <div className="mt-1 flex items-center gap-1.5 text-xs text-slate-400">
                <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                {winner.verdict}
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#11161d] p-5">
              <div className="text-xs text-slate-400">Development Expectancy / Profit Factor</div>
              <div className="mt-1.5 font-mono text-xl font-semibold text-slate-50 tabular-nums">
                {metric(winner.expectancyR,'R')} · PF {metric(winner.profitFactor)}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                {winner.totalTrades} trades · {metric(winner.winRatePct,'%')} win rate
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#11161d] p-5">
              <div className="text-xs text-slate-400">Development Return vs Buy &amp; Hold</div>
              <div className={`mt-1.5 flex items-center gap-2 font-mono text-xl font-semibold tabular-nums ${winner.netReturnPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                {winner.netReturnPct >= 0 ? <TrendingUp className="h-4 w-4" /> : <TrendingDown className="h-4 w-4" />}
                {winner.netReturnPct >= 0 ? '+' : ''}
                {winner.netReturnPct}%
              </div>
              <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                Buy &amp; Hold: {data.buyAndHoldPct >= 0 ? '+' : ''}
                {data.buyAndHoldPct}% · DD -{winner.maxDrawdownPct}%
              </div>
            </div>

            <div className="rounded-xl border border-white/[0.08] bg-[#11161d] p-5">
              <div className="text-xs text-slate-400">Test Window ({data.interval.toUpperCase()})</div>
              <div className="mt-1.5 font-mono text-sm font-semibold text-slate-100 tabular-nums">
                {data.testStart.slice(0, 10)} → {data.testEnd.slice(0, 10)}
              </div>
              <div className="mt-1 font-mono text-xs text-slate-400 tabular-nums">
                {data.barsTested.toLocaleString()} closed candles · {data.assumptions.feePctRoundTrip}% fee
              </div>
            </div>
          </div>

          )}
          {/* Ranked Comparison Table */}
          <section className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#11161d]">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.08] px-5 py-3.5">
              <h2 className="font-display text-sm font-semibold text-slate-100">
                Development Strategy Comparison ({data.symbolLabel} · {data.interval.toUpperCase()})
              </h2>
              <span className="text-xs text-slate-500">
                Click any row to inspect its equity curve and trade log
              </span>
            </div>

            <table className="w-full min-w-[920px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-slate-400">
                  <th className="px-5 py-3 font-medium">Strategy</th>
                  <th className="px-3 py-3 text-right font-medium">Trades</th>
                  <th className="px-3 py-3 text-right font-medium">Win %</th>
                  <th className="px-3 py-3 text-right font-medium">PF</th>
                  <th className="px-3 py-3 text-right font-medium">Dev PF</th>
                  <th className="px-3 py-3 text-right font-medium">Holdout PF</th>
                  <th className="px-3 py-3 text-right font-medium">Exp.</th>
                  <th className="px-3 py-3 text-right font-medium">Return</th>
                  <th className="px-3 py-3 text-right font-medium">DD</th>
                  <th className="px-5 py-3 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {data.results.map((r) => {
                  const isSel = selectedStrategy?.strategyId === r.strategyId;
                  return (
                    <tr
                      key={r.strategyId}
                      onClick={() => setSelectedStrategyId(r.strategyId)}
                      className={`cursor-pointer transition-colors ${
                        isSel ? 'bg-gold-500/[0.08]' : 'hover:bg-white/[0.03]'
                      }`}
                    >
                      <td className="px-5 py-3.5">
                        <div className="font-semibold text-slate-100">{r.strategyName}</div>
                        <div className="mt-0.5 text-[11px] text-slate-500 line-clamp-1">{r.description}</div>
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono text-slate-300 tabular-nums">
                        {r.totalTrades}
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono text-slate-200 tabular-nums">
                        {metric(r.winRatePct,'%')}
                      </td>
                      <td className={`px-3 py-3.5 text-right font-mono font-semibold tabular-nums ${(r.profitFactor ?? 0) >= 1.5 ? 'text-emerald-400' : (r.profitFactor ?? 0) >= 1 ? 'text-slate-200' : 'text-red-400'}`}>
                        {metric(r.profitFactor)}
                      </td>
                      <td className={`px-3 py-3.5 text-right font-mono tabular-nums ${(r.isProfitFactor ?? 0) >= 1.2 ? 'text-emerald-400' : (r.isProfitFactor ?? 0) >= 1 ? 'text-slate-300' : 'text-red-400'}`}>
                        {metric(r.isProfitFactor)}
                      </td>
                      <td className={`px-3 py-3.5 text-right font-mono font-semibold tabular-nums ${(r.oosProfitFactor ?? 0) >= 1.2 ? 'text-emerald-300' : (r.oosProfitFactor ?? 0) >= 1 ? 'text-slate-200' : 'text-red-400'}`}>
                        {metric(r.oosProfitFactor)}
                      </td>
                      <td className={`px-3 py-3.5 text-right font-mono font-semibold tabular-nums ${(r.expectancyR ?? 0) > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {metric(r.expectancyR,'R')}
                      </td>
                      <td className={`px-3 py-3.5 text-right font-mono font-semibold tabular-nums ${r.netReturnPct >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                        {r.netReturnPct >= 0 ? '+' : ''}
                        {r.netReturnPct}%
                      </td>
                      <td className="px-3 py-3.5 text-right font-mono text-slate-400 tabular-nums">
                        -{r.maxDrawdownPct}%
                      </td>
                      <td className="px-5 py-3.5 whitespace-nowrap">
                        <span className={`inline-block rounded border px-2 py-0.5 text-[11px] font-medium ${verdictStyle(r.verdict)}`}>
                          {r.verdict}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>

          {/* Selected Strategy Deep Dive: Equity Curve + Trade Log */}
          {selectedStrategy && (
            <section className="space-y-4 rounded-xl border border-white/[0.08] bg-[#11161d] p-6">
              <EquityChart result={selectedStrategy} />

              <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-5">
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-slate-500">Avg Win</div>
                  <div className="mt-0.5 font-mono font-semibold text-emerald-400 tabular-nums">+{selectedStrategy.avgWinR}R</div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-slate-500">Avg Loss</div>
                  <div className="mt-0.5 font-mono font-semibold text-red-400 tabular-nums">-{selectedStrategy.avgLossR}R</div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-slate-500">Total R</div>
                  <div className={`mt-0.5 font-mono font-semibold tabular-nums ${selectedStrategy.totalR >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                    {selectedStrategy.totalR >= 0 ? '+' : ''}
                    {selectedStrategy.totalR}R
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-slate-500">Max Losing Streak</div>
                  <div className="mt-0.5 font-mono font-semibold text-slate-200 tabular-nums">{selectedStrategy.maxConsecLosses} losses</div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-slate-500">Source</div>
                  <div className="mt-0.5 truncate font-medium text-slate-300">{data.symbolLabel}</div>
                </div>
              </div>

              <div className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12]">
                <table className="w-full min-w-[720px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Entry → Exit</th>
                      <th className="px-3 py-2.5 font-medium">Side</th>
                      <th className="px-3 py-2.5 text-right font-medium">Entry</th>
                      <th className="px-3 py-2.5 text-right font-medium">Exit</th>
                      <th className="px-3 py-2.5 text-right font-medium">Net R</th>
                      <th className="px-3 py-2.5 text-right font-medium">P&amp;L</th>
                      <th className="px-4 py-2.5 font-medium">Exit Reason</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {selectedStrategy.recentTrades.map((t, idx) => (
                      <tr key={`${t.entryTime}-${idx}`} className="hover:bg-white/[0.02]">
                        <td className="px-4 py-2.5 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                          {t.entryTime.slice(0, 10)} → {t.exitTime.slice(0, 10)}
                        </td>
                        <td className={`px-3 py-2.5 font-semibold whitespace-nowrap ${t.direction === 'LONG' ? 'text-emerald-400' : 'text-red-400'}`}>
                          {t.direction}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-200 tabular-nums">
                          ${t.entryPrice.toLocaleString()}
                        </td>
                        <td className="px-3 py-2.5 text-right font-mono text-slate-200 tabular-nums">
                          ${t.exitPrice.toLocaleString()}
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono font-semibold tabular-nums ${t.rMultiple > 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {t.rMultiple > 0 ? '+' : ''}
                          {t.rMultiple}R
                        </td>
                        <td className={`px-3 py-2.5 text-right font-mono tabular-nums ${t.pnl >= 0 ? 'text-emerald-400' : 'text-red-400'}`}>
                          {t.pnl >= 0 ? '+' : ''}${t.pnl.toFixed(0)}
                        </td>
                        <td className="px-4 py-2.5 text-slate-400 whitespace-nowrap">{t.reason}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              <p className="text-[11px] leading-relaxed text-slate-500">
                Historical simulation note: Past performance does not guarantee future results. Entry fills use next-bar open price, stop-loss assumes worst-case priority on ambiguous candles and gaps fill at the worse open. Drawdown is closed-trade equity only; futures roll and integer contract sizing are not modelled. {data.assumptions.feePctRoundTrip}% round-trip fee/slippage estimated cost is deducted per trade. Live macro news/funding overlays are not retroactively included.
              </p>
            </section>
          )}
        </>
      )}
    </div>
  );
};

export default BacktesterView;

