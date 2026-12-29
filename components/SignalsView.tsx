import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  ChartNoAxesCombined,
  Layers,
  Radio,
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
  fetchCalendar,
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
import { collectResearchWatch } from '../utils/screenNotifications.js';
import type { NotificationCenterState } from '../hooks/useNotificationCenter';
import { NotificationPreview } from './NotificationCenter';
import TimesFmPanel from './TimesFmPanel';
import TimesFmBacktestSection from './TimesFmBacktestSection';
import TimesFmAuditPanel from './TimesFmAuditPanel';
import FuturesDecisionPanel from './FuturesDecisionPanel';
import PreTradeDeskPanel from './PreTradeDeskPanel';
import { toSafeFirestoreId } from '../services/firebase';
import {
  AssetSymbol,
  JournalTrade,
  NewsAlertsSummary,
  PersonalAccountSettings,
  ScannerResponse,
  SignalAlertEntry,
  SignalVerdict,
} from '../types';

type SignalsTab = 'DISPATCH' | 'PRE_TRADE' | 'FUTURES' | 'NEWS' | 'TIMESFM' | 'FACTORS';

interface SignalsViewProps {
  visible: boolean;
  notifications: NotificationCenterState;
  onOpenFeed: () => void;
  alertLog: SignalAlertEntry[];
  onRecordAlert: (entry: SignalAlertEntry) => void;
  onClearAlertLog: () => void;
  onOpenChart: (asset: AssetSymbol) => void;
  settings: PersonalAccountSettings;
  onUpdateSettings: (patch: Partial<PersonalAccountSettings>) => void;
  onAddTrade: (trade: JournalTrade) => void;
}

const POLL_OPTIONS: Array<{ label: string; ms: number }> = [
  { label: '30s', ms: 30000 },
  { label: '60s', ms: 60000 },
  { label: '120s', ms: 120000 },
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
  visible,
  notifications,
  onOpenFeed,
  alertLog,
  onRecordAlert,
  onClearAlertLog,
  onOpenChart,
  settings,
  onUpdateSettings,
  onAddTrade,
}) => {
  const activeAsset: AssetSymbol = 'GC=F';
  const [selectedInterval, setSelectedInterval] = useState<string>('15m');
  const [pollMs, setPollMs] = useState<number>(60000);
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
  // The full scanner snapshot is shared by the UI and dispatch evaluator.
  const formulaState = useRef<Record<string, string>>({});
  const watchState = useRef('NONE');
  const {publish, report, test: testNotice} = notifications;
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
        report('market',{state:'available',at:scan.updatedAt,detail:'Delayed research'});
        const watch=collectResearchWatch(scan,watchState.current);
        watchState.current=watch.state;
        publish(watch.notices);
        setClock(Date.now());
        const audioCfg = audioSettingsRef.current;
        const potentiallyExecutable = scan.assets.some(a=>a.timeframes.some(c=>c.signal?.sourceType==='NINJATRADER_MCP' && c.signal?.marketStatus?.executionEligible===true));
        const calendar = potentiallyExecutable ? await fetchCalendar().catch(()=>null) : null;
        const batch = collectConfirmedAlerts(scan, formulaState.current, audioCfg.minDispatchScore, Date.now(), calendar);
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
          publish([{id:alert.id,kind:'confirmed',title:'Confirmed futures setup',message:`${alert.direction} · ${sig.interval} · ${alert.result.dispatchScore}/100. Verify broker price and risk rules before trading.`,source:'Verified futures data',createdAt:new Date().toISOString(),eventAt:sig.candleCloseAt||new Date().toISOString(),read:false}]);
          setLastTriggeredNotice(`Confirmed ${alert.direction} futures setup · ${sig.interval} · ${alert.result.dispatchScore}/100. Verify broker price before trading.`);
          if (audioCfg.enabled && !played) {
            playCustomAlertSound(alert.direction, audioCfg);
            played = true;
          }
        }
        if (played || batch.alerts.length) window.setTimeout(() => setLastTriggeredNotice(null), 8000);
      } catch (err: any) {
        setError('Market research data unavailable. Try refreshing.');
        report('market',{state:'unavailable'});
        setScanner(null); // Never show cached trade levels as current after a failed scan.
      } finally {
        busy.current = false;
        setIsLoading(false);
        setIsRefreshing(false);
      }
    },
    [onRecordAlert, report, publish]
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
    const ok = await playCustomAlertSound('BUY', audioSettings);
    setLastTriggeredNotice(ok ? 'Sound test played. No trade alert generated.' : 'Sound could not play on this device. On-screen notifications still work.');
    window.setTimeout(() => setLastTriggeredNotice(null), 5000);
  };

  const activeTone = liveSignal ? verdictTone(liveSignal.verdict) : verdictTone('NEUTRAL');
  const observed=liveSignal?.quoteObservedAt?Date.parse(liveSignal.quoteObservedAt):NaN;
  const quoteAge=Number.isFinite(observed)?Math.max(0,Math.floor((clock-observed)/60000)):null;
  const quoteStale=!!liveSignal&&(!liveSignal.marketStatus?.isSpotOpen||quoteAge===null||quoteAge>30);
  const rangeValid=!!liveSignal&&Number.isFinite(liveSignal.high24h)&&Number.isFinite(liveSignal.low24h)&&liveSignal.high24h>liveSignal.low24h&&liveSignal.price>=liveSignal.low24h&&liveSignal.price<=liveSignal.high24h;
  const rangePct=rangeValid?100*(liveSignal!.price-liveSignal!.low24h)/(liveSignal!.high24h-liveSignal!.low24h):null;
  const visibleBias=liveSignal?.verdict?.includes('BUY')?'Bullish':liveSignal?.verdict?.includes('SELL')?'Bearish':'Neutral';


  return (
    <div className="mx-auto w-full max-w-[1440px] min-w-0 space-y-4 p-3 sm:space-y-5 sm:p-6 lg:p-8">
      <div className="desk-heading flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <div className="mb-1.5 flex flex-wrap items-center gap-2 text-[11px] font-semibold text-gold-300"><span className="market-symbol">GC</span> COMEX GOLD <span className="text-slate-500">·</span><span className="desk-unit text-slate-400">USD/oz</span></div>
          <h1 className="font-display text-[28px] font-extrabold leading-tight tracking-tight sm:text-4xl">Gold market desk</h1>
          <p className="desk-subtitle mt-1 text-xs text-slate-400 sm:text-sm">Market overview, research &amp; upcoming catalysts</p>
        </div>
        <div className="desk-clock flex items-center gap-2 rounded-xl border border-white/10 bg-white/[0.03] px-3 py-2 text-xs text-slate-300">
          <Clock className="h-4 w-4 text-gold-300" />
          <span className="font-mono font-semibold tabular-nums">{new Date(clock).toLocaleTimeString('en-GB', { timeZone: 'Europe/Malta', hour: '2-digit', minute: '2-digit' })}</span>
          <span className="text-slate-400">Malta</span>
        </div>
      </div>

      <div role="tablist" aria-label="Market desk sections" className="market-tabs" onKeyDown={e => {
        if (!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End'].includes(e.key)) return;
        const buttons = Array.from(e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="tab"]'));
        const i = buttons.indexOf(document.activeElement as HTMLButtonElement);
        if (i < 0) return;
        e.preventDefault();
        const next = e.key === 'Home' ? 0 : e.key === 'End' ? buttons.length-1 : (i + (['ArrowLeft','ArrowUp'].includes(e.key) ? -1 : 1) + buttons.length) % buttons.length;
        buttons[next].focus(); buttons[next].click();
      }}>
        {([{id:'DISPATCH',label:'Analysis',icon:Activity},{id:'PRE_TRADE',label:'Pre-trade',icon:CheckCircle2},{id:'FUTURES',label:'Futures & feed',icon:Radio},{id:'NEWS',label:'News',icon:Bell},{id:'TIMESFM',label:'Forecast',icon:ChartNoAxesCombined},{id:'FACTORS',label:'Factors & log',icon:Layers}] as const).map(({id,label,icon:Icon}) =>
          <button key={id} role="tab" id={`desk-tab-${id}`} aria-controls={`desk-panel-${id}`} aria-label={label} aria-selected={activeTab === id} tabIndex={activeTab === id ? 0 : -1} onClick={() => setActiveTab(id)}>
            <Icon /><span>{label}{id === 'NEWS' && newsSummary && newsSummary.highImpactCount > 0 ? ` · ${newsSummary.highImpactCount}` : id === 'FACTORS' && alertLog.length > 0 ? ` · ${alertLog.length}` : ''}</span>
          </button>)}
      </div>

      {activeTab === 'DISPATCH' && notifications.unread>0 && <button type="button" onClick={notifications.openInbox} className="mobile-alert-strip">
        <Bell className="h-4 w-4 shrink-0 text-gold-300"/><span className="min-w-0 flex-1 text-left"><span className="block text-xs font-semibold text-gold-300">{notifications.unread} unread notification{notifications.unread===1?'':'s'}</span><span className="block truncate text-[11px] text-slate-300">{notifications.items.find(a=>!a.read)?.title}</span></span><ArrowUpRight className="h-4 w-4 shrink-0 text-gold-300"/>
      </button>}
      <div className={activeTab === 'DISPATCH' ? 'desk-overview-grid' : 'hidden'}>
        <section className="market-summary quote-card overflow-hidden rounded-2xl">
          <div className="quote-card-content p-4 sm:p-6">
            <div className="flex items-start justify-between gap-3">
              <div><p className="text-xs font-semibold text-slate-400">Gold continuous futures</p><p className="mt-1 text-xs text-slate-500">GC=F · COMEX</p></div>
              <button type="button" onClick={onOpenFeed} aria-label="Open market feed" className="feed-pill hover:bg-gold-500/15"><span className={'status-dot '+(quoteStale||error?'unavailable':'paused')}/>{error?'Unavailable':quoteStale?'Stale / closed':liveSignal?'Delayed':isLoading?'Loading':'Offline'}</button>
            </div>
            <div className="my-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <span className="font-display text-[clamp(2.5rem,5vw,4.6rem)] font-extrabold leading-none tracking-[-.045em] tabular-nums text-slate-50">{liveSignal?'$'+fmtPrice(liveSignal.price):'—'}</span>
              {liveSignal&&<span className={`quote-change ${liveSignal.changePct24h>=0?'up':'down'}`}>{liveSignal.changePct24h>=0?<ArrowUpRight className="h-4 w-4"/>:<ArrowDownRight className="h-4 w-4"/>}{liveSignal.changePct24h>=0?'+':''}{liveSignal.changePct24h.toFixed(2)}% <span className="font-sans text-[11px] opacity-80">24h</span></span>}
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-1 text-[11px] leading-relaxed text-slate-400">
              <span>{liveSignal?.quoteObservedAt?`Quote · ${new Date(liveSignal.quoteObservedAt).toLocaleString('en-GB',{timeZone:'Europe/Malta'})} Malta`:'No verified quote available'}</span>
              {quoteAge!==null&&<span className={quoteStale?'text-amber-300':'text-slate-400'}>{quoteAge}m old</span>}
            </div>
            <div className="mt-5">
              <div className="mb-2 flex items-center justify-between gap-2"><h2 className="text-xs font-semibold text-slate-300">24h price range</h2>{rangePct!==null&&<span className="text-[11px] text-slate-400">{Math.round(rangePct)}% from low</span>}</div>
              <div className="price-range" aria-label="24-hour price range">
                {rangePct!==null&&<span className="price-range-marker" style={{left:`${rangePct}%`}}/>}
              </div>
              <div className="mt-2 flex justify-between text-xs text-slate-400"><div>Low <strong className="ml-1 font-mono text-slate-200">{liveSignal?'$'+fmtPrice(liveSignal.low24h):'—'}</strong></div><div>High <strong className="ml-1 font-mono text-slate-200">{liveSignal?'$'+fmtPrice(liveSignal.high24h):'—'}</strong></div></div>
            </div>
            <div className="mt-5 grid grid-cols-2 gap-3 border-t border-white/[.08] pt-4">
              {[{label:'US Dollar · DXY',value:liveSignal?.macro?.dxy?.price?.toFixed(2)??'—',stale:liveSignal?.macro?.dxy?.isStale},{label:'US 10Y yield',value:liveSignal?.macro?.us10y?liveSignal.macro.us10y.price.toFixed(2)+'%':'—',stale:liveSignal?.macro?.us10y?.isStale}].map(m=><div key={m.label} className="macro-tile"><div className="text-[11px] text-slate-400">{m.label}{m.stale&&<span className="text-amber-300"> · stale</span>}</div><div className="mt-1 font-mono text-xl font-bold text-slate-100 tabular-nums">{m.value}</div></div>)}
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button onClick={()=>onOpenChart(activeAsset)} className="primary-btn"><LineChart className="h-4 w-4"/> Open chart</button>
              <button onClick={()=>refreshAll(activeAsset,selectedInterval,false)} disabled={isLoading||isRefreshing} className="secondary-btn"><RefreshCw className={`h-4 w-4 ${isLoading||isRefreshing?'animate-spin':''}`}/>{isLoading||isRefreshing?'Scanning…':'Refresh analysis'}</button>
            </div>
          </div>
        </section>
        <div className="desk-side-stack">
          <NotificationPreview center={notifications}/>
          <section className="readiness-card rounded-2xl p-4 sm:p-5">
            <div className="flex items-center justify-between gap-3"><h2 className="font-display text-sm font-bold">Trade readiness</h2><span className="feed-pill">{liveSignal?.interval??selectedInterval}</span></div>
            <div className="mt-3 flex items-center gap-3"><span className="notice-icon notice-amber"><ShieldAlert className="h-5 w-5"/></span><div><h3 className="font-display text-lg font-bold text-amber-200">Research only · trade alerts blocked</h3><p className="mt-0.5 text-xs text-slate-400">Requires verified executable quotes, validated strategy and confirmed account rules</p></div></div>
            <div className="mt-4 grid grid-cols-2 gap-3">
              <div className="macro-tile"><div className="text-[11px] text-slate-400">Technical bias</div><div className={`mt-1 font-semibold ${activeTone.text}`}>{liveSignal?visibleBias:'—'}</div></div>
              <div className="macro-tile"><div className="text-[11px] text-slate-400">Formula score</div><div className="mt-1 font-mono font-bold">{formulaResult?`${formulaResult.dispatchScore}/100`:'—'}</div></div>
            </div>
            <button onClick={()=>{setActiveTab('PRE_TRADE');document.getElementById('desk-tab-PRE_TRADE')?.scrollIntoView({block:'nearest'});}} className="mt-3 flex w-full items-center justify-between gap-2 rounded-lg border border-gold-500/30 bg-gold-500/[0.08] px-3 py-3 text-xs font-semibold text-gold-300 hover:bg-gold-500/15"><span className="flex items-center gap-2"><CheckCircle2 className="h-4 w-4"/> Pre-trade checklist</span><ArrowUpRight className="h-4 w-4"/></button>
          </section>
        </div>
      </div>
      <div className={activeTab === 'DISPATCH' || activeTab === 'NEWS' ? '' : 'hidden'}>
      <EconomicCalendarPanel compact soundEnabled={audioSettings.enabled && audioSettings.newsAlertsEnabled} noticesEnabled={audioSettings.newsAlertsEnabled} onNotices={publish} onMonitorStatus={status=>report('calendar',status)} />
      </div>

      <div className={activeTab === 'DISPATCH' ? 'space-y-4' : 'hidden'}>
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/[0.08] bg-surface p-2.5">
        <label className="flex min-h-10 items-center gap-2 rounded-lg border border-white/10 px-2.5 text-xs text-slate-300">
          <Clock className="h-3.5 w-3.5 shrink-0 text-slate-400" />
          <span className="sr-only">Scan interval</span>
          <select aria-label="Scan interval" value={pollMs} onChange={(e) => setPollMs(Number(e.target.value))} className="bg-transparent font-medium text-slate-200">
            {POLL_OPTIONS.map(opt => <option key={opt.ms} value={opt.ms}>{opt.ms ? `Auto ${opt.label}` : 'Manual'}</option>)}
          </select>
        </label>
        <button onClick={() => { unlockAudioContext(); handleUpdateAudioSettings({ ...audioSettings, enabled: !audioSettings.enabled }); }}
          aria-pressed={audioSettings.enabled} className={`inline-flex min-h-10 items-center gap-1.5 rounded-lg border px-3 text-xs font-semibold ${audioSettings.enabled ? 'border-gold-500/30 bg-gold-500/10 text-gold-300' : 'border-white/10 text-slate-300'}`}>
          {audioSettings.enabled ? <Volume2 className="h-4 w-4" /> : <VolumeX className="h-4 w-4" />} Sound {audioSettings.enabled ? 'on' : 'off'}
        </button>
        <button onClick={() => setShowSoundSettings(p => !p)} aria-expanded={showSoundSettings}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-lg border border-white/10 px-3 text-xs font-semibold text-slate-300 hover:bg-white/[0.05]"><SlidersHorizontal className="h-4 w-4" /> Sound</button>
        <button onClick={handleTestAlert} title="Test only, no trade alert generated" className="inline-flex min-h-10 items-center gap-1.5 rounded-lg px-2 text-xs font-semibold text-gold-300 hover:bg-white/[0.05]"><Volume2 className="h-4 w-4" /> Test sound</button>
        <button type="button" onClick={testNotice} className="secondary-btn"><Bell className="h-4 w-4"/> Test notification</button>
        <span className="ml-auto hidden text-[11px] text-slate-400 lg:inline">{scanner?.updatedAt ? `Last scan ${new Date(scanner.updatedAt).toLocaleTimeString('en-GB', {timeZone:'Europe/Malta'})} Malta` : 'Not yet synced'}</span>
      </div>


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
        (liveSignal.marketStatus.executionEligible !== true || !liveSignal.marketStatus.isSpotOpen || liveSignal.marketStatus.isMacroStale) && (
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
                <span>Provider quote: {liveSignal.quoteObservedAt ? new Date(liveSignal.quoteObservedAt).toLocaleString('en-GB', {timeZone:'Europe/Malta'}) + ' Malta' : 'unavailable'} · age {liveSignal.marketStatus.quoteDelaySeconds ?? '—'}s at retrieval</span>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-amber-100/80">
              {liveSignal.marketStatus.note} Stale DXY / US 10Y feeds are excluded from the confluence
              score (Factor 7 set to 0).
            </p>
          </div>
        )}

      </div>

      <div className={activeTab === 'DISPATCH' || activeTab === 'PRE_TRADE' ? '' : 'hidden'}>
      {/* Compact timeframe cards replace the horizontally scrolling scanner table. */}
      <section className="rounded-xl border border-white/[0.08] bg-surface p-3 sm:p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-display text-sm font-bold text-slate-100">Timeframe alignment</h2>
          <span className="text-[11px] text-slate-400">Select a candle interval</span>
        </div>
        <div className="timeframe-grid">
          {['5m', '15m', '1h', '4h', '1d'].map(key => {
            const cell = scanner?.assets?.find(row => row.asset === activeAsset)?.timeframes.find(t => t.intervalKey === key);
            const tone = verdictTone(cell?.verdict ?? 'NEUTRAL');
            return <button key={key} type="button" onClick={() => handleSelectCell(activeAsset, key)} aria-pressed={selectedInterval === key}
              className={`flex min-w-0 flex-col items-center justify-center gap-1 rounded-lg border px-1 py-2 text-center ${tone.bg} ${selectedInterval === key ? 'border-gold-400 ring-1 ring-gold-400/40' : tone.border}`}>
              <span className="font-mono text-xs font-bold uppercase text-slate-100">{key}</span>
              <span className={`text-[9px] font-bold leading-tight sm:text-[11px] ${tone.text}`}>{cell?.verdict ?? '—'}</span>
              <span className="font-mono text-[10px] text-slate-400">{cell ? (cell.score > 0 ? '+' : '') + cell.score : 'No data'}</span>
            </button>;
          })}
        </div>
      </section>

      </div>

      {/* Tab 1: Signal & Formula Dispatch */}
      <div id="desk-panel-DISPATCH" role="tabpanel" aria-labelledby="desk-tab-DISPATCH" className={activeTab === 'DISPATCH' ? 'work-panel space-y-4 sm:space-y-6' : 'hidden'}>
      {!liveSignal && <div role="status" className="rounded-xl border border-white/[0.08] bg-surface p-5 text-center sm:p-8"><Activity className="mx-auto mb-3 h-7 w-7 text-slate-500" /><h2 className="font-display text-base font-bold text-slate-200">{isLoading ? 'Analyzing gold futures' : 'Analysis unavailable'}</h2><p className="mx-auto mt-2 max-w-md text-sm text-slate-400">{isLoading ? 'Waiting for the market data provider.' : 'No data for this interval. Try refreshing or choosing another timeframe.'}</p></div>}
      {/* Active Signal Detail + Levels */}
      {liveSignal && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <section className="space-y-6 rounded-xl border border-white/[0.08] bg-[#11161d] p-6 lg:col-span-7">
            <div className="flex flex-wrap items-start justify-between gap-4 border-b border-white/[0.08] pb-5">
              <div>
                <div className="text-xs text-slate-400">
                  {liveSignal.symbolLabel} · {liveSignal.interval} · {liveSignal.regime} Regime
                </div>
                <h2 className="mt-1 font-display text-lg font-bold text-slate-100">Technical analysis</h2>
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
                <span>SELL −100</span>
                <span>0</span>
                <span>BUY +100</span>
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
                  <div className="text-xs text-slate-500">Gold macro overlay</div>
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
                onClick={() => { setActiveTab('PRE_TRADE'); document.getElementById('desk-tab-PRE_TRADE')?.scrollIntoView({block:'nearest'}); }}
                className="inline-flex items-center gap-2 rounded-lg bg-gold-500 px-4 py-2.5 text-xs font-semibold text-[#0b0e12] transition-colors hover:bg-gold-400 whitespace-nowrap"
              >
                <CheckCircle2 className="h-3.5 w-3.5" />
                Open Pre-Trade Desk
              </button>
              <button
                onClick={() => { setActiveTab('PRE_TRADE'); document.getElementById('desk-tab-PRE_TRADE')?.scrollIntoView({block:'nearest'}); }}
                className="inline-flex items-center gap-2 rounded-lg border border-white/[0.12] bg-white/[0.04] px-4 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-white/[0.08] whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed"
              >
                <Calculator className="h-3.5 w-3.5" />
                Futures Risk Estimate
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
                  Indicative Futures Levels ({liveSignal.direction})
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

          {/* Formula gates: status and rationale remain visible without horizontal scrolling. */}
          <div className="grid gap-2 sm:grid-cols-2">
            {formulaResult.gates.map(gate => (
              <article key={gate.id} className="min-w-0 rounded-lg border border-white/[0.08] bg-canvas p-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 font-semibold text-sm text-slate-100">{gate.name}{gate.isHardGate && <span className="ml-1.5 text-[10px] font-medium text-slate-400">Required</span>}</div>
                  <span className={`rounded px-2 py-1 font-mono text-[10px] font-bold ${gate.status === 'PASS' ? 'bg-emerald-500/10 text-emerald-300' : gate.status === 'WARN' ? 'bg-amber-500/10 text-amber-300' : 'bg-red-500/10 text-red-300'}`}>{gate.status}</span>
                </div>
                <div className="mt-2 flex flex-wrap items-start justify-between gap-2 text-xs">
                  <div className="min-w-0 break-words font-mono text-slate-300">{gate.reading}</div>
                  <span className="shrink-0 font-mono font-semibold text-gold-300">{gate.score}/{gate.maxScore}</span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-slate-400">{gate.detail}</p>
              </article>
            ))}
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
                  Formatted Research Status (Telegram / WhatsApp / Discord)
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
      <div id="desk-panel-PRE_TRADE" role="tabpanel" aria-labelledby="desk-tab-PRE_TRADE" className={activeTab === 'PRE_TRADE' ? 'work-panel space-y-4' : 'hidden'}>
        {visible && activeTab === 'PRE_TRADE' && (
          <PreTradeDeskPanel
            liveSignal={liveSignal}
            formulaResult={formulaResult}
            selectedInterval={selectedInterval}
            settings={settings}
            onUpdateSettings={onUpdateSettings}
            onLogTrade={onAddTrade}
          />
        )}
      </div>

      {/* Tab 3: Live COMEX Gold Futures & NinjaTrader MCP Stream */}
      <div id="desk-panel-FUTURES" role="tabpanel" aria-labelledby="desk-tab-FUTURES" className={activeTab === 'FUTURES' ? 'work-panel space-y-4 sm:space-y-6' : 'hidden'}>
        {visible && activeTab === 'FUTURES' && <FuturesDecisionPanel
          scanner={scanner} scannerLoading={isLoading || isRefreshing} scannerError={error}
          onRefreshScanner={()=>void refreshAll(activeAsset,selectedInterval)}
          selectedInterval={selectedInterval}
          onSelectInterval={setSelectedInterval}
          onSendFuturesToCalculator={() => setActiveTab('PRE_TRADE')}
          onOpenChart={onOpenChart}
        />}
      </div>

      {/* Tab 3: Live Gold News Alerts (kept mounted so 2m polling & audio chimes stay active) */}
      <div id="desk-panel-NEWS" role="tabpanel" aria-labelledby="desk-tab-NEWS" className={activeTab === 'NEWS' ? 'work-panel space-y-4 sm:space-y-6' : 'hidden'}>
        <LiveNewsAlertsPanel
          soundEnabled={audioSettings.enabled && audioSettings.newsAlertsEnabled}
          onSummaryChange={setNewsSummary}
          noticesEnabled={audioSettings.newsAlertsEnabled}
          onNotices={publish}
          onMonitorStatus={status=>report('news',status)}
        />
      </div>

      {/* Tab 3: TimesFM 2.5 Foundation-Model Forecast (Boyapati13/timesfm) */}
      <div id="desk-panel-TIMESFM" role="tabpanel" aria-labelledby="desk-tab-TIMESFM" className={activeTab === 'TIMESFM' ? 'work-panel space-y-4 sm:space-y-6' : 'hidden'}>
        {visible && activeTab === 'TIMESFM' && <><TimesFmPanel liveSignal={liveSignal}/>
        <TimesFmAuditPanel />
        <TimesFmBacktestSection /></>}
      </div>

      {/* Tab 4: Factor Breakdown & Alert Log */}
      <div id="desk-panel-FACTORS" role="tabpanel" aria-labelledby="desk-tab-FACTORS" className={activeTab === 'FACTORS' ? 'work-panel space-y-4 sm:space-y-6' : 'hidden'}>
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
              Verified setups only. High-impact news, calendar reminders and delayed research watches are in Notifications.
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
              Confirmed trading alerts are blocked until a verified real-time fixed-expiry feed and all strategy gates are available. News and research notifications remain separate.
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
                        COMEX GC=F · {entry.interval}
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

