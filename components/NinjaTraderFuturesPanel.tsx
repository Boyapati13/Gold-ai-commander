import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ShieldAlert, ShieldCheck, Plug, LogOut } from 'lucide-react';
import { assessRisk } from '../research/risk-guardian.js';
import {
  disconnectNinjaTrader,
  fetchNinjaTraderAuthUrl,
  fetchNinjaTraderStatus,
} from '../services/signalService';
import { NinjaTraderStatus } from '../types';

interface NinjaTraderFuturesPanelProps {
  defaultStopDistance: number;
}

const NinjaTraderFuturesPanel: React.FC<NinjaTraderFuturesPanelProps> = ({
  defaultStopDistance,
}) => {
  const [ntStatus, setNtStatus] = useState<NinjaTraderStatus | null>(null);
  const [statusChecked, setStatusChecked] = useState<boolean>(false);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const [symbol, setSymbol] = useState<'MGC' | 'GC'>('MGC');
  const [contracts, setContracts] = useState<number>(1);
  const [stopDistance, setStopDistance] = useState<number>(() =>
    Math.max(1, Number(defaultStopDistance.toFixed(2)) || 10)
  );
  const [maxContracts, setMaxContracts] = useState<number>(5);
  const [dailyRemaining, setDailyRemaining] = useState<number>(1000);
  const [totalRemaining, setTotalRemaining] = useState<number>(2000);
  const [reserveUsd, setReserveUsd] = useState<number>(150);
  const [roundTripFee, setRoundTripFee] = useState<number>(symbol === 'MGC' ? 1.74 : 4.6);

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
    setRoundTripFee(next === 'MGC' ? 1.74 : 4.6);
  };

  const assessment = useMemo(() => {
    const now = Date.now();
    // Advisory sizing evaluation only: account/rules are flagged verified solely inside this
    // manual simulation; live broker execution remains disabled.
    return assessRisk({
      now,
      account: {
        accountId: 'manual-preview',
        verified: true,
        asOf: now,
        tradingAllowed: true,
        openOrders: 0,
        openPositions: 0,
        dailyRemaining,
        totalRemaining,
      },
      rules: {
        accountId: 'manual-preview',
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
  }, [symbol, contracts, stopDistance, roundTripFee, maxContracts, dailyRemaining, totalRemaining, reserveUsd]);

  const multiplier = symbol === 'GC' ? 100 : 10;

  return (
    <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <Plug className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-base font-semibold text-slate-100">
              NinjaTrader MCP &amp; COMEX Futures Risk Gate ({symbol})
            </h2>
          </div>
          <p className="text-xs text-slate-400">
            Sizes <strong className="text-slate-200">MGC</strong> ($10/pt) and{' '}
            <strong className="text-slate-200">GC</strong> ($100/pt) futures contracts using the fail-closed risk guardian.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-xs text-slate-300">
            {!statusChecked
              ? 'Checking NinjaTrader MCP...'
              : ntStatus
                ? `${ntStatus.provider} (${ntStatus.environment.toUpperCase()}) · ${ntStatus.connected ? 'Connected' : ntStatus.status}`
                : 'Standalone Mode · Read-Only Advisory'}
          </span>
          {ntStatus?.connected ? (
            <button
              type="button"
              onClick={handleDisconnect}
              className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3 py-1.5 text-xs font-medium text-red-300 hover:bg-red-500/20 whitespace-nowrap shrink-0"
            >
              <LogOut className="h-3.5 w-3.5" />
              Disconnect
            </button>
          ) : (
            ntStatus && (
              <button
                type="button"
                onClick={handleConnect}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gold-500 px-3 py-1.5 text-xs font-semibold text-[#0b0e12] hover:bg-gold-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plug className="h-3.5 w-3.5" />
                {connecting ? 'Connecting...' : 'Connect NinjaTrader'}
              </button>
            )
          )}
        </div>
      </div>

      {connectError && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-2.5 text-xs text-amber-200">
          {connectError}
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Futures Inputs */}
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
            <span className="text-[11px] text-slate-400">Contracts</span>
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
            <span className="text-[11px] text-slate-400">Max Contracts Rule</span>
            <input
              type="number"
              min={1}
              step={1}
              value={maxContracts}
              onChange={(e) => setMaxContracts(Math.max(1, Math.floor(Number(e.target.value) || 1)))}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Daily Loss Left ($)</span>
            <input
              type="number"
              min={0}
              step={50}
              value={dailyRemaining}
              onChange={(e) => setDailyRemaining(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Total Loss Left ($)</span>
            <input
              type="number"
              min={0}
              step={50}
              value={totalRemaining}
              onChange={(e) => setTotalRemaining(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">Safety Reserve ($)</span>
            <input
              type="number"
              min={0}
              step={25}
              value={reserveUsd}
              onChange={(e) => setReserveUsd(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>

          <label className="space-y-1">
            <span className="text-[11px] text-slate-400">RT Fee / Contract ($)</span>
            <input
              type="number"
              min={0}
              step={0.1}
              value={roundTripFee}
              onChange={(e) => setRoundTripFee(Math.max(0, Number(e.target.value) || 0))}
              className="w-full rounded-lg border border-white/[0.1] bg-[#0b0e12] px-3 py-2 font-mono text-xs text-slate-100 tabular-nums focus:border-gold-500/50 focus:outline-none"
            />
          </label>
        </div>

        {/* Fail-Closed Verdict Card */}
        <div
          className={`flex flex-col justify-between rounded-xl border p-4 lg:col-span-4 ${
            assessment.allowed
              ? 'border-emerald-500/35 bg-emerald-500/10'
              : 'border-red-500/35 bg-red-500/10'
          }`}
        >
          <div className="space-y-2">
            <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide">
              {assessment.allowed ? (
                <>
                  <ShieldCheck className="h-4 w-4 text-emerald-300" />
                  <span className="text-emerald-300">ADVISORY GATE: ALLOWED</span>
                </>
              ) : (
                <>
                  <ShieldAlert className="h-4 w-4 text-red-300" />
                  <span className="text-red-300">BLOCKED: {assessment.reason}</span>
                </>
              )}
            </div>
            <div className="font-mono text-xl font-bold text-slate-100 tabular-nums">
              ${(contracts * (stopDistance * multiplier + roundTripFee)).toFixed(2)} Est. Risk
            </div>
            <div className="font-mono text-[11px] text-slate-300 tabular-nums">
              {contracts} × {symbol} (${multiplier}/pt) · Safe Buffer Budget:{' '}
              ${Math.max(0, Math.min(dailyRemaining, totalRemaining) - reserveUsd).toFixed(2)}
            </div>
          </div>

          <div className="mt-3 border-t border-white/[0.08] pt-2.5 text-[11px] text-slate-400">
            Endpoint: <code className="text-slate-300">{ntStatus?.endpoint || 'https://mcp-demo.tradovateapi.com/mcp'}</code> · Order routing disabled.
          </div>
        </div>
      </div>
    </section>
  );
};

export default NinjaTraderFuturesPanel;
