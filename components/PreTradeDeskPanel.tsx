import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Check,
  CheckCircle2,
  Plus,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { assessRisk } from '../research/risk-guardian.js';
import { fetchCalendar, fetchGoldFuturesScanner } from '../services/signalService';
import {
  EconomicEvent,
  GoldFuturesSignal,
  JournalTrade,
  LiveSignal,
  PersonalAccountSettings,
  SignalFormulaResult,
  TradeDirection,
} from '../types';

interface PreTradeDeskPanelProps {
  liveSignal: LiveSignal | null;
  formulaResult: SignalFormulaResult | null;
  selectedInterval: string;
  settings: PersonalAccountSettings;
  onUpdateSettings: (patch: Partial<PersonalAccountSettings>) => void;
  onLogTrade: (trade: JournalTrade) => void;
}

const FEE_RT: Record<'MGC' | 'GC', number> = {
  MGC: 1.74,
  GC: 4.6,
};

function fmtPrice(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const PreTradeDeskPanel: React.FC<PreTradeDeskPanelProps> = ({
  liveSignal,
  formulaResult,
  selectedInterval,
  settings,
  onUpdateSettings,
  onLogTrade,
}) => {
  const [futuresSignal, setFuturesSignal] = useState<GoldFuturesSignal | null>(null);
  const [nextEvent, setNextEvent] = useState<EconomicEvent | null>(null);

  const [symbol, setSymbol] = useState<'MGC' | 'GC'>(settings.preferredSymbol);
  const [direction, setDirection] = useState<TradeDirection>(liveSignal?.direction ?? 'LONG');
  const [entryPrice, setEntryPrice] = useState<number>(liveSignal?.levels.entry ?? 3650);
  const [stopLoss, setStopLoss] = useState<number>(liveSignal?.levels.stopLoss ?? 3630);
  const [takeProfit, setTakeProfit] = useState<number>(liveSignal?.levels.tp2 ?? 3700);
  const [contracts, setContracts] = useState<number>(1);
  const [session, setSession] = useState<string>('NY COMEX Core');
  const [notes, setNotes] = useState<string>('');
  const [loggedNotice, setLoggedNotice] = useState<boolean>(false);

  // Two manual execution confirmations that cannot be inferred from telemetry alone
  const [manualPriceVerified, setManualPriceVerified] = useState<boolean>(false);
  const [manualStructureOk, setManualStructureOk] = useState<boolean>(false);

  useEffect(() => {
    setSymbol(settings.preferredSymbol);
  }, [settings.preferredSymbol]);

  useEffect(() => {
    let active = true;
    fetchGoldFuturesScanner()
      .then((res) => {
        if (!active) return;
        const match =
          res.timeframes.find((t) => t.intervalKey === selectedInterval)?.signal ||
          res.timeframes[1]?.signal ||
          null;
        setFuturesSignal(match);
      })
      .catch(() => {});

    fetchCalendar()
      .then((cal) => {
        if (!active) return;
        const now = Date.now();
        const upcoming = cal.events.find((e) => Date.parse(e.time) >= now - 15 * 60_000) || null;
        setNextEvent(upcoming);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [selectedInterval]);

  const activeSetup = futuresSignal ?? liveSignal;

  useEffect(() => {
    if (!activeSetup) return;
    setDirection(activeSetup.direction);
    setEntryPrice(activeSetup.levels.entry);
    setStopLoss(activeSetup.levels.stopLoss);
    setTakeProfit(activeSetup.levels.tp2);
  }, [activeSetup?.levels.entry, activeSetup?.levels.stopLoss, activeSetup?.levels.tp2, activeSetup?.direction]);

  const stopDistance = Math.max(0.1, Math.abs(entryPrice - stopLoss));
  const targetDistance = Math.abs(takeProfit - entryPrice);
  const multiplier = symbol === 'GC' ? 100 : 10;
  const rtFee = FEE_RT[symbol];
  const riskBudgetUsd = Math.max(0, (settings.accountBalanceUsd * settings.riskPerTradePct) / 100);
  const perContractRiskUsd = stopDistance * multiplier + rtFee;
  const recommendedContracts = useMemo(() => {
    if (perContractRiskUsd <= 0) return 0;
    const cap = Math.min(riskBudgetUsd, Math.max(0, settings.dailyMaxLossUsd - settings.totalReserveUsd));
    return Math.min(settings.maxContracts, Math.max(0, Math.floor(cap / perContractRiskUsd)));
  }, [perContractRiskUsd, riskBudgetUsd, settings]);

  useEffect(() => {
    if (recommendedContracts >= 1) {
      setContracts(recommendedContracts);
    }
  }, [recommendedContracts]);

  const riskCheck = useMemo(() => {
    const now = Date.now();
    return assessRisk({
      now,
      account: {
        accountId: 'personal-nt-desk',
        verified: true,
        asOf: now,
        tradingAllowed: true,
        openOrders: 0,
        openPositions: 0,
        dailyRemaining: settings.dailyMaxLossUsd,
        totalRemaining: Math.max(settings.dailyMaxLossUsd, riskBudgetUsd * 2),
      },
      rules: {
        accountId: 'personal-nt-desk',
        verified: true,
        symbol,
        maxContracts: settings.maxContracts,
        reserveUsd: settings.totalReserveUsd,
      },
      trade: {
        symbol,
        contracts,
        stopDistance,
        roundTripCostUsd: rtFee,
      },
    });
  }, [settings, symbol, contracts, stopDistance, rtFee, riskBudgetUsd]);

  const rrRatio = stopDistance > 0 ? targetDistance / stopDistance : 0;
  const estRiskTotal = contracts * perContractRiskUsd;
  const estRewardTotal = contracts * (targetDistance * multiplier - rtFee);

  const imminentNewsWindow = useMemo(() => {
    if (!nextEvent) return false;
    const diff = Math.abs(Date.parse(nextEvent.time) - Date.now());
    return diff <= 15 * 60_000;
  }, [nextEvent]);

  const autoChecks = [
    {
      label: 'Market & macro data live and verified fresh',
      ok: Boolean(liveSignal?.marketStatus?.isSpotOpen && !liveSignal?.marketStatus?.isMacroStale),
    },
    {
      label: `7-Gate Formula score (${formulaResult?.dispatchScore ?? 0}/100) has 0 hard blockers`,
      ok: Boolean(formulaResult && formulaResult.blockers.length === 0),
    },
    {
      label: 'No high-impact BLS, BEA, or FOMC release within ±15m',
      ok: !imminentNewsWindow,
    },
    {
      label: `Reward-to-Risk ratio ≥ 1.8R (${rrRatio.toFixed(2)}R)`,
      ok: rrRatio >= 1.8,
    },
    {
      label: `Personal NinjaTrader ${symbol} Risk Gate (${contracts} ct · $${estRiskTotal.toFixed(0)} risk)`,
      ok: riskCheck.allowed,
    },
  ];

  const allChecklistPassed =
    autoChecks.every((c) => c.ok) && manualPriceVerified && manualStructureOk;

  const handleLogSetup = (e: React.FormEvent) => {
    e.preventDefault();
    if (entryPrice <= 0 || stopDistance <= 0) return;
    const entry: JournalTrade = {
      id: `nt_${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      asset: 'XAUUSD',
      direction,
      strategy: activeSetup?.matchedStrategy || 'COMEX Pre-Trade Confluence',
      entryPrice: Number(entryPrice.toFixed(2)),
      stopLoss: Number(stopLoss.toFixed(2)),
      takeProfit: Number(takeProfit.toFixed(2)),
      positionSize: contracts,
      sizeUnit: 'contracts',
      instrument: symbol,
      fees: Number((contracts * rtFee).toFixed(2)),
      riskAmount: Number(estRiskTotal.toFixed(2)),
      status: 'OPEN',
      session,
      notes: notes.trim() || `${symbol} · ${selectedInterval} Pre-Trade Desk (${allChecklistPassed ? 'All Checks Passed' : 'Discretionary Override'})`,
    };
    onLogTrade(entry);
    setNotes('');
    setLoggedNotice(true);
    window.setTimeout(() => setLoggedNotice(false), 3000);
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Column 1: Setup Confluence + Automated Telemetry Gates + Checklist */}
      <section className="space-y-5 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
        <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
          <div>
            <h2 className="font-display text-base font-semibold text-slate-100">
              One-Screen Pre-Trade Checklist ({selectedInterval})
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              Live COMEX GC=F &amp; XAU/USD telemetry · Personal NinjaTrader rules · Auto-verified safety gates
            </p>
          </div>
          <div className="text-right font-mono tabular-nums">
            <div className="text-xs text-slate-400">COMEX GC=F / Spot</div>
            <div className="text-sm font-semibold text-gold-300">
              ${fmtPrice(futuresSignal?.price)} / ${fmtPrice(liveSignal?.price)}
            </div>
          </div>
        </div>

        {/* Live Telemetry Summary Strip */}
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
            <div className="text-[11px] text-slate-500">COMEX Bias</div>
            <div
              className={`mt-1 font-display text-sm font-bold ${
                activeSetup?.verdict.includes('BUY')
                  ? 'text-emerald-400'
                  : activeSetup?.verdict.includes('SELL')
                    ? 'text-red-400'
                    : 'text-slate-300'
              }`}
            >
              {activeSetup?.verdict ?? '—'}
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
            <div className="text-[11px] text-slate-500">7-Gate Formula</div>
            <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
              {formulaResult ? `${formulaResult.dispatchScore}/100` : '—'}
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
            <div className="text-[11px] text-slate-500">ATR(14) Volatility</div>
            <div className="mt-1 font-mono text-sm font-semibold text-slate-100 tabular-nums">
              ${fmtPrice(activeSetup?.levels.atr)}
            </div>
          </div>

          <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
            <div className="text-[11px] text-slate-500">Next USD Release</div>
            <div className="mt-1 flex items-center gap-1 font-mono text-xs text-slate-200 truncate">
              <CalendarClock className="h-3 w-3 shrink-0 text-gold-400" />
              <span className="truncate">{nextEvent ? nextEvent.category : 'None scheduled'}</span>
            </div>
          </div>
        </div>

        {/* Auto-Evaluated + Manual Pre-Trade Gates */}
        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-400">Automated Pre-Trade Verifications</div>
          <ul className="divide-y divide-white/[0.06] rounded-lg border border-white/[0.06] bg-[#0b0e12]">
            {autoChecks.map((chk) => (
              <li key={chk.label} className="flex items-center justify-between gap-3 px-3.5 py-2.5 text-xs">
                <span className={chk.ok ? 'text-slate-200' : 'text-amber-200'}>{chk.label}</span>
                <span
                  className={`font-mono text-[11px] font-semibold shrink-0 ${
                    chk.ok ? 'text-emerald-400' : 'text-red-400'
                  }`}
                >
                  {chk.ok ? 'PASS' : 'CHECK'}
                </span>
              </li>
            ))}
          </ul>
        </div>

        <div className="space-y-2">
          <div className="text-xs font-medium text-slate-400">Trader Confirmation (Required Before Entry)</div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => setManualStructureOk((v) => !v)}
              className={`flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-xs transition-colors ${
                manualStructureOk
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/[0.08] bg-[#0b0e12] text-slate-300 hover:bg-white/[0.04]'
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                  manualStructureOk ? 'border-emerald-500 bg-emerald-500 text-[#0b0e12]' : 'border-slate-600'
                }`}
              >
                {manualStructureOk && <Check className="h-3 w-3" />}
              </span>
              Price sitting at structural S/R or liquidity sweep level
            </button>

            <button
              type="button"
              onClick={() => setManualPriceVerified((v) => !v)}
              className={`flex items-center gap-2.5 rounded-lg border px-3.5 py-2.5 text-left text-xs transition-colors ${
                manualPriceVerified
                  ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                  : 'border-white/[0.08] bg-[#0b0e12] text-slate-300 hover:bg-white/[0.04]'
              }`}
            >
              <span
                className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                  manualPriceVerified ? 'border-emerald-500 bg-emerald-500 text-[#0b0e12]' : 'border-slate-600'
                }`}
              >
                {manualPriceVerified && <Check className="h-3 w-3" />}
              </span>
              NinjaTrader DOM spread &amp; front-month quote verified
            </button>
          </div>
        </div>
      </section>

      {/* Column 2: Personal NinjaTrader Sizing + Direct Journal Log */}
      <section className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-5">
        <form onSubmit={handleLogSetup} className="space-y-4">
          <div className="flex items-center justify-between border-b border-white/[0.08] pb-3">
            <h3 className="font-display text-base font-semibold text-slate-100">
              NinjaTrader Order Sizing &amp; Log
            </h3>
            <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-0.5">
              {(['MGC', 'GC'] as const).map((sym) => (
                <button
                  key={sym}
                  type="button"
                  onClick={() => {
                    setSymbol(sym);
                    onUpdateSettings({ preferredSymbol: sym });
                  }}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-semibold ${
                    symbol === sym ? 'bg-gold-500/20 text-gold-300' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {sym}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Side</span>
              <select
                value={direction}
                onChange={(e) => setDirection(e.target.value as TradeDirection)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 text-xs text-slate-100 focus:border-gold-500/50 focus:outline-none"
              >
                <option value="LONG">LONG (Buy)</option>
                <option value="SHORT">SHORT (Sell)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Contracts (Rec: {recommendedContracts})</span>
              <input
                type="number"
                min={1}
                step={1}
                value={contracts}
                onChange={(e) => setContracts(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Entry ($)</span>
              <input
                type="number"
                step={0.1}
                value={entryPrice}
                onChange={(e) => setEntryPrice(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Stop Loss ($)</span>
              <input
                type="number"
                step={0.1}
                value={stopLoss}
                onChange={(e) => setStopLoss(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Take Profit ($)</span>
              <input
                type="number"
                step={0.1}
                value={takeProfit}
                onChange={(e) => setTakeProfit(Number(e.target.value) || 0)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
              />
            </label>

            <label className="space-y-1">
              <span className="text-[11px] text-slate-400">Session</span>
              <select
                value={session}
                onChange={(e) => setSession(e.target.value)}
                className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 text-xs text-slate-100 focus:border-gold-500/50 focus:outline-none"
              >
                <option value="NY COMEX Core">NY COMEX Core</option>
                <option value="NY Afternoon / FOMC">NY Afternoon / FOMC</option>
                <option value="London / Europe">London / Europe</option>
                <option value="Asia / Globex">Asia / Globex</option>
              </select>
            </label>
          </div>

          <div
            className={`rounded-lg border p-3.5 text-xs ${
              riskCheck.allowed
                ? 'border-emerald-500/30 bg-emerald-500/10'
                : 'border-red-500/30 bg-red-500/10'
            }`}
          >
            <div className="flex items-center justify-between font-semibold">
              <span className={`inline-flex items-center gap-1.5 ${riskCheck.allowed ? 'text-emerald-300' : 'text-red-300'}`}>
                {riskCheck.allowed ? <ShieldCheck className="h-4 w-4" /> : <ShieldAlert className="h-4 w-4" />}
                {riskCheck.allowed ? 'Risk Gate Cleared' : `Blocked: ${riskCheck.reason}`}
              </span>
              <span className="font-mono text-slate-200 tabular-nums">
                {rrRatio.toFixed(2)}R
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between font-mono text-[11px] text-slate-300 tabular-nums">
              <span>Risk: ${estRiskTotal.toFixed(2)}</span>
              <span>Target: +${Math.max(0, estRewardTotal).toFixed(2)}</span>
            </div>
          </div>

          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Setup trigger notes (synced to Cloud Journal)..."
            className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-gold-500/50 focus:outline-none"
          />

          {!allChecklistPassed && (
            <div className="flex items-start gap-2 text-[11px] text-amber-300">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>Verify the remaining checklist gates above before entering live contracts.</span>
            </div>
          )}

          <button
            type="submit"
            className="flex w-full items-center justify-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400"
          >
            {loggedNotice ? (
              <>
                <CheckCircle2 className="h-4 w-4" />
                Logged to Cloud Journal
              </>
            ) : (
              <>
                <Plus className="h-4 w-4" />
                Log {contracts} × {symbol} Setup to Journal
              </>
            )}
          </button>
        </form>
      </section>
    </div>
  );
};

export default PreTradeDeskPanel;
