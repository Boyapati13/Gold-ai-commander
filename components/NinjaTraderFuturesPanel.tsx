import React, { useEffect, useMemo, useState } from 'react';
import { ShieldAlert, Calculator } from 'lucide-react';
import { estimateManualRisk } from '../research/risk-guardian.js';
import type { PersonalAccountSettings } from '../types';

interface NinjaTraderFuturesPanelProps {
  defaultStopDistance: number;
  settings?: PersonalAccountSettings;
  onUpdateSettings?: (patch: Partial<PersonalAccountSettings>) => void;
}

const DEFAULT_FEE_RT: Record<'MGC' | 'GC', number> = {
  MGC: 1.74,
  GC: 4.6,
};

const NinjaTraderFuturesPanel: React.FC<NinjaTraderFuturesPanelProps> = ({
  defaultStopDistance,
  settings,
  onUpdateSettings,
}) => {
  const [symbol, setSymbol] = useState<'MGC' | 'GC'>(settings?.preferredSymbol ?? 'MGC');
  const [accountBalance, setAccountBalance] = useState<number>(settings?.accountBalanceUsd ?? 10000);
  const [riskPct, setRiskPct] = useState<number>(settings?.riskPerTradePct ?? 1.0);
  const [contracts, setContracts] = useState<number>(1);
  const [stopDistance, setStopDistance] = useState<number>(() =>
    Math.max(1, Number(defaultStopDistance.toFixed(2)) || 10)
  );
  const [maxContracts, setMaxContracts] = useState<number>(settings?.maxContracts ?? 3);
  const [dailyRemaining, setDailyRemaining] = useState<number>(settings?.dailyMaxLossUsd ?? 500);
  const [reserveUsd, setReserveUsd] = useState<number>(settings?.totalReserveUsd ?? 150);
  const [roundTripFee, setRoundTripFee] = useState<number>(DEFAULT_FEE_RT[settings?.preferredSymbol ?? 'MGC']);

  // Keep synced when cloud settings arrive
  useEffect(() => {
    if (!settings) return;
    setSymbol(settings.preferredSymbol);
    setAccountBalance(settings.accountBalanceUsd);
    setRiskPct(settings.riskPerTradePct);
    setMaxContracts(settings.maxContracts);
    setDailyRemaining(settings.dailyMaxLossUsd);
    setReserveUsd(settings.totalReserveUsd);
    setRoundTripFee(DEFAULT_FEE_RT[settings.preferredSymbol]);
  }, [settings]);

  useEffect(() => {
    if (defaultStopDistance > 0 && Number.isFinite(defaultStopDistance)) setStopDistance(Number(defaultStopDistance.toFixed(2)));
  }, [defaultStopDistance]);

  const handleSymbolChange = (next: 'MGC' | 'GC') => {
    setSymbol(next);
    setRoundTripFee(DEFAULT_FEE_RT[next]);
    onUpdateSettings?.({ preferredSymbol: next });
  };

  const multiplier = symbol === 'GC' ? 100 : 10;
  const estimate = useMemo(() => estimateManualRisk({symbol,accountBalance,riskPct,contracts,stopDistance,maxContracts,dailyRemaining,reserveUsd,roundTripFee}), [symbol,accountBalance,riskPct,contracts,stopDistance,maxContracts,dailyRemaining,reserveUsd,roundTripFee]);
  const {perContractCost,targetRiskDollars,recommendedContracts,withinBudget} = estimate;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Calculator className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Manual futures risk estimate ({symbol})
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Sizes personal <strong className="text-slate-200">MGC</strong> ($10/pt) and{' '}
            <strong className="text-slate-200">GC</strong> ($100/pt) contracts against your account balance, remaining daily loss budget, and fees.
          </p>
        </div>

      </div>
      <p className="text-xs text-amber-300">Manual inputs only. Enter your remaining loss allowance and current fees. Broker account, drawdown rules, margin, and trade eligibility are not verified.</p>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:col-span-8">
          <div className="space-y-1">
            <div className="text-[11px] text-slate-400">Contract</div>
            <div className="grid grid-cols-2 gap-1 rounded-lg border border-white/[0.1] bg-[#0b0e12] p-1">
              {(['MGC', 'GC'] as const).map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => handleSymbolChange(sym)}
                  className={`rounded py-1.5 font-mono text-xs font-semibold transition-colors ${
                    symbol === sym
                      ? 'bg-gold-500/20 text-gold-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Account equity ($)</span>
            <input
              type="number"
              min={500}
              step={500}
              value={accountBalance}
              onChange={(e) => {
                const v = Math.max(100, Number(e.target.value) || 1000);
                setAccountBalance(v);
                onUpdateSettings?.({ accountBalanceUsd: v });
              }}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Risk / Trade (%)</span>
            <input
              type="number"
              min={0.1}
              max={10}
              step={0.25}
              value={riskPct}
              onChange={(e) => {
                const v = Math.min(10, Math.max(0.1, Number(e.target.value) || 1));
                setRiskPct(v);
                onUpdateSettings?.({ riskPerTradePct: v });
              }}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Contracts (Estimate: {recommendedContracts})</span>
            <div className="flex gap-1.5">
              <input
                type="number"
                min={1}
                step={1}
                value={contracts}
                onChange={(e) => setContracts(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
              {recommendedContracts > 0 && contracts !== recommendedContracts && (
                <button
                  type="button"
                  onClick={() => setContracts(recommendedContracts)}
                  className="rounded-lg border border-gold-500/40 bg-gold-500/15 px-2 text-[11px] font-semibold text-gold-300 hover:bg-gold-500/25 whitespace-nowrap"
                >
                  Fit
                </button>
              )}
            </div>
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Stop Distance ($/pt)</span>
            <input
              type="number"
              min={0.5}
              step={0.5}
              value={stopDistance}
              onChange={(e) => setStopDistance(Math.max(0.1, Number(e.target.value) || 1))}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Max Contracts Cap</span>
            <input
              type="number"
              min={1}
              step={1}
              value={maxContracts}
              onChange={(e) => {
                const v = Math.max(1, Math.floor(Number(e.target.value) || 1));
                setMaxContracts(v);
                onUpdateSettings?.({ maxContracts: v });
              }}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Remaining daily loss budget ($)</span>
            <input
              type="number"
              min={0}
              step={50}
              value={dailyRemaining}
              onChange={(e) => {
                const v = Math.max(0, Number(e.target.value) || 0);
                setDailyRemaining(v);
                onUpdateSettings?.({ dailyMaxLossUsd: v });
              }}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Safety Reserve + RT Fee ($)</span>
            <div className="flex gap-1.5">
              <input
                type="number"
                min={0}
                step={25}
                value={reserveUsd}
                onChange={(e) => {
                  const v = Math.max(0, Number(e.target.value) || 0);
                  setReserveUsd(v);
                  onUpdateSettings?.({ totalReserveUsd: v });
                }}
                aria-label="Safety reserve dollars"
                className="w-1/2 rounded-lg border border-white/[0.1] bg-[#0b0e12] px-2.5 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
              <input
                type="number"
                min={0}
                step={0.1}
                value={roundTripFee}
                onChange={(e) => setRoundTripFee(Math.max(0, Number(e.target.value) || 0))}
                aria-label="Round trip commission dollars"
                className="w-1/2 rounded-lg border border-white/[0.1] bg-[#0b0e12] px-2.5 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
            </div>
          </label>
        </div>

        {/* Fail-Closed Verdict Card */}
        <div
          className={`flex flex-col justify-between rounded-xl border p-4 lg:col-span-4 ${
            withinBudget
              ? 'border-white/10 bg-white/[0.03]'
              : 'border-red-500/35 bg-red-500/10'
          }`}
        >
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
              {withinBudget ? (
                <>
                  <Calculator className="h-4 w-4 text-gold-300" />
                  <span className="text-gold-300">Within entered budget · unverified</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-4 w-4 text-red-300" />
                  <span className="text-red-300">
                    Outside entered budget
                  </span>
                </>
              )}
            </div>
            <div className="font-mono text-xl font-bold text-slate-100 tabular-nums">
              ${(contracts * perContractCost).toFixed(2)} Est. Risk
            </div>
            <div className="font-mono text-[11px] text-slate-300 tabular-nums space-y-0.5">
              <div>
                {contracts} × {symbol} (${multiplier}/pt) · Target Budget ${targetRiskDollars.toFixed(0)} ({riskPct}%)
              </div>
              <div>
                Check broker margin independently.
              </div>
            </div>
          </div>

          <div className="mt-3 border-t border-white/[0.08] pt-2.5 text-[11px] text-slate-400">
            Estimate only · excludes slippage and does not establish trade eligibility.
          </div>
        </div>
      </div>
    </section>
  );
};

export default NinjaTraderFuturesPanel;

