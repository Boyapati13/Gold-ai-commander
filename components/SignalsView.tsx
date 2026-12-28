import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Calculator,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  LineChart,
  RefreshCw,
  ShieldAlert,
  SlidersHorizontal,
  Trash2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  fetchSignalScanner,
} from '../services/signalService';
import {
  buildSignalMessage,
  evaluateSignalFormula,
} from '../utils/signalFormula';
import {
  AlertSoundSettings,
  loadAlertSoundSettings,
  playCustomAlertSound,
  saveAlertSoundSettings,
  unlockAudioContext,
} from '../utils/alertAudio';
import AlertSoundSettingsPanel from './AlertSoundSettingsPanel';
import LiveNewsAlertsPanel from './LiveNewsAlertsPanel';
import EconomicCalendarPanel from './EconomicCalendarPanel';
import { collectConfirmedAlerts } from '../utils/confirmedAlerts.js';
import TimesFmPanel from './TimesFmPanel';
import TimesFmBacktestSection from './TimesFmBacktestSection';
import FuturesDecisionPanel from './FuturesDecisionPanel';
import PreTradeDeskPanel from './PreTradeDeskPanel';
import { toSafeFirestoreId } from '../services/firebase';
import {
  AssetSymbol,
  JournalTrade,
  LiveSignal,
  NewsAlertsSummary,
  PersonalAccountSettings,
  ScannerResponse,
  SignalAlertEntry,
  SignalVerdict,
} from '../types';

type SignalsTab = 'DISPATCH' | 'PRE_TRADE' | 'FUTURES' | 'NEWS' | 'TIMESFM' | 'FACTORS';

interface SignalsViewProps {
  alertLog: SignalAlertEntry[];
  onRecordAlert: (entry: SignalAlertEntry) => void;
  onClearAlertLog: () => void;
  onSendSignalToCalculator: (signal: LiveSignal) => void;
  onOpenChart: (asset: AssetSymbol) => void;
  settings: PersonalAccountSettings;
  onUpdateSettings: (patch: Partial<PersonalAccountSettings>) => void;
  onAddTrade: (trade: JournalTrade) => void;
}

const POLL_OPTIONS: Array<{ label: string; ms: number }> = [
  { label: '10s', ms: 10000 },
  { label: '30s', ms: 30000 },
  { label: '60s', ms: 60000 },
  { label: 'Manual', ms: 0 },
];

function verdictTone(verdict: SignalVerdict): {
  text: string;
  bg: string;
  border: string;
} {
  if (verdict === 'STRONG BUY') {
    return {
      text: 'text-emerald-300',
      bg: 'bg-emerald-500/15',
      border: 'border-emerald-500/40',
    };
  }
  if (verdict === 'BUY') {
    return {
      text: 'text-emerald-400',
      bg: 'bg-emerald-500/10',
      border: 'border-emerald-500/25',
    };
  }
  if (verdict === 'STRONG SELL') {
    return {
      text: 'text-red-300',
      bg: 'bg-red-500/15',
      border: 'border-red-500/40',
    };
  }
  if (verdict === 'SELL') {
    return {
      text: 'text-red-400',
      bg: 'bg-red-500/10',
      border: 'border-red-500/25',
    };
  }
  return {
    text: 'text-slate-300',
    bg: 'bg-white/[0.04]',
    border: 'border-white/[0.1]',
  };
}

function fmtPrice(value: number) {
  return value.toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

const SignalsView: React.FC<SignalsViewProps> = ({
  alertLog,
  onRecordAlert,
  onClearAlertLog,
  onSendSignalToCalculator,
  onOpenChart,
  settings,
  onUpdateSettings,
  onAddTrade,
}) => {
  const activeAsset: AssetSymbol = 'XAUUSD';
  const [selectedInterval, setSelectedInterval] = useState<string>('15m');
  const [pollMs, setPollMs] = useState<number>(10000);
  const [audioSettings, setAudioSettings] = useState<AlertSoundSettings>(() => ({
    ...loadAlertSoundSettings(),
    enabled: settings.alertsEnabled,
    newsAlertsEnabled: settings.newsAlertsEnabled,
    minDispatchScore: settings.minDispatchScore,
  }));
  const [showSoundSettings, setShowSoundSettings] = useState<boolean>(false);
  const [lastTriggeredNotice, setLastTriggeredNotice] = useState<string | null>(null);

  const [scanner, setScanner] = useState<ScannerResponse | null>(null);
  const [clock, setClock] = useState(Date.now());
  const liveSignal = scanner?.assets?.find(a => a.asset === activeAsset)?.timeframes.find(t => t.intervalKey === selectedInterval)?.signal ?? null;
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [isRefreshing, setIsRefreshing] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  const [copiedSignal, setCopiedSignal] = useState<boolean>(false);
  const [showMessagePreview, setShowMessagePreview] = useState<boolean>(false);
  const [activeTab, setActiveTab] = useState<SignalsTab>('DISPATCH');
  const [newsSummary, setNewsSummary] = useState<NewsAlertsSummary | null>(null);
  const [futuresSummary, setFuturesSummary] = useState<{
    price: number;
    verdict: SignalVerdict;
    score: number;
    basisUsd: number | null;
    ntConnected: boolean;
  } | null>(null);
  const [timesFmSummary, setTimesFmSummary] = useState<{
    bias: 'BULLISH' | 'BEARISH' | 'NEUTRAL';
    expectedMovePct: number;
    interval: string;
  } | null>(null);

  // The full scanner snapshot is shared by the UI and dispatch evaluator.
  const formulaState = useRef<Record<string, string>>({});
  const seenAlerts = useRef(new Set(alertLog.map((a) => toSafeFirestoreId(a.id))));
  const busy = useRef(false);
  const audioSettingsRef = useRef<AlertSoundSettings>(audioSettings);

  useEffect(() => {
    for (const a of alertLog) {
      seenAlerts.current.add(a.id);
      seenAlerts.current.add(toSafeFirestoreId(a.id));
    }
  }, [alertLog]);

  useEffect(() => {
    setAudioSettings((prev) => ({
      ...prev,
      enabled: settings.alertsEnabled,
      newsAlertsEnabled: settings.newsAlertsEnabled,
      minDispatchScore: settings.minDispatchScore,
    }));
  }, [settings.alertsEnabled, settings.newsAlertsEnabled, settings.minDispatchScore]);

  useEffect(() => {
    audioSettingsRef.current = audioSettings;
    saveAlertSoundSettings(audioSettings);
  }, [audioSettings]);

  useEffect(() => {
    const id = window.setInterval(() => setClock(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  const handleUpdateAudioSettings = (next: AlertSoundSettings) => {
    setAudioSettings(next);
    onUpdateSettings({
      alertsEnabled: next.enabled,
      newsAlertsEnabled: next.newsAlertsEnabled,
      minDispatchScore: next.minDispatchScore,
    });
  };

  const refreshAll = useCallback(
    async (_asset: AssetSymbol, _interval: string, initial = false) => {
      if (busy.current) return;
      busy.current = true;
      if (initial) setIsLoading(true);
      else setIsRefreshing(true);
      setError(null);
      try {
        const scan = await fetchSignalScanner();
        setScanner(scan);
        setClock(Date.now());
        const audioCfg = audioSettingsRef.current;
        const batch = collectConfirmedAlerts(scan, formulaState.current, audioCfg.minDispatchScore);
        formulaState.current = batch.state;
        let played = false;
        for (const alert of batch.alerts) {
          const safeAlertId = toSafeFirestoreId(alert.id);
          if (seenAlerts.current.has(alert.id) || seenAlerts.current.has(safeAlertId)) continue;
          seenAlerts.current.add(alert.id);
          seenAlerts.current.add(safeAlertId);
          const sig = alert.signal;
          onRecordAlert({
            id: alert.id, timestamp: new Date().toISOString(), asset: sig.asset,
            interval: sig.interval, verdict: sig.verdict, score: sig.score,
            price: sig.levels.entry, strategy: sig.matchedStrategy, stopLoss: sig.levels.stopLoss,
            tp2: sig.levels.tp2, confirmed: true, candleCloseAt: sig.candleCloseAt,
            dispatchScore: alert.result.dispatchScore,
          });
          setLastTriggeredNotice(`Confirmed ${alert.direction} proxy setup · ${sig.interval} · ${alert.result.dispatchScore}/100. Verify broker price before trading.`);
          if (audioCfg.enabled && !played) {
            playCustomAlertSound(alert.direction, audioCfg);
            played = true;
          }
        }
        if (played || batch.alerts.length) window.setTimeout(() => setLastTriggeredNotice(null), 8000);
      } catch (err: any) {
        setError(err?.message || 'Unable to fetch real-time market signals.');
        setScanner(null); // Never show cached trade levels as current after a failed scan.
      } finally {
        busy.current = false;
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [onRecordAlert]
  );

  useEffect(() => { refreshAll(activeAsset, selectedInterval, true); }, [refreshAll]);

  useEffect(() => {
    if (pollMs <= 0) return;
    const id = window.setInterval(() => refreshAll(activeAsset, selectedInterval), pollMs);
    return () => window.clearInterval(id);
  }, [pollMs, activeAsset, selectedInterval, refreshAll]);

  const formulaResult = liveSignal ? evaluateSignalFormula(liveSignal, scanner, clock) : null;
  const formattedSignalMessage =
    liveSignal && formulaResult ? buildSignalMessage(liveSignal, formulaResult) : '';

  const handleCopySignal = async () => {
    if (!formattedSignalMessage) return;
    try {
      await navigator.clipboard.writeText(formattedSignalMessage);
      setCopiedSignal(true);
      window.setTimeout(() => setCopiedSignal(false), 2000);
    } catch {
      setShowMessagePreview(true);
    }
  };

  const handleSelectCell = (_asset: AssetSymbol, intervalKey: string) => {
    setSelectedInterval(intervalKey);
  };

  const handleTestAlert = async () => {
    await unlockAudioContext();
    await playCustomAlertSound('BUY', audioSettings);
    onRecordAlert({
      id: `test_${Date.now()}`,
      timestamp: new Date().toISOString(),
      asset: 'XAUUSD',
      interval: selectedInterval,
      verdict: 'STRONG BUY',
      score: 85,
      price: liveSignal?.price || 3650,
      strategy: 'Test Signal Alert Trigger',
      stopLoss: (liveSignal?.price || 3650) - 20,
      tp2: (liveSignal?.price || 3650) + 50,
      confirmed: true,
      dispatchScore: 85,
    });
    setLastTriggeredNotice('Test Alert triggered successfully! Audio chime played & added to log.');
    window.setTimeout(() => setLastTriggeredNotice(null), 5000);
  };

  const activeTone = liveSignal ? verdictTone(liveSignal.verdict) : verdictTone('NEUTRAL');

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-6 p-6 lg:p-8">
      {/* Header & Real-Time Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-white/[0.08] pb-5">
        <div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-slate-100">
            Real-Time Gold Signals
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Automated multi-factor analysis on live Gold OHLCV candles (PAXG proxy), SMC structure, and DXY/US10Y macro flows.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <div className="flex items-center gap-1 rounded-lg border border-white/[0.08] bg-[#11161d] p-1">
            {POLL_OPTIONS.map((opt) => (
              <button
                key={opt.label}
                onClick={() => setPollMs(opt.ms)}
                className={`rounded-md px-2.5 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  pollMs === opt.ms
                    ? 'bg-white/[0.1] text-slate-100'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label === 'Manual' ? 'Manual' : `Auto ${opt.label}`}
              </button>
            ))}
          </div>

          <button
            onClick={() => {
              unlockAudioContext();
              handleUpdateAudioSettings({ ...audioSettings, enabled: !audioSettings.enabled });
            }}
            title="Toggle custom Web Audio alert sounds"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              audioSettings.enabled
                ? 'border-gold-500/40 bg-gold-500/10 text-gold-400'
                : 'border-white/[0.08] bg-[#11161d] text-slate-400 hover:text-slate-200'
            }`}
          >
            {audioSettings.enabled ? (
              <Volume2 className="h-3.5 w-3.5" />
            ) : (
              <VolumeX className="h-3.5 w-3.5" />
            )}
            {audioSettings.enabled ? 'Alerts On' : 'Alerts Off'}
          </button>

          <button
            onClick={() => setShowSoundSettings((prev) => !prev)}
            title="Customize confirmed alert sounds and formula threshold"
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showSoundSettings
                ? 'border-gold-500/40 bg-gold-500/10 text-gold-300'
                : 'border-white/[0.08] bg-[#11161d] text-slate-400 hover:text-slate-200'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            Sound
          </button>

          <button
            onClick={handleTestAlert}
            title="Test alert audio chime and record test log entry"
            className="inline-flex items-center gap-1.5 rounded-lg border border-gold-500/40 bg-gold-500/10 px-3 py-2 text-xs font-medium text-gold-300 transition-colors hover:bg-gold-500/20 whitespace-nowrap shrink-0"
          >
            <Volume2 className="h-3.5 w-3.5" />
            Test Alert
          </button>

          <button
            onClick={() => refreshAll(activeAsset, selectedInterval, false)}
            disabled={isRefreshing || isLoading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] bg-[#161c25] px-3.5 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-[#1e2632] disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isRefreshing ? 'animate-spin' : ''}`} />
            Scan Now
          </button>
        </div>
      </div>

      {/* Prominent Primary Buy/Sell Recommendation Banner */}
      {liveSignal && (
        <div
          className={`flex flex-wrap items-center justify-between gap-4 rounded-xl border p-5 ${
            liveSignal.verdict.includes('BUY')
              ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-100 shadow-lg shadow-emerald-950/30'
              : liveSignal.verdict.includes('SELL')
                ? 'border-red-500/50 bg-red-500/15 text-red-100 shadow-lg shadow-red-950/30'
                : 'border-white/[0.12] bg-[#11161d] text-slate-100'
          }`}
        >
          <div className="flex items-center gap-4">
            <div
              className={`flex h-14 w-14 shrink-0 items-center justify-center rounded-xl font-display text-lg font-extrabold tracking-wider ${
                liveSignal.verdict.includes('BUY')
                  ? 'bg-emerald-500 text-[#0b0e12]'
                  : liveSignal.verdict.includes('SELL')
                    ? 'bg-red-500 text-[#0b0e12]'
                    : 'bg-white/[0.1] text-slate-300'
              }`}
            >
              {liveSignal.verdict.includes('BUY') ? 'BUY' : liveSignal.verdict.includes('SELL') ? 'SELL' : 'HOLD'}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <span className="font-display text-lg font-bold tracking-tight">
                  {liveSignal.verdict} ({liveSignal.interval})
                </span>
                <span className="rounded bg-black/30 px-2 py-0.5 font-mono text-xs font-semibold tabular-nums text-gold-300">
                  Score {liveSignal.score > 0 ? '+' : ''}{liveSignal.score}/100
                </span>
              </div>
              <div className="mt-0.5 text-xs text-slate-300">
                Strategy: <strong className="text-slate-100">{liveSignal.matchedStrategy}</strong> · Entry ${liveSignal.levels.entry.toLocaleString()} · SL ${liveSignal.levels.stopLoss.toLocaleString()} · TP2 ${liveSignal.levels.tp2.toLocaleString()}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setActiveTab('PRE_TRADE')}
              className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap shadow"
            >
              <CheckCircle2 className="h-4 w-4" />
              Open Pre-Trade Desk
            </button>
          </div>
        </div>
      )}

      <EconomicCalendarPanel compact soundEnabled={audioSettings.enabled && audioSettings.newsAlertsEnabled} />

      {showSoundSettings && (
        <AlertSoundSettingsPanel
          settings={audioSettings}
          onChange={handleUpdateAudioSettings}
          onClose={() => setShowSoundSettings(false)}
        />
      )}

      {lastTriggeredNotice && (
        <div className="flex items-center gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-5 py-3 text-sm font-medium text-emerald-200">
          <Volume2 className="h-4 w-4 shrink-0 text-emerald-400" />
          <span>{lastTriggeredNotice}</span>
        </div>
      )}

      {error && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-red-500/25 bg-red-500/[0.07] px-5 py-3.5 text-sm text-red-200">
          <div className="flex items-center gap-2.5">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-400" />
            <span>{error}</span>
          </div>
          <button
            onClick={() => refreshAll(activeAsset, selectedInterval, false)}
            className="text-xs font-medium text-red-200 underline hover:text-white"
          >
            Retry
          </button>
        </div>
      )}

      {liveSignal?.marketStatus &&
        (!liveSignal.marketStatus.isSpotOpen || liveSignal.marketStatus.isMacroStale) && (
          <div className="flex flex-col gap-1.5 rounded-xl border border-amber-500/30 bg-amber-500/[0.08] px-5 py-3.5 text-sm text-amber-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 font-medium text-amber-300">
                <AlertTriangle className="h-4 w-4 shrink-0" />
                <span>{liveSignal.marketStatus.label}</span>
              </div>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-xs text-amber-200/90 tabular-nums">
                {liveSignal.marketStatus.lastMacroTimestamp && (
                  <span>
                    Last macro tick:{' '}
                    {liveSignal.marketStatus.lastMacroTimestamp.slice(0, 16).replace('T', ' ')} UTC
                  </span>
                )}
                {liveSignal.marketStatus.proxyGapUsd !== null &&
                  liveSignal.marketStatus.proxyGapPct !== null && (
                    <span>
                      PAXG vs GC=F gap:{' '}
                      {liveSignal.marketStatus.proxyGapUsd >= 0 ? '+' : ''}$
                      {liveSignal.marketStatus.proxyGapUsd.toFixed(2)} (
                      {liveSignal.marketStatus.proxyGapPct >= 0 ? '+' : ''}
                      {liveSignal.marketStatus.proxyGapPct.toFixed(2)}%)
                    </span>
                  )}
              </div>
            </div>
            <p className="text-xs leading-relaxed text-amber-100/80">
              {liveSignal.marketStatus.note} Stale DXY / US 10Y feeds are excluded from the confluence
              score (Factor 7 set to 0).
            </p>
          </div>
        )}

      {/* Multi-Timeframe Alignment Matrix */}
      <section className="rounded-xl border border-white/[0.08] bg-[#11161d]">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-3.5">
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Multi-Timeframe Scanner Matrix
          </h2>
          <div className="font-mono text-xs text-slate-400 tabular-nums">
            {scanner?.updatedAt
              ? `Synced ${new Date(scanner.updatedAt).toISOString().slice(11, 19)} UTC`
              : 'Connecting to live feeds...'}
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-white/[0.08] text-slate-400">
                <th className="w-40 px-5 py-3 font-medium">Asset</th>
                {['5m', '15m', '1H', '4H', '1D'].map((label) => (
                  <th key={label} className="px-3 py-3 font-mono font-medium">
                    {label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-white/[0.06]">
              {isLoading && !scanner
                ? ['XAUUSD'].map((a) => (
                    <tr key={a}>
                      <td className="px-5 py-4 font-semibold text-gold-400">XAU/USD</td>
                      {[0, 1, 2, 3, 4].map((i) => (
                        <td key={i} className="px-3 py-3">
                          <div className="h-14 rounded-lg bg-white/[0.04] animate-pulse" />
                        </td>
                      ))}
                    </tr>
                  ))
                : scanner?.assets.map((row) => (
                    <tr key={row.asset}>
                      <td className="px-5 py-3 align-middle">
                        <div className="font-display text-sm font-semibold text-gold-400">
                          Gold
                        </div>
                        <div className="font-mono text-[11px] text-slate-500">
                          XAU/USD
                        </div>
                      </td>
                      {row.timeframes.map((cell) => {
                        const tone = verdictTone(cell.verdict);
                        const isSelected =
                          activeAsset === row.asset && selectedInterval === cell.intervalKey;
                        return (
                          <td key={cell.intervalKey} className="px-2.5 py-2.5">
                            <button
                              onClick={() => handleSelectCell(row.asset, cell.intervalKey)}
                              className={`flex w-full flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition-colors ${tone.bg} ${
                                isSelected
                                  ? 'ring-2 ring-gold-400/70 border-transparent'
                                  : tone.border
                              } hover:brightness-110`}
                            >
                              <div className={`text-[11px] font-bold tracking-wide ${tone.text}`}>
                                {cell.verdict}
                              </div>
                              <div className="font-mono text-[11px] text-slate-300 tabular-nums">
                                {cell.score > 0 ? '+' : ''}
                                {cell.score} · RSI {cell.rsi}
                              </div>
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Workspace Tab Switcher */}
      <div
        role="tablist"
        aria-label="Signals workspace sections"
        className="flex flex-wrap items-center gap-1 border-b border-white/[0.08]"
      >
        <button
          role="tab"
          aria-selected={activeTab === 'DISPATCH'}
          onClick={() => setActiveTab('DISPATCH')}
          className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'DISPATCH'
              ? 'border-gold-400 text-slate-50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Signal &amp; Formula
          {formulaResult && (
            <span
              className={`ml-2 font-mono text-xs tabular-nums ${
                formulaResult.decision === 'SEND SIGNAL'
                  ? 'text-emerald-400'
                  : formulaResult.decision === 'WAIT CONFIRMATION'
                    ? 'text-amber-400'
                    : 'text-red-400'
              }`}
            >
              {formulaResult.dispatchScore}/100
            </span>
          )}
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'PRE_TRADE'}
          onClick={() => setActiveTab('PRE_TRADE')}
          className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'PRE_TRADE'
              ? 'border-gold-400 text-slate-50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Pre-Trade Desk
          <span className="ml-2 font-mono text-xs text-gold-300">
            {settings.preferredSymbol}
          </span>
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'FUTURES'}
          onClick={() => setActiveTab('FUTURES')}
          className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'FUTURES'
              ? 'border-gold-400 text-slate-50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          COMEX &amp; NinjaTrader
          {futuresSummary && (
            <span className="ml-2 font-mono text-xs text-gold-300 tabular-nums">
              ${futuresSummary.price.toFixed(0)} · {futuresSummary.verdict}
            </span>
          )}
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'NEWS'}
          onClick={() => setActiveTab('NEWS')}
          className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'NEWS'
              ? 'border-gold-400 text-slate-50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Live News Alerts
          {newsSummary && (
            <span
              className={`ml-2 font-mono text-xs tabular-nums ${
                newsSummary.bias === 'BULLISH'
                  ? 'text-emerald-400'
                  : newsSummary.bias === 'BEARISH'
                    ? 'text-red-400'
                    : 'text-slate-400'
              }`}
            >
              {newsSummary.bias === 'BULLISH'
                ? 'BULLISH'
                : newsSummary.bias === 'BEARISH'
                  ? 'SELL'
                  : 'MIXED'}{' '}
              {newsSummary.netScore > 0 ? '+' : ''}
              {newsSummary.netScore}
            </span>
          )}
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'TIMESFM'}
          onClick={() => setActiveTab('TIMESFM')}
          className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'TIMESFM'
              ? 'border-gold-400 text-slate-50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          TimesFM Forecast
          {timesFmSummary && (
            <span
              className={`ml-2 font-mono text-xs tabular-nums ${
                timesFmSummary.bias === 'BULLISH'
                  ? 'text-emerald-400'
                  : timesFmSummary.bias === 'BEARISH'
                    ? 'text-red-400'
                    : 'text-gold-300'
              }`}
            >
              {timesFmSummary.expectedMovePct >= 0 ? '+' : ''}
              {timesFmSummary.expectedMovePct.toFixed(2)}%
            </span>
          )}
        </button>

        <button
          role="tab"
          aria-selected={activeTab === 'FACTORS'}
          onClick={() => setActiveTab('FACTORS')}
          className={`border-b-2 px-4 py-3 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
            activeTab === 'FACTORS'
              ? 'border-gold-400 text-slate-50'
              : 'border-transparent text-slate-400 hover:text-slate-200'
          }`}
        >
          Factors &amp; Log
          {alertLog.length > 0 && (
            <span className="ml-2 font-mono text-xs text-slate-400 tabular-nums">
              {alertLog.length}
            </span>
          )}
        </button>
      </div>

      {/* Tab 1: Signal & Formula Dispatch */}
      <div className={activeTab === 'DISPATCH' ? 'space-y-6' : 'hidden'}>
      {/* Active Signal Detail + Levels */}
      {liveSignal && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-6 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div>
                <div className="text-xs text-slate-400">
                  {liveSignal.symbolLabel} · {liveSignal.interval} · {liveSignal.regime} Regime
                </div>
                <div className="mt-1 flex items-baseline gap-3">
                  <span className="font-mono text-3xl font-semibold text-slate-50 tabular-nums">
                    ${fmtPrice(liveSignal.price)}
                  </span>
                  <span
                    className={`font-mono text-sm font-semibold tabular-nums ${
                      liveSignal.changePct24h >= 0 ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {liveSignal.changePct24h >= 0 ? '+' : ''}
                    {liveSignal.changePct24h.toFixed(2)}% (24h)
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500">
                  Source: {liveSignal.dataSource} · Confirmed candle: {liveSignal.candleCloseAt ? new Date(liveSignal.candleCloseAt).toLocaleString('en-GB', { timeZone: 'Europe/Malta' }) + ' Malta' : 'unverified'}
                </div>
              </div>

              <div
                className={`rounded-xl border px-4 py-3 text-right ${activeTone.bg} ${activeTone.border}`}
              >
                <div className={`font-display text-lg font-bold ${activeTone.text}`}>
                  {liveSignal.verdict}
                </div>
                <div className="font-mono text-xs text-slate-300 tabular-nums">
                  Score {liveSignal.score > 0 ? '+' : ''}
                  {liveSignal.score} / 100
                </div>
              </div>
            </div>

            {/* Confluence Score Gauge (-100 to +100) */}
            <div className="space-y-2">
              <div className="flex justify-between font-mono text-[11px] text-slate-500 tabular-nums">
                <span>STRONG SELL (-100)</span>
                <span>NEUTRAL (0)</span>
                <span>STRONG BUY (+100)</span>
              </div>
              <div className="relative h-2.5 w-full overflow-hidden rounded-full bg-[#0b0e12] border border-white/[0.08]">
                <div
                  className="absolute inset-y-0 left-1/2 w-px bg-white/30"
                  aria-hidden="true"
                />
                <div
                  className={`absolute inset-y-0 transition-all duration-300 ${
                    liveSignal.score >= 0 ? 'bg-emerald-500' : 'bg-red-500'
                  }`}
                  style={{
                    left: liveSignal.score >= 0 ? '50%' : `${50 + liveSignal.score / 2}%`,
                    width: `${Math.abs(liveSignal.score) / 2}%`,
                  }}
                />
              </div>
            </div>

            {/* Matched Playbook & Key Live Context */}
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
                <div className="text-xs text-slate-500">Matched Strategy Playbook</div>
                <div className="mt-1 text-sm font-semibold text-slate-100">
                  {liveSignal.matchedStrategy}
                </div>
                <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                  24h H ${fmtPrice(liveSignal.high24h)} · L ${fmtPrice(liveSignal.low24h)}
                </div>
              </div>

              {liveSignal.macro && (
                <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
                  <div className="text-xs text-slate-500">Live Gold Macro Overlay</div>
                  <div className="mt-1 font-mono text-sm font-semibold text-gold-400 tabular-nums">
                    DXY {liveSignal.macro.dxy?.price?.toFixed(2) ?? '—'} (
                    {liveSignal.macro.dxy ? `${liveSignal.macro.dxy.changePct >= 0 ? '+' : ''}${liveSignal.macro.dxy.changePct.toFixed(2)}%` : '—'}
                    )
                  </div>
                  <div className="mt-1 font-mono text-[11px] text-slate-400 tabular-nums">
                    US10Y {liveSignal.macro.us10y?.price?.toFixed(2) ?? '—'}% · COMEX GC{' '}
                    {liveSignal.macro.comex?.price ? `$${liveSignal.macro.comex.price.toFixed(1)}` : '—'}
                  </div>
                </div>
              )}
            </div>

            {/* Action buttons */}
            <div className="flex flex-wrap items-center gap-3 pt-1">
              <button
                onClick={() => setActiveTab('PRE_TRADE')}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Open Pre-Trade Desk
              </button>
              <button
                disabled={!formulaResult?.actionable}
                onClick={() => { if (evaluateSignalFormula(liveSignal, scanner).actionable) onSendSignalToCalculator(liveSignal); }}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Calculator className="h-3.5 w-3.5" />
                Risk Calculator
              </button>
              <button
                onClick={handleCopySignal}
                className="inline-flex items-center gap-2 rounded-lg border border-gold-500/35 bg-gold-500/10 px-4 py-2.5 text-xs font-medium text-gold-300 transition-colors hover:bg-gold-500/20 whitespace-nowrap"
              >
                {copiedSignal ? (
                  <Check className="h-3.5 w-3.5 text-emerald-400" />
                ) : (
                  <Copy className="h-3.5 w-3.5" />
                )}
                {copiedSignal ? 'Signal Copied!' : 'Copy Setup / Status'}
              </button>
              <button
                onClick={() => onOpenChart(liveSignal.asset)}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.1] px-4 py-2.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05] whitespace-nowrap"
              >
                <LineChart className="h-3.5 w-3.5" />
                Open Chart
              </button>
            </div>
          </section>

          {/* Auto-Computed Execution Levels */}
          <section className="flex flex-col justify-between rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-5">
            <div className="space-y-4">
              <div>
                <h2 className="font-display text-base font-semibold text-slate-100">
                  Indicative Proxy Levels ({liveSignal.direction})
                </h2>
                <p className="text-xs text-slate-400">
                  Volatility-adjusted via ATR(14) ={' '}
                  <span className="font-mono tabular-nums">
                    ${fmtPrice(liveSignal.levels.atr)}
                  </span>
                  {liveSignal.verdict === 'NEUTRAL'
                    ? ' · Signal currently NEUTRAL (projected levels shown for reference).'
                    : ''}
                </p>
              </div>

              <dl className="divide-y divide-white/[0.06]">
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Entry Zone</dt>
                  <dd className="font-mono text-base font-semibold text-slate-100 tabular-nums">
                    ${fmtPrice(liveSignal.levels.entry)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Stop Loss (Invalidation)</dt>
                  <dd className="font-mono text-base font-semibold text-red-400 tabular-nums">
                    ${fmtPrice(liveSignal.levels.stopLoss)}{' '}
                    <span className="text-xs text-slate-500">
                      ({liveSignal.levels.stopPct.toFixed(2)}%)
                    </span>
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Take Profit 1 (1.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${fmtPrice(liveSignal.levels.tp1)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Take Profit 2 (2.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-400 tabular-nums">
                    ${fmtPrice(liveSignal.levels.tp2)}
                  </dd>
                </div>
                <div className="flex items-baseline justify-between py-3">
                  <dt className="text-sm text-slate-400">Take Profit 3 (3.5R)</dt>
                  <dd className="font-mono text-sm font-medium text-emerald-300 tabular-nums">
                    ${fmtPrice(liveSignal.levels.tp3)}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="mt-4 rounded-lg border border-white/[0.06] bg-[#0b0e12] px-4 py-3 text-xs leading-relaxed text-slate-400">
              Always confirm live broker/exchange execution prices and verify no tier-1 macro news release is imminent before placing risk.
            </div>
          </section>
        </div>
      )}

      {/* Deterministic AI-Free Signal Dispatch Formula */}
      {liveSignal && formulaResult && (
        <section className="rounded-xl border border-white/[0.08] bg-[#11161d] p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-4">
            <div className="space-y-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-base font-semibold text-slate-100">
                  Signal Dispatch Formula (AI-Free)
                </h2>
                <span className="font-mono text-[11px] text-slate-400">
                  7-Gate Deterministic Filter
                </span>
              </div>
              <p className="font-mono text-xs text-slate-400 tabular-nums">
                Score = {formulaResult.equation}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <div
                className={`inline-flex items-center gap-2 rounded-lg border px-3.5 py-2 text-xs font-bold tracking-wide ${
                  formulaResult.decision === 'SEND SIGNAL'
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
                    : formulaResult.decision === 'WAIT CONFIRMATION'
                      ? 'border-amber-500/35 bg-amber-500/10 text-amber-300'
                      : 'border-red-500/35 bg-red-500/10 text-red-300'
                }`}
              >
                {formulaResult.decision === 'SEND SIGNAL' ? (
                  <CheckCircle2 className="h-4 w-4" />
                ) : formulaResult.decision === 'WAIT CONFIRMATION' ? (
                  <Clock className="h-4 w-4" />
                ) : (
                  <ShieldAlert className="h-4 w-4" />
                )}
                {formulaResult.decision} · {formulaResult.dispatchScore}/100
              </div>
              <button
                onClick={() => setShowMessagePreview((p) => !p)}
                className="rounded-lg border border-white/[0.1] px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05]"
              >
                {showMessagePreview ? 'Hide Alert Text' : 'Preview Alert Text'}
              </button>
            </div>
          </div>

          {/* 7 Gates Table */}
          <div className="overflow-x-auto rounded-lg border border-white/[0.06] bg-[#0b0e12]">
            <table className="w-full min-w-[700px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-slate-400">
                  <th className="px-4 py-2.5 font-medium">Gate</th>
                  <th className="px-4 py-2.5 font-medium">Status</th>
                  <th className="px-4 py-2.5 font-medium">Live Reading</th>
                  <th className="px-4 py-2.5 text-right font-medium">Points</th>
                  <th className="px-4 py-2.5 font-medium">Rule Evaluation</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.05]">
                {formulaResult.gates.map((gate) => (
                  <tr key={gate.id} className="hover:bg-white/[0.02]">
                    <td className="px-4 py-2.5 font-medium text-slate-100 whitespace-nowrap">
                      {gate.name}
                      {gate.isHardGate && (
                        <span className="ml-2 rounded border border-white/[0.12] px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
                          HARD
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-4 py-2.5 font-mono font-semibold whitespace-nowrap ${
                        gate.status === 'PASS'
                          ? 'text-emerald-400'
                          : gate.status === 'WARN'
                            ? 'text-amber-400'
                            : 'text-red-400'
                      }`}
                    >
                      {gate.status}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {gate.reading}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-slate-200 tabular-nums whitespace-nowrap">
                      {gate.score} / {gate.maxScore}
                    </td>
                    <td className="px-4 py-2.5 text-slate-400">{gate.detail}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Entry Trigger & Invalidation */}
          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-400">
                Execution Trigger Rule
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                {formulaResult.triggerRule}
              </p>
            </div>
            <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-red-400">
                Invalidation Rule
              </div>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                {formulaResult.invalidationRule}
              </p>
            </div>
          </div>

          {showMessagePreview && (
            <div className="space-y-2 rounded-lg border border-gold-500/25 bg-[#0b0e12] p-4">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-gold-300">
                  Formatted Ready-to-Send Alert (Telegram / WhatsApp / Discord)
                </span>
                <button
                  onClick={handleCopySignal}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-gold-300 hover:text-gold-200"
                >
                  {copiedSignal ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSignal ? 'Copied' : 'Copy'}
                </button>
              </div>
              <pre className="whitespace-pre-wrap break-words font-mono text-xs leading-relaxed text-slate-200">
                {formattedSignalMessage}
              </pre>
            </div>
          )}
        </section>
      )}
      </div>

      {/* Tab 2: One-Screen Pre-Trade Checklist, Signal & NinjaTrader MGC/GC Sizing */}
      {activeTab === 'PRE_TRADE' && (
        <div className="space-y-6">
          <PreTradeDeskPanel
            liveSignal={liveSignal}
            formulaResult={formulaResult}
            selectedInterval={selectedInterval}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onLogTrade={onAddTrade}
          />
        </div>
      )}

      {/* Tab 3: Live COMEX Gold Futures & NinjaTrader MCP Stream */}
      <div className={activeTab === 'FUTURES' ? 'space-y-6' : 'hidden'}>
        <FuturesDecisionPanel
          selectedInterval={selectedInterval}
          onSelectInterval={setSelectedInterval}
          onSendFuturesToCalculator={onSendSignalToCalculator}
          onOpenChart={onOpenChart}
          onSummaryChange={setFuturesSummary}
        />
      </div>

      {/* Tab 3: Live Gold News Alerts (kept mounted so 2m polling & audio chimes stay active) */}
      <div className={activeTab === 'NEWS' ? 'space-y-6' : 'hidden'}>
        <LiveNewsAlertsPanel
          soundEnabled={audioSettings.enabled && audioSettings.newsAlertsEnabled}
          onSummaryChange={setNewsSummary}
        />
      </div>

      {/* Tab 3: TimesFM 2.5 Foundation-Model Forecast (Boyapati13/timesfm) */}
      <div className={activeTab === 'TIMESFM' ? 'space-y-6' : 'hidden'}>
        <TimesFmPanel
          liveSignal={liveSignal}
          onSummaryChange={setTimesFmSummary}
        />
        <TimesFmBacktestSection />
      </div>

      {/* Tab 4: Factor Breakdown & Alert Log */}
      <div className={activeTab === 'FACTORS' ? 'space-y-6' : 'hidden'}>
      {/* Transparent Indicator & SMC Factor Breakdown */}
      {liveSignal && (
        <section className="space-y-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Factor Breakdown ({liveSignal.symbolLabel} · {liveSignal.interval})
            </h2>
            <p className="text-xs text-slate-400">
              Every weight contributing to the automated {liveSignal.score > 0 ? '+' : ''}
              {liveSignal.score} confluence score.
            </p>
          </div>

          <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#11161d]">
            <table className="w-full min-w-[740px] border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-white/[0.08] text-xs font-medium text-slate-400">
                  <th className="px-5 py-3.5">Factor</th>
                  <th className="px-5 py-3.5">Live Reading</th>
                  <th className="px-5 py-3.5">Bias</th>
                  <th className="px-5 py-3.5 text-right">Score</th>
                  <th className="px-5 py-3.5">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {liveSignal.factors.map((f) => (
                  <tr key={f.name} className="hover:bg-white/[0.02]">
                    <td className="px-5 py-3.5 font-medium text-slate-100 whitespace-nowrap">
                      {f.name}
                    </td>
                    <td className="px-5 py-3.5 font-mono text-xs text-slate-300 tabular-nums whitespace-nowrap">
                      {f.value}
                    </td>
                    <td
                      className={`px-5 py-3.5 text-xs font-semibold whitespace-nowrap ${
                        f.bias === 'Bullish'
                          ? 'text-emerald-400'
                          : f.bias === 'Bearish'
                            ? 'text-red-400'
                            : 'text-slate-400'
                      }`}
                    >
                      {f.bias}
                    </td>
                    <td
                      className={`px-5 py-3.5 text-right font-mono text-xs font-semibold tabular-nums whitespace-nowrap ${
                        f.score > 0
                          ? 'text-emerald-400'
                          : f.score < 0
                            ? 'text-red-400'
                            : 'text-slate-500'
                      }`}
                    >
                      {f.score > 0 ? '+' : ''}
                      {f.score} / ±{f.maxScore}
                    </td>
                    <td className="px-5 py-3.5 text-xs text-slate-400 leading-relaxed">{f.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Session Signal Alert Log */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-100">
              Live Signal Alert Feed
            </h2>
            <p className="text-xs text-slate-400">
              Automatically logs whenever a timeframe shifts into a new Buy or Sell verdict during monitoring.
            </p>
          </div>
          {alertLog.length > 0 && (
            <button
              onClick={onClearAlertLog}
              className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-red-400"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Clear Log
            </button>
          )}
        </div>

        <div className="overflow-x-auto rounded-xl border border-white/[0.08] bg-[#11161d]">
          {alertLog.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              Monitoring active feeds. Only fresh, confirmed setups across 5m, 15m, 1H, 4H, and 1D will appear here automatically.
            </div>
          ) : (
            <table className="w-full min-w-[740px] border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-white/[0.08] text-slate-400">
                  <th className="px-5 py-3 font-medium">Time (UTC)</th>
                  <th className="px-5 py-3 font-medium">Asset · TF</th>
                  <th className="px-5 py-3 font-medium">Signal</th>
                  <th className="px-5 py-3 font-medium text-right">Price</th>
                  <th className="px-5 py-3 font-medium text-right">SL / TP2</th>
                  <th className="px-5 py-3 font-medium">Strategy</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {alertLog.slice(0, 25).map((entry) => {
                  const tone = verdictTone(entry.verdict);
                  return (
                    <tr key={entry.id} className="hover:bg-white/[0.02]">
                      <td className="px-5 py-3 font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        {new Date(entry.timestamp).toISOString().slice(11, 19)}
                      </td>
                      <td className="px-5 py-3 font-mono font-semibold text-gold-400 whitespace-nowrap">
                        XAU/USD · {entry.interval}
                      </td>
                      <td className={`px-5 py-3 font-bold whitespace-nowrap ${tone.text}`}>
                        {entry.confirmed ? 'Confirmed' : 'Legacy watch'} · {entry.verdict} ({entry.score > 0 ? '+' : ''}
                        {entry.score})
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-slate-100 tabular-nums whitespace-nowrap">
                        ${fmtPrice(entry.price)}
                      </td>
                      <td className="px-5 py-3 text-right font-mono text-slate-400 tabular-nums whitespace-nowrap">
                        ${fmtPrice(entry.stopLoss)} / ${fmtPrice(entry.tp2)}
                      </td>
                      <td className="px-5 py-3 text-slate-300 truncate max-w-[240px]">
                        {entry.strategy}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </section>
      </div>
    </div>
  );
};

export default SignalsView;
