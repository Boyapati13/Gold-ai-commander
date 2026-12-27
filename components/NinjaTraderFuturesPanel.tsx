import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldAlert, ShieldCheck, Plug, LogOut } from 'lucide-react';
import { assessRisk } from '../research/risk-guardian.js';
import {
  disconnectNinjaTrader,
  fetchNinjaTraderAuthUrl,
  fetchNinjaTraderStatus,
} from '../services/signalService';
import { NinjaTraderStatus, PersonalAccountSettings } from '../types';

interface NinjaTraderFuturesPanelProps {
  defaultStopDistance: number;
  settings?: PersonalAccountSettings;
  onUpdateSettings?: (patch: Partial<PersonalAccountSettings>) => void;
}

const INTRADAY_MARGIN_REF: Record<'MGC' | 'GC', number> = {
  MGC: 1100,
  GC: 11000,
};

const DEFAULT_FEE_RT: Record<'MGC' | 'GC', number> = {
  MGC: 1.74,
  GC: 4.6,
};

const NinjaTraderFuturesPanel: React.FC<NinjaTraderFuturesPanelProps> = ({
  defaultStopDistance,
  settings,
  onUpdateSettings,
}) => {
  const [ntStatus, setNtStatus] = useState<NinjaTraderStatus | null>(null);
  const [statusChecked, setStatusChecked] = useState<boolean>(false);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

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
  const [propFirmMode, setPropFirmMode] = useState<boolean>(settings?.propFirmMode ?? true);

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
    setPropFirmMode(settings.propFirmMode ?? true);
  }, [settings]);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const refreshStatus = useCallback(async () => {
    try {
      const res = await fetchNinjaTraderStatus();
      setNtStatus(res);
    } finally {
      setStatusChecked(true);
    }
  }, []);

  useEffect(() => {
    if (defaultStopDistance > 0 && Number.isFinite(defaultStopDistance)) {
      setStopDistance(Number(defaultStopDistance.toFixed(2)));
    }
  }, [defaultStopDistance]);

  useEffect(() => {
    refreshStatus();
  }, [refreshStatus]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'NINJATRADER_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setConnectError(null);
        refreshStatus();
      } else if (event.data?.type === 'NINJATRADER_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setConnectError(event.data?.error || 'Authentication failed');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [refreshStatus]);

  const handleConnect = async () => {
    setConnectError(null);
    setConnecting(true);
    try {
      const auth = await fetchNinjaTraderAuthUrl(ntStatus?.environment || 'demo');
      if (auth.error || !auth.url) {
        setConnecting(false);
        setConnectError(auth.error || 'NinjaTrader OAuth URL unavailable.');
        return;
      }
      const popup = window.open(auth.url, 'ninjatrader_oauth_risk', 'width=580,height=720');
      if (!popup) {
        setConnecting(false);
        setConnectError('Allow popups to authenticate with NinjaTrader.');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await refreshStatus();
      }, 500);
    } catch (err: any) {
      setConnecting(false);
      setConnectError(err?.message || 'OAuth error');
    }
  };

  const handleDisconnect = async () => {
    await disconnectNinjaTrader();
    setConnectError(null);
    await refreshStatus();
  };

  const handleSymbolChange = (next: 'MGC' | 'GC') => {
    setSymbol(next);
    setRoundTripFee(DEFAULT_FEE_RT[next]);
    onUpdateSettings?.({ preferredSymbol: next });
  };

  const multiplier = symbol === 'GC' ? 100 : 10;
  const perContractCost = stopDistance * multiplier + roundTripFee;
  const targetRiskDollars = Math.max(0, (accountBalance * riskPct) / 100);
  const safeDailyBudget = Math.max(0, dailyRemaining - reserveUsd);
  const recommendedContracts = useMemo(() => {
    if (perContractCost <= 0) return 0;
    const riskCap = Math.min(targetRiskDollars, safeDailyBudget);
    return Math.min(maxContracts, Math.max(0, Math.floor(riskCap / perContractCost)));
  }, [perContractCost, targetRiskDollars, safeDailyBudget, maxContracts]);

  const assessment = useMemo(() => {
    const now = Date.now();
    return assessRisk({
      now,
      account: {
        accountId: 'personal-nt-account',
        verified: true,
        asOf: now,
        tradingAllowed: true,
        openOrders: 0,
        openPositions: 0,
        dailyRemaining,
        totalRemaining: Math.max(dailyRemaining, targetRiskDollars * 2),
      },
      rules: {
        accountId: 'personal-nt-account',
        verified: true,
        symbol,
        maxContracts,
        reserveUsd,
      },
      trade: {
        symbol,
        contracts,
        stopDistance,
        roundTripCostUsd: roundTripFee,
      },
    });
  }, [symbol, contracts, stopDistance, roundTripFee, maxContracts, dailyRemaining, reserveUsd, targetRiskDollars]);

  const marginEst = contracts * INTRADAY_MARGIN_REF[symbol];
  const marginExceeded = marginEst > accountBalance;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              Personal NinjaTrader Account Risk Gate ({symbol})
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Sizes personal <strong className="text-slate-200">MGC</strong> ($10/pt) and{' '}
            <strong className="text-slate-200">GC</strong> ($100/pt) contracts against your account balance, daily max loss, and intraday margin.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => {
              const next = !propFirmMode;
              setPropFirmMode(next);
              onUpdateSettings?.({ propFirmMode: next });
            }}
            className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              propFirmMode
                ? 'border-gold-500/40 bg-gold-500/15 text-gold-300'
                : 'border-white/[0.1] bg-white/[0.04] text-slate-300'
            }`}
          >
            {propFirmMode ? 'Prop Firm Sim Mode (Active)' : 'Standard MCP Mode'}
          </button>
        </div>
      </div>

      {propFirmMode && (
        <div className="rounded-lg border border-gold-500/30 bg-gold-500/[0.07] px-4 py-3 text-xs leading-relaxed text-slate-200">
          <strong className="text-gold-300">Prop Firm Simulation / Evaluation Account:</strong> NinjaTrader MCP automated broker connection is restricted by brokers for simulation accounts. Aurum Gold Desk operates in <strong className="text-slate-100">Prop Firm Sim Mode</strong>: automated risk calculation, max daily loss, contract auto-fit, and cloud trade journal logging remain 100% active for your manual DOM / Rithmic / Tradovate Desktop execution.
        </div>
      )}

      {connectError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-2.5 text-xs text-amber-200">
          {connectError}
        </div>
      )}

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
            <span className="text-[11px] text-slate-400">NT Balance ($)</span>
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
            <span className="text-[11px] text-slate-400">Contracts (Rec: {recommendedContracts})</span>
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
            <span className="text-[11px] text-slate-400">Personal Daily Loss Cap ($)</span>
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
            assessment.allowed && !marginExceeded
              ? 'border-emerald-500/35 bg-emerald-500/10'
              : 'border-red-500/35 bg-red-500/10'
          }`}
        >
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
              {assessment.allowed && !marginExceeded ? (
                <>
                  <ShieldCheck className="h-4 w-4 text-emerald-300" />
                  <span className="text-emerald-300">PERSONAL GATE: ALLOWED</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-4 w-4 text-red-300" />
                  <span className="text-red-300">
                    BLOCKED: {marginExceeded ? 'intraday-margin' : assessment.reason}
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
                Est. Intraday Margin ${marginEst.toLocaleString()} vs Balance ${accountBalance.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="mt-3 border-t border-white/[0.08] pt-2.5 text-[11px] text-slate-400">
            Endpoint: <code className="text-slate-300">{ntStatus?.endpoint || 'https://mcp-demo.tradovateapi.com/mcp'}</code> · Settings cloud-sync when signed in.
          </div>
        </div>
      </div>
    </section>
  );
};

export default NinjaTraderFuturesPanel;
