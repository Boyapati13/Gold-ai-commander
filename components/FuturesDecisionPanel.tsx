import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Calculator,
  CalendarClock,
  LineChart,
  LogOut,
  Plug,
  RefreshCw,
} from 'lucide-react';
import {
  disconnectNinjaTrader,
  fetchGoldEventReactions,
  fetchGoldFuturesScanner,
  fetchNinjaTraderAuthUrl,
  fetchNinjaTraderGoldFeed,
  fetchNinjaTraderStatus,
} from '../services/signalService';
import {
  AssetSymbol,
  GoldEventReactionResponse,
  GoldFuturesScannerResponse,
  GoldFuturesSignal,
  LiveSignal,
  NinjaTraderGoldFeed,
  NinjaTraderStatus,
  SignalVerdict,
} from '../types';

interface FuturesDecisionPanelProps {
  selectedInterval: string;
  onSelectInterval: (intervalKey: string) => void;
  onSendFuturesToCalculator: (signal: LiveSignal) => void;
  onOpenChart: (asset: AssetSymbol) => void;
  onSummaryChange?: (summary: {
    price: number;
    verdict: SignalVerdict;
    score: number;
    basisUsd: number | null;
    ntConnected: boolean;
  } | null) => void;
}

function fmtPrice(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtPct(v: number | null | undefined) {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '—';
  return `${v > 0 ? '+' : ''}${v.toFixed(2)}%`;
}

function verdictTone(verdict: SignalVerdict): { text: string; bg: string; border: string } {
  if (verdict === 'STRONG BUY') return { text: 'text-emerald-300', bg: 'bg-emerald-500/15', border: 'border-emerald-500/40' };
  if (verdict === 'BUY') return { text: 'text-emerald-400', bg: 'bg-emerald-500/10', border: 'border-emerald-500/25' };
  if (verdict === 'STRONG SELL') return { text: 'text-red-300', bg: 'bg-red-500/15', border: 'border-red-500/40' };
  if (verdict === 'SELL') return { text: 'text-red-400', bg: 'bg-red-500/10', border: 'border-red-500/25' };
  return { text: 'text-slate-300', bg: 'bg-white/[0.04]', border: 'border-white/[0.1]' };
}

function readNum(obj: Record<string, unknown> | null | undefined, keys: string[]): number | null {
  if (!obj) return null;
  for (const k of keys) {
    const val = Number(obj[k]);
    if (Number.isFinite(val) && val > 0) return val;
  }
  return null;
}

const FuturesDecisionPanel: React.FC<FuturesDecisionPanelProps> = ({
  selectedInterval,
  onSelectInterval,
  onSendFuturesToCalculator,
  onOpenChart,
  onSummaryChange,
}) => {
  const [futuresScan, setFuturesScan] = useState<GoldFuturesScannerResponse | null>(null);
  const [eventStudy, setEventStudy] = useState<GoldEventReactionResponse | null>(null);
  const [loadingFutures, setLoadingFutures] = useState<boolean>(true);
  const [loadingEvents, setLoadingEvents] = useState<boolean>(true);
  const [futuresError, setFuturesError] = useState<string | null>(null);

  // Event-reaction & session research filters
  const [lookbackDays, setLookbackDays] = useState<5 | 15 | 30>(30);
  const [categoryFilter, setCategoryFilter] = useState<string>('ALL');
  const [sessionFilter, setSessionFilter] = useState<string>('ALL');
  const [includeOverlapping, setIncludeOverlapping] = useState<boolean>(false);

  const [ntEnv, setNtEnv] = useState<'demo' | 'live'>('demo');
  const [ntStatus, setNtStatus] = useState<NinjaTraderStatus | null>(null);
  const [ntFeed, setNtFeed] = useState<NinjaTraderGoldFeed | null>(null);
  const [connecting, setConnecting] = useState<boolean>(false);
  const [ntError, setNtError] = useState<string | null>(null);

  const popupRef = useRef<Window | null>(null);
  const pollTimerRef = useRef<number | null>(null);

  const stopPolling = () => {
    if (pollTimerRef.current !== null) {
      window.clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
  };

  const loadBrokerAndFeed = useCallback(
    async (envOverride?: 'demo' | 'live', iv = selectedInterval) => {
      const status = await fetchNinjaTraderStatus(envOverride ?? ntEnv);
      setNtStatus(status);
      if (status?.connected) {
        const feed = await fetchNinjaTraderGoldFeed(iv);
        setNtFeed(feed);
        if (feed?.error) setNtError(feed.error);
      } else {
        setNtFeed(null);
      }
      return status;
    },
    [ntEnv, selectedInterval]
  );

  const refreshFutures = useCallback(async () => {
    setLoadingFutures(true);
    setLoadingEvents(true);
    setFuturesError(null);
    try {
      const [scan, eventsResp] = await Promise.all([
        fetchGoldFuturesScanner(),
        fetchGoldEventReactions(lookbackDays).catch(() => null),
        loadBrokerAndFeed(),
      ]);
      setFuturesScan(scan);
      setEventStudy(eventsResp);
    } catch (err: any) {
      setFuturesError(err?.message || 'Unable to load COMEX Gold Futures data.');
    } finally {
      setLoadingFutures(false);
      setLoadingEvents(false);
    }
  }, [loadBrokerAndFeed, lookbackDays]);

  const handleLookbackChange = async (days: 5 | 15 | 30) => {
    setLookbackDays(days);
    setLoadingEvents(true);
    try {
      const resp = await fetchGoldEventReactions(days);
      setEventStudy(resp);
    } catch {
      // keep prior state on transient error
    } finally {
      setLoadingEvents(false);
    }
  };

  const filteredEventRows = useMemo(() => {
    if (!eventStudy?.events) return [];
    return eventStudy.events.filter((ev) => {
      if (!includeOverlapping && ev.overlapping) return false;
      if (categoryFilter === 'INFLATION' && !/CPI|PPI/i.test(ev.category)) return false;
      if (categoryFilter === 'JOBS' && !/NFP|JOLTS|Employment/i.test(ev.category)) return false;
      if (categoryFilter === 'GROWTH' && !/PCE|GDP/i.test(ev.category)) return false;
      if (categoryFilter === 'FED' && !/FOMC|Beige/i.test(ev.category)) return false;
      if (sessionFilter !== 'ALL' && ev.sessionBucket !== sessionFilter) return false;
      return true;
    });
  }, [eventStudy, includeOverlapping, categoryFilter, sessionFilter]);

  const filteredHorizonSummary = useMemo(() => {
    const observedRows = filteredEventRows.filter(
      (ev) => ev.status === 'observed' && (includeOverlapping || !ev.overlapping)
    );
    return [5, 15, 30, 60].map((minutes) => {
      const vals = observedRows
        .map((ev) => ev.reactions.find((r) => r.minutes === minutes)?.returnPct)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
      const sorted = [...vals].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      const median =
        sorted.length === 0
          ? null
          : sorted.length % 2 === 1
            ? sorted[mid]
            : (sorted[mid - 1] + sorted[mid]) / 2;
      const mean = vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
      return {
        minutes,
        sampleCount: vals.length,
        positiveCount: vals.filter((v) => v > 0).length,
        negativeCount: vals.filter((v) => v < 0).length,
        meanReturnPct: mean !== null ? Number(mean.toFixed(3)) : null,
        medianReturnPct: median !== null ? Number(median.toFixed(3)) : null,
      };
    });
  }, [filteredEventRows, includeOverlapping]);

  useEffect(() => {
    refreshFutures();
  }, [refreshFutures]);

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (!popupRef.current || event.source !== popupRef.current) return;
      if (event.data?.type === 'NINJATRADER_OAUTH_SUCCESS') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setNtError(null);
        loadBrokerAndFeed(ntEnv, selectedInterval);
      } else if (event.data?.type === 'NINJATRADER_OAUTH_ERROR') {
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        setNtError(event.data?.error || 'NinjaTrader authentication failed');
      }
    };
    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      stopPolling();
    };
  }, [loadBrokerAndFeed, ntEnv, selectedInterval]);

  const activeCell =
    futuresScan?.timeframes.find((t) => t.intervalKey === selectedInterval) ||
    futuresScan?.timeframes[1] ||
    null;
  const activeFutures: GoldFuturesSignal | null = activeCell?.signal ?? null;

  useEffect(() => {
    if (!onSummaryChange) return;
    if (!activeFutures) {
      onSummaryChange(null);
      return;
    }
    onSummaryChange({
      price: activeFutures.price,
      verdict: activeFutures.verdict,
      score: activeFutures.score,
      basisUsd: activeFutures.basisUsd,
      ntConnected: Boolean(ntStatus?.connected),
    });
  }, [activeFutures, ntStatus?.connected, onSummaryChange]);

  const handleConnectNinjaTrader = async () => {
    setNtError(null);
    setConnecting(true);
    try {
      const auth = await fetchNinjaTraderAuthUrl(ntEnv);
      if (auth.error || !auth.url) {
        setConnecting(false);
        setNtError(auth.error || 'Unable to generate NinjaTrader OAuth URL.');
        return;
      }
      const popup = window.open(auth.url, 'ninjatrader_oauth', 'width=580,height=720');
      if (!popup) {
        setConnecting(false);
        setNtError('Popup blocked. Allow popups for this site to sign in to NinjaTrader.');
        return;
      }
      popupRef.current = popup;
      stopPolling();
      pollTimerRef.current = window.setInterval(async () => {
        if (!popup.closed) return;
        stopPolling();
        popupRef.current = null;
        setConnecting(false);
        await loadBrokerAndFeed(ntEnv, selectedInterval);
      }, 500);
    } catch (err: any) {
      setConnecting(false);
      setNtError(err?.message || 'Unable to start NinjaTrader sign-in.');
    }
  };

  const handleDisconnect = async () => {
    await disconnectNinjaTrader();
    setNtFeed(null);
    setNtError(null);
    await loadBrokerAndFeed(ntEnv, selectedInterval);
  };

  const handleSendToRisk = () => {
    if (!activeFutures) return;
    const target = ntFeed?.analysis && ntStatus?.connected ? ntFeed.analysis : activeFutures;
    const mapped: LiveSignal = {
      asset: 'XAUUSD',
      symbolLabel: activeFutures.symbolLabel,
      dataSource: activeFutures.dataSource,
      interval: activeFutures.interval,
      intervalKey: activeFutures.intervalKey,
      updatedAt: activeFutures.updatedAt,
      candleCloseAt: activeFutures.candleCloseAt,
      candleClose: activeFutures.candleClose,
      quoteObservedAt: activeFutures.quoteObservedAt,
      quotePrice: target.levels.entry,
      price: target.levels.entry,
      changePct24h: activeFutures.changePct24h,
      high24h: activeFutures.high24h,
      low24h: activeFutures.low24h,
      volume24h: activeFutures.volume24h,
      verdict: target.verdict,
      direction: target.direction,
      score: target.score,
      confidence: target.confidence,
      regime: target.regime,
      matchedStrategy: target.matchedStrategy,
      levels: target.levels,
      indicators: target.indicators,
      macro: null,
      factors: target.factors,
    };
    onSendFuturesToCalculator(mapped);
  };

  const tone = activeFutures ? verdictTone(activeFutures.verdict) : verdictTone('NEUTRAL');
  const callbackPreview =
    ntStatus?.callbackUrl ||
    (typeof window !== 'undefined' ? `${window.location.origin}/auth/ninjatrader/callback` : '');

  const gcSnap = ntFeed?.snapshots?.gc ?? null;
  const mgcSnap = ntFeed?.snapshots?.mgc ?? null;
  const gcLast = readNum(gcSnap, ['last', 'lastPrice', 'price', 'close']);
  const gcBid = readNum(gcSnap, ['bid', 'bidPrice']);
  const gcAsk = readNum(gcSnap, ['ask', 'askPrice', 'offer']);
  const mgcLast = readNum(mgcSnap, ['last', 'lastPrice', 'price', 'close']);

  return (
    <div className="space-y-6">
      {/* NinjaTrader MCP Connection Bar */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <Plug className="h-4 w-4 text-gold-400" />
              <h2 className="font-display text-base font-semibold text-slate-100">
                NinjaTrader MCP Live Futures Stream
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400">
              <span>Read-only allowlist (search_contracts · market_snapshot · market_history · dom_snapshot)</span>
              <span aria-hidden="true">·</span>
              <span>
                {ntStatus?.connected
                  ? `Connected (${ntStatus.environment.toUpperCase()})`
                  : ntStatus?.oauthConfigured
                    ? 'Ready for OAuth Sign-In'
                    : 'Awaiting NINJATRADER_CLIENT_ID Secret'}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-1">
              {(['demo', 'live'] as const).map((envOpt) => (
                <button
                  key={envOpt}
                  type="button"
                  disabled={Boolean(ntStatus?.connected)}
                  onClick={() => {
                    setNtEnv(envOpt);
                    loadBrokerAndFeed(envOpt, selectedInterval);
                  }}
                  className={`rounded px-2.5 py-1 font-mono text-xs font-medium uppercase transition-colors whitespace-nowrap shrink-0 disabled:opacity-60 ${
                    ntEnv === envOpt
                      ? 'bg-gold-500/20 text-gold-300'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {envOpt}
                </button>
              ))}
            </div>

            {ntStatus?.connected ? (
              <button
                type="button"
                onClick={handleDisconnect}
                className="inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-500/10 px-3.5 py-2 text-xs font-medium text-red-300 transition-colors hover:bg-red-500/20 whitespace-nowrap shrink-0"
              >
                <LogOut className="h-3.5 w-3.5" />
                Disconnect NinjaTrader
              </button>
            ) : (
              <button
                type="button"
                onClick={handleConnectNinjaTrader}
                disabled={connecting}
                className="inline-flex items-center gap-1.5 rounded-lg bg-gold-500 px-4 py-2 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                <Plug className="h-3.5 w-3.5" />
                {connecting ? 'Waiting for NinjaTrader Login...' : `Connect NinjaTrader (${ntEnv.toUpperCase()})`}
              </button>
            )}

            <button
              type="button"
              onClick={refreshFutures}
              disabled={loadingFutures}
              className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161c25] px-3 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2632] disabled:opacity-50 whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingFutures ? 'animate-spin' : ''}`} />
              Refresh Futures
            </button>
          </div>
        </div>

        {ntError && (
          <div className="rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-xs text-amber-200">
            {ntError}
          </div>
        )}

        {!ntStatus?.connected && (
          <div className="border-t border-white/[0.08] pt-3 text-xs text-slate-400 leading-relaxed">
            To stream live Bid/Ask ticks, Depth of Market (DOM), and broker candles from your NinjaTrader / Tradovate account, register your OAuth callback{' '}
            <code className="font-mono text-slate-200">{callbackPreview}</code> inside NinjaTrader Web Settings → API Access, set{' '}
            <code className="font-mono text-slate-200">NINJATRADER_CLIENT_ID</code> &amp;{' '}
            <code className="font-mono text-slate-200">NINJATRADER_CLIENT_SECRET</code> in Settings → Secrets, and click Connect above. Meanwhile, full live COMEX Gold Futures (<strong className="text-slate-200">GC=F</strong>) OHLCV analysis runs below.
          </div>
        )}

        {/* Authenticated NinjaTrader Live Broker Telemetry */}
        {ntStatus?.connected && ntFeed && !ntFeed.error && (
          <div className="grid grid-cols-1 gap-4 border-t border-white/[0.08] pt-4 lg:grid-cols-12">
            <div className="space-y-3 lg:col-span-5">
              <div className="text-xs font-medium text-slate-400">
                NinjaTrader Front-Month Snapshots ({ntFeed.contracts?.gc} · {ntFeed.contracts?.mgc})
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-[11px] text-slate-400">{ntFeed.contracts?.gc || 'GC'} Last / Bid-Ask</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-gold-300 tabular-nums">
                    ${fmtPrice(gcLast)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Bid ${fmtPrice(gcBid)} · Ask ${fmtPrice(gcAsk)}
                  </div>
                </div>
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3">
                  <div className="text-[11px] text-slate-400">{ntFeed.contracts?.mgc || 'MGC'} Micro Last</div>
                  <div className="mt-1 font-mono text-lg font-semibold text-slate-100 tabular-nums">
                    ${fmtPrice(mgcLast)}
                  </div>
                  <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                    Bars synced: {ntFeed.historyBars ?? 0}
                  </div>
                </div>
              </div>
            </div>

            <div className="space-y-2 lg:col-span-7">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-slate-400">DOM Order Book Depth ({ntFeed.contracts?.gc})</span>
                {ntFeed.dom && (
                  <span className="font-mono text-slate-300 tabular-nums">
                    Bid Pressure {ntFeed.dom.bidRatioPct}% · {ntFeed.dom.imbalanceLabel}
                  </span>
                )}
              </div>
              {ntFeed.dom && (ntFeed.dom.bids.length > 0 || ntFeed.dom.asks.length > 0) ? (
                <div className="grid grid-cols-2 gap-3 rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3 font-mono text-xs tabular-nums">
                  <div className="space-y-1">
                    <div className="text-[11px] text-emerald-400">Top Bids ({ntFeed.dom.totalBidSize})</div>
                    {ntFeed.dom.bids.map((b, i) => (
                      <div key={`b-${i}`} className="flex justify-between text-slate-300">
                        <span>${fmtPrice(b.price)}</span>
                        <span className="text-emerald-400">{b.size}</span>
                      </div>
                    ))}
                  </div>
                  <div className="space-y-1">
                    <div className="text-[11px] text-red-400">Top Asks ({ntFeed.dom.totalAskSize})</div>
                    {ntFeed.dom.asks.map((a, i) => (
                      <div key={`a-${i}`} className="flex justify-between text-slate-300">
                        <span>${fmtPrice(a.price)}</span>
                        <span className="text-red-400">{a.size}</span>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] px-4 py-3 text-xs text-slate-500">
                  DOM snapshot empty (market may be in closed/settlement window or account lacks Level 2 entitlement).
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {futuresError && (
        <div className="rounded-xl border border-red-500/30 bg-red-500/[0.08] px-5 py-3 text-sm text-red-200">
          {futuresError}
        </div>
      )}

      {/* COMEX GC=F Multi-Timeframe Scanner Strip */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-gold-400" />
            <h2 className="font-display text-sm font-semibold text-slate-100">
              COMEX Gold Futures Multi-Timeframe Matrix (GC=F)
            </h2>
          </div>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            {futuresScan?.updatedAt
              ? `COMEX Synced ${new Date(futuresScan.updatedAt).toISOString().slice(11, 19)} UTC`
              : 'Loading COMEX futures candles...'}
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3 p-4 sm:grid-cols-5">
          {loadingFutures && !futuresScan
            ? [0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="h-16 rounded-lg bg-white/[0.04] animate-pulse" />
              ))
            : futuresScan?.timeframes.map((cell) => {
                const cellTone = verdictTone(cell.verdict);
                const selected = selectedInterval === cell.intervalKey;
                return (
                  <button
                    key={cell.intervalKey}
                    type="button"
                    onClick={() => onSelectInterval(cell.intervalKey)}
                    className={`flex flex-col items-start gap-1 rounded-lg border px-3.5 py-2.5 text-left transition-colors ${cellTone.bg} ${
                      selected ? 'ring-2 ring-gold-400/70 border-transparent' : cellTone.border
                    } hover:brightness-110`}
                  >
                    <div className="flex w-full items-center justify-between">
                      <span className="font-mono text-xs font-semibold text-slate-200">{cell.interval}</span>
                      <span className={`text-[11px] font-bold tracking-wide ${cellTone.text}`}>{cell.verdict}</span>
                    </div>
                    <div className="font-mono text-[11px] text-slate-300 tabular-nums">
                      {cell.score > 0 ? '+' : ''}{cell.score} · RSI {cell.rsi} · ADX {cell.adx}
                    </div>
                  </button>
                );
              })}
        </div>
      </section>

      {/* Active COMEX Futures Decision + Levels Split */}
      {activeFutures && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-5 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
              <div>
                <div className="text-xs text-slate-400">
                  {activeFutures.symbolLabel} · {activeFutures.interval} · {activeFutures.regime} Regime · {activeFutures.barsAnalyzed} Completed Bars
                </div>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="font-mono text-3xl font-semibold text-gold-300 tabular-nums">
                    ${fmtPrice(activeFutures.price)}
                  </span>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      activeFutures.changePct24h >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {activeFutures.changePct24h >= 0 ? '+' : ''}
                    {activeFutures.changePct24h.toFixed(2)}%
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  {activeFutures.dataSource} · Last COMEX tick {new Date(activeFutures.quoteObservedAt).toLocaleString('en-GB', { timeZone: 'Europe/Malta' })} Malta
                </div>
              </div>

              <div className={`rounded-xl border px-4 py-3 text-right ${tone.bg} ${tone.border}`}>
                <div className={`font-display text-lg font-bold ${tone.text}`}>{activeFutures.verdict}</div>
                <div className="font-mono text-xs text-slate-300 tabular-nums">
                  Score {activeFutures.score > 0 ? '+' : ''}{activeFutures.score} / 100
                </div>
              </div>
            </div>

            {activeFutures.isWeekendClosed && (
              <div className="flex items-start gap-2.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.08] px-4 py-3 text-xs text-amber-200">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" />
                <span>
                  COMEX Gold Futures are currently in the weekend settlement window. Readings reflect the latest closed session bars ({activeFutures.barsAnalyzed} bars analyzed) without synthetic weekend ticks.
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
                <div className="text-[11px] text-slate-500">Futures vs Spot Proxy Basis</div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-100 tabular-nums">
                  {activeFutures.basisUsd !== null
                    ? `${activeFutures.basisUsd >= 0 ? '+' : ''}$${activeFutures.basisUsd.toFixed(2)}`
                    : '—'}
                </div>
                <div className="font-mono text-[11px] text-slate-400 tabular-nums">
                  PAXG Spot: ${fmtPrice(activeFutures.spotProxyPrice)} ({activeFutures.basisPct !== null ? `${activeFutures.basisPct >= 0 ? '+' : ''}${activeFutures.basisPct.toFixed(2)}%` : '—'})
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
                <div className="text-[11px] text-slate-500">Micro Gold (MGC · $10/pt)</div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-100 tabular-nums">
                  ${activeFutures.contractRisk.mgcStopRiskUsd.toFixed(0)} Risk / 1 ct
                </div>
                <div className="font-mono text-[11px] text-emerald-400 tabular-nums">
                  TP2 Potential: +${activeFutures.contractRisk.mgcTp2Usd.toFixed(0)}
                </div>
              </div>

              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5">
                <div className="text-[11px] text-slate-500">Full COMEX (GC · $100/pt)</div>
                <div className="mt-1 font-mono text-base font-semibold text-slate-100 tabular-nums">
                  ${activeFutures.contractRisk.gcStopRiskUsd.toFixed(0)} Risk / 1 ct
                </div>
                <div className="font-mono text-[11px] text-emerald-400 tabular-nums">
                  TP2 Potential: +${activeFutures.contractRisk.gcTp2Usd.toFixed(0)}
                </div>
              </div>
            </div>

            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-xs text-slate-500">Active Futures Strategy Playbook</div>
              <div className="mt-1 text-sm font-semibold text-slate-100">{activeFutures.matchedStrategy}</div>
              <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                VWAP ${fmtPrice(activeFutures.indicators.vwap)} · EMA20 ${fmtPrice(activeFutures.indicators.ema20)} · EMA50 ${fmtPrice(activeFutures.indicators.ema50)} · Volume Ratio {activeFutures.indicators.volumeRatio ?? 1}x
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handleSendToRisk}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap shrink-0"
              >
                <Calculator className="h-3.5 w-3.5" />
                Size Setup in Futures Gate
              </button>
              <button
                type="button"
                onClick={() => onOpenChart('XAUUSD')}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] px-4 py-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] whitespace-nowrap shrink-0"
              >
                <LineChart className="h-3.5 w-3.5" />
                Open Chart
              </button>
            </div>
          </section>

          <section className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-5">
            <div className="space-y-4">
              <div>
                <h3 className="font-display text-base font-semibold text-slate-100">
                  COMEX Futures Key Levels ({activeFutures.direction})
                </h3>
                <p className="text-xs text-slate-400">
                  ATR(14) = <span className="font-mono tabular-nums">${fmtPrice(activeFutures.levels.atr)}</span> · Stop Dist{' '}
                  <span className="font-mono tabular-nums">${fmtPrice(activeFutures.levels.stopDistance)}</span>
                </p>
              </div>

              <dl className="divide-y divide-white/[0.06]">
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Futures Entry Zone</dt>
                  <dd className="font-mono text-base font-semibold text-slate-100 tabular-nums">
                    ${fmtPrice(activeFutures.levels.entry)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Stop Loss</dt>
                  <dd className="font-mono text-base font-semibold text-red-400 tabular-nums">
                    ${fmtPrice(activeFutures.levels.stopLoss)} ({activeFutures.levels.stopPct.toFixed(2)}%)
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Take Profit 1 (1.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${fmtPrice(activeFutures.levels.tp1)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Take Profit 2 (2.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${fmtPrice(activeFutures.levels.tp2)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-2.5">
                  <dt className="text-sm text-slate-400">Take Profit 3 (3.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-300 tabular-nums">
                    ${fmtPrice(activeFutures.levels.tp3)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-4 overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12]">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-white/[0.08] text-slate-400">
                    <th className="px-3 py-2 font-medium">Factor</th>
                    <th className="px-3 py-2 font-medium">Bias</th>
                    <th className="px-3 py-2 text-right font-medium">Score</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.05]">
                  {activeFutures.factors.map((f) => (
                    <tr key={f.name}>
                      <td className="px-3 py-2 text-slate-200">{f.name}</td>
                      <td
                        className={`px-3 py-2 font-medium ${
                          f.bias === 'Bullish'
                            ? 'text-emerald-400'
                            : f.bias === 'Bearish'
                              ? 'text-red-400'
                              : 'text-slate-400'
                        }`}
                      >
                        {f.bias}
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums">
                        {f.score > 0 ? '+' : ''}{f.score}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* COMEX Gold Event-Reaction Study (Point-in-time completed GC=F bars vs BLS/BEA/Fed) */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <CalendarClock className="h-4 w-4 text-gold-400" />
              <h2 className="font-display text-sm font-semibold text-slate-100">
                COMEX Gold Event-Reaction &amp; Session Research (GC=F)
              </h2>
            </div>
            <p className="text-xs text-slate-400">
              BLS · BEA · Federal Reserve · Completed COMEX bars · Exchange timezone America/Chicago
            </p>
          </div>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            {eventStudy
              ? `${filteredEventRows.length}/${eventStudy.events.length} Shown · ${eventStudy.summary.overlappingCount} Overlapping`
              : loadingEvents
                ? 'Computing point-in-time reactions...'
                : 'Unavailable'}
          </div>
        </div>

        {/* Interactive Session, Category, Lookback, and Overlap Research Filters */}
        <div className="flex flex-wrap items-center gap-2.5 border-b border-white/[0.08] bg-[#0d1117] px-5 py-3">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#0b0e12] p-0.5">
            {([5, 15, 30] as const).map((days) => (
              <button
                key={days}
                type="button"
                onClick={() => void handleLookbackChange(days)}
                className={`rounded px-2.5 py-1 font-mono text-xs font-medium transition-colors whitespace-nowrap ${
                  lookbackDays === days
                    ? 'bg-gold-500/20 text-gold-300'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {days}d
              </button>
            ))}
          </div>

          <select
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value)}
            aria-label="Filter by economic release type"
            className="rounded-lg border border-white/[0.08] bg-[#0b0e12] px-2.5 py-1.5 text-xs text-slate-200 focus:border-gold-500/40 focus:outline-none"
          >
            <option value="ALL">All Releases</option>
            <option value="INFLATION">CPI / PPI Inflation</option>
            <option value="JOBS">NFP / JOLTS Jobs</option>
            <option value="GROWTH">PCE / US GDP</option>
            <option value="FED">FOMC / Beige Book</option>
          </select>

          <select
            value={sessionFilter}
            onChange={(e) => setSessionFilter(e.target.value)}
            aria-label="Filter by COMEX trading session"
            className="rounded-lg border border-white/[0.08] bg-[#0b0e12] px-2.5 py-1.5 text-xs text-slate-200 focus:border-gold-500/40 focus:outline-none"
          >
            <option value="ALL">All Exchange Sessions</option>
            <option value="NY COMEX Core">NY COMEX Core (07:20–12:30 CT)</option>
            <option value="NY Afternoon / FOMC">NY Afternoon / FOMC (12:30–16:00 CT)</option>
            <option value="London / Europe">London / Europe (01:00–07:20 CT)</option>
            <option value="Asia / Globex">Asia / Globex (17:00–01:00 CT)</option>
          </select>

          <button
            type="button"
            onClick={() => setIncludeOverlapping((v) => !v)}
            className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
              includeOverlapping
                ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                : 'border-white/[0.08] bg-[#0b0e12] text-slate-300 hover:text-slate-100'
            }`}
          >
            {includeOverlapping ? 'Showing Overlapping (±60m)' : 'Clean Non-Overlapping Only'}
          </button>
        </div>

        {loadingEvents && !eventStudy ? (
          <div className="space-y-2 p-5">
            <div className="h-10 rounded-lg bg-white/[0.04] animate-pulse" />
            <div className="h-24 rounded-lg bg-white/[0.04] animate-pulse" />
          </div>
        ) : eventStudy ? (
          <div className="divide-y divide-white/[0.08]">
            <div className="grid grid-cols-2 divide-x divide-white/[0.06] sm:grid-cols-4">
              {filteredHorizonSummary.map((h) => (
                <div key={h.minutes} className="p-4">
                  <div className="text-xs text-slate-400">+{h.minutes}m Horizon (Filtered Sample)</div>
                  <div
                    className={`mt-1 font-mono text-base font-semibold tabular-nums ${
                      h.medianReturnPct === null
                        ? 'text-slate-400'
                        : h.medianReturnPct > 0
                          ? 'text-emerald-400'
                          : h.medianReturnPct < 0
                            ? 'text-red-400'
                            : 'text-slate-200'
                    }`}
                  >
                    Median {fmtPct(h.medianReturnPct)}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate-400 tabular-nums">
                    Mean {fmtPct(h.meanReturnPct)} · n={h.sampleCount} ({h.positiveCount}↑ / {h.negativeCount}↓)
                  </div>
                </div>
              ))}
            </div>

            {filteredEventRows.length === 0 ? (
              <div className="px-5 py-6 text-xs text-slate-400">
                No observed releases match the selected lookback, release category, and session filters. Try widening the lookback window or including overlapping events.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] text-slate-400">
                      <th className="px-4 py-2.5 font-medium">Release</th>
                      <th className="px-4 py-2.5 font-medium">Session (CT)</th>
                      <th className="px-4 py-2.5 text-right font-medium">Pre Price</th>
                      <th className="px-4 py-2.5 text-right font-medium">+5m</th>
                      <th className="px-4 py-2.5 text-right font-medium">+15m</th>
                      <th className="px-4 py-2.5 text-right font-medium">+30m</th>
                      <th className="px-4 py-2.5 text-right font-medium">+60m</th>
                      <th className="px-4 py-2.5 text-right font-medium">60m Excursion</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.05]">
                    {filteredEventRows.map((ev) => {
                      const r5 = ev.reactions.find((r) => r.minutes === 5)?.returnPct ?? null;
                      const r15 = ev.reactions.find((r) => r.minutes === 15)?.returnPct ?? null;
                      const r30 = ev.reactions.find((r) => r.minutes === 30)?.returnPct ?? null;
                      const r60 = ev.reactions.find((r) => r.minutes === 60)?.returnPct ?? null;
                      const retColor = (val: number | null) =>
                        val === null
                          ? 'text-slate-500'
                          : val > 0
                            ? 'text-emerald-400'
                            : val < 0
                              ? 'text-red-400'
                              : 'text-slate-300';
                      return (
                        <tr key={ev.id} className="hover:bg-white/[0.02]">
                          <td className="px-4 py-2.5">
                            <div className="font-medium text-slate-100">{ev.category}</div>
                            <div className="text-[11px] text-slate-400">
                              {ev.source}
                              {ev.resolution ? ` · ${ev.resolution} bars` : ''}
                              {ev.overlapping ? ' · Overlapping (±60m)' : ''}
                              {ev.status === 'closed_or_outside_window' ? ' · Closed / outside bar window' : ''}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-slate-300 whitespace-nowrap tabular-nums">
                            <div>{ev.exchangeSession}</div>
                            <div className="text-slate-500">{ev.sessionBucket}</div>
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono text-slate-200 tabular-nums">
                            {ev.baselinePrice !== null ? `$${fmtPrice(ev.baselinePrice)}` : '—'}
                          </td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r5)}`}>{fmtPct(r5)}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r15)}`}>{fmtPct(r15)}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r30)}`}>{fmtPct(r30)}</td>
                          <td className={`px-4 py-2.5 text-right font-mono tabular-nums ${retColor(r60)}`}>{fmtPct(r60)}</td>
                          <td className="px-4 py-2.5 text-right font-mono text-[11px] text-slate-300 whitespace-nowrap tabular-nums">
                            {ev.excursionHighPct !== null && ev.excursionLowPct !== null
                              ? `${fmtPct(ev.excursionLowPct)} / ${fmtPct(ev.excursionHighPct)}`
                              : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="px-5 py-3 text-[11px] text-slate-400">
              Observed point-in-time returns from completed COMEX GC=F bars ({eventStudy.candles5mCount} 5m / {eventStudy.candles15mCount} 15m bars). Missing or closed-session baselines remain &ldquo;—&rdquo;; historical event reactions are empirical observations, not win probabilities.
            </div>
          </div>
        ) : (
          <div className="px-5 py-6 text-xs text-slate-400">
            Event-reaction study temporarily unavailable. Click Refresh Futures above to retry.
          </div>
        )}
      </section>
    </div>
  );
};

export default FuturesDecisionPanel;
