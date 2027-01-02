import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Activity, Newspaper, Radio, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { fetchLiveBooks, fetchParallelDesk, fetchNinjaTraderAuthUrl, openDeviceBrowser, watchNinjaTraderReturn, type LiveBookQuote, type LiveBooks } from '../services/signalService';
import { beginDeviceSignIn, finishDeviceSignIn, signInFailure } from '../services/deviceOAuth.js';
import {
  AlertSoundSettings,
  loadAlertSoundSettings,
  saveAlertSoundSettings,
  unlockAudioContext,
} from '../utils/alertAudio';
import type { NotificationCenterState } from '../hooks/useNotificationCenter';
import LiveNewsAlertsPanel from './LiveNewsAlertsPanel';
import type { JournalTrade, LiveSignal, PersonalAccountSettings, SignalAlertEntry } from '../types';

type DeskTab = 'DECISION' | 'CONTRACT' | 'NEWS';

interface SignalsViewProps {
  visible: boolean;
  notifications: NotificationCenterState;
  alertLog: SignalAlertEntry[];
  onRecordAlert: (entry: SignalAlertEntry) => void;
  onClearAlertLog: () => void;
  settings: PersonalAccountSettings;
  onUpdateSettings: (patch: Partial<PersonalAccountSettings>) => void;
  onAddTrade: (trade: JournalTrade) => void;
}

function money(value: number | undefined) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  return value.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function Book({
  name, code, unit, signal, error, live,
}: {
  name: string;
  code: string;
  unit: string;
  signal: LiveSignal | null;
  error: string | null;
  live: LiveBookQuote | null;
}) {
  const verdict = signal?.verdict ?? (error ? 'UNAVAILABLE' : 'LOADING');
  const sell = verdict.includes('SELL');
  const buy = verdict.includes('BUY');
  return (
    <article className={`book${sell ? ' book-sell' : ''}${buy ? ' book-buy' : ''}`}>
      <header className="book-head">
        <div>
          <p className="book-kicker">{code}</p>
          <h2>{name}</h2>
        </div>
        <p className={`book-verdict${sell ? ' is-sell' : ''}${buy ? ' is-buy' : ''}`}>{verdict}</p>
      </header>
      <p className="book-close">{signal ? money(signal.candleClose ?? signal.price) : '—'}</p>
      <p className="book-meta">
        {signal ? `Finished daily close. The quote ${money(signal.price)} is not the order.` : error || 'Waiting for the daily bar.'}
      </p>
      <p className="book-live">
        {live?.last ? `${live.symbol} live ${money(live.last)} · bid ${money(live.bid ?? undefined)} · ask ${money(live.ask ?? undefined)}` : 'Live contract not linked'}
      </p>
      <p className="book-rule">{signal?.matchedStrategy || 'Close through the prior 20-day high or low, with the 20/50 trend.'}</p>
      {signal && (buy || sell) ? (
        <dl className="book-levels">
          <div><dt>Stop</dt><dd>{money(signal.levels.stopLoss)}</dd></div>
          <div><dt>Target 2R</dt><dd>{money(signal.levels.tp1)}</dd></div>
          <div><dt>Full contract</dt><dd>{signal.contractRisk ? `$${money(signal.contractRisk.gcStopRiskUsd)}` : '—'}</dd></div>
        </dl>
      ) : (
        <p className="book-flat">No order on this market.</p>
      )}
      <p className="book-foot">{unit}. One position.</p>
    </article>
  );
}

function SignIn({ onDone }: { onDone: () => void }) {
  const onDevice = typeof window !== 'undefined' && Boolean((window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.());
  const [env, setEnv] = useState<'live' | 'demo'>('live');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { busyRef.current = busy; }, [busy]);

  useEffect(() => watchNinjaTraderReturn((url) => {
    const returned = new URL(url);
    const code = returned.searchParams.get('code') || '';
    const state = returned.searchParams.get('state') || '';
    if (!code || !state) {
      setBusy(false);
      setError(signInFailure(returned.searchParams.get('error') || ''));
      return;
    }
    void finishDeviceSignIn(code, state).then(() => onDone()).catch((err: Error) => setError(err.message || 'Sign-in did not finish.')).finally(() => setBusy(false));
  }), [onDone]);

  useEffect(() => {
    let left = false;
    const resume = () => {
      if (!left || !busyRef.current) { left = false; return; }
      left = false;
      setBusy(false);
      setError((current) => current || signInFailure('access_denied'));
    };
    const onVis = () => {
      if (document.visibilityState === 'hidden') left = true;
      if (document.visibilityState === 'visible') resume();
    };
    document.addEventListener('visibilitychange', onVis);
    const App = (window as unknown as { Capacitor?: { registerPlugin?: (name: string) => { addListener?: (event: string, cb: (state: { isActive?: boolean }) => void) => Promise<{ remove?: () => void }> } } }).Capacitor?.registerPlugin?.('App');
    let remove = () => undefined;
    void App?.addListener?.('appStateChange', (state) => {
      if (!state?.isActive) left = true;
      else resume();
    }).then((handle) => { remove = () => handle?.remove?.(); });
    return () => { document.removeEventListener('visibilitychange', onVis); remove(); };
  }, []);

  const signIn = async () => {
    setError(null);
    setBusy(true);
    if (onDevice) {
      try {
        openDeviceBrowser(await beginDeviceSignIn(env));
      } catch (err) {
        setBusy(false);
        setError(err instanceof Error ? err.message : 'Sign-in could not start.');
      }
      return;
    }
    const popup = window.open('about:blank', 'ninjatrader_oauth', 'width=580,height=720');
    if (!popup) {
      setBusy(false);
      setError('Allow the sign-in window.');
      return;
    }
    popup.document.body.textContent = 'Opening NinjaTrader sign-in…';
    try {
      const auth = await fetchNinjaTraderAuthUrl(env);
      if (auth.error || !auth.url) throw new Error(auth.error || 'Sign-in could not start.');
      const url = new URL(auth.url);
      if (url.origin !== 'https://web.ninjatrader.com' || url.searchParams.get('env') !== env) throw new Error('Unexpected sign-in page.');
      popup.location.href = url.href;
      const timer = window.setInterval(() => {
        if (!popup.closed) return;
        window.clearInterval(timer);
        setBusy(false);
        onDone();
      }, 500);
    } catch (err) {
      popup.close();
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Sign-in could not start.');
    }
  };

  return (
    <section className="sign-in" aria-label="Sign in">
      <div>
        <h2>Sign in</h2>
        <p>Opens NinjaTrader. Quotes only. This app does not send an order.</p>
      </div>
      <div className="sign-in-row">
        <button type="button" aria-pressed={env === 'live'} onClick={() => setEnv('live')}>Live</button>
        <button type="button" aria-pressed={env === 'demo'} onClick={() => setEnv('demo')}>Demo</button>
        <button type="button" className="sign-in-go" onClick={() => { if (busy) { setBusy(false); return; } void signIn(); }}>{busy ? 'Waiting' : 'Sign in'}</button>
      </div>
      {error && <p className="sign-in-error">{error}</p>}
    </section>
  );
}

const SignalsView: React.FC<SignalsViewProps> = ({ visible, notifications, settings, onUpdateSettings }) => {
  const [tab, setTab] = useState<DeskTab>('DECISION');
  const [gold, setGold] = useState<LiveSignal | null>(null);
  const [nasdaq, setNasdaq] = useState<LiveSignal | null>(null);
  const [goldError, setGoldError] = useState<string | null>(null);
  const [nasdaqError, setNasdaqError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sound, setSound] = useState<boolean>(() => settings.alertsEnabled && loadAlertSoundSettings().enabled);
  const [live, setLive] = useState<LiveBooks>({ linked: false, books: { gold: null, nasdaq: null } });

  const refresh = useCallback(async () => {
    setLoading(true);
    const desk = await fetchParallelDesk();
    setGold(desk.gold);
    setNasdaq(desk.nasdaq);
    setGoldError(desk.goldError);
    setNasdaqError(desk.nasdaqError);
    setLoading(false);
  }, []);

  useEffect(() => {
    void refresh();
    const id = window.setInterval(() => void refresh(), 60_000);
    return () => window.clearInterval(id);
  }, [refresh]);

  useEffect(() => {
    if (!visible) return undefined;
    let stop = false;
    let timer = 0;
    const tick = async () => {
      const next = await fetchLiveBooks();
      if (stop) return;
      setLive(next);
      timer = window.setTimeout(tick, next.linked ? 5_000 : 20_000);
    };
    void tick();
    return () => { stop = true; window.clearTimeout(timer); };
  }, [visible]);

  const toggleSound = () => {
    unlockAudioContext();
    const next = !sound;
    const saved: AlertSoundSettings = { ...loadAlertSoundSettings(), enabled: next, newsAlertsEnabled: settings.newsAlertsEnabled, minDispatchScore: settings.minDispatchScore };
    setSound(next);
    saveAlertSoundSettings(saved);
    onUpdateSettings({ alertsEnabled: next });
  };

  return (
    <div className="desk">
      <header className="desk-top">
        <div>
          <p className="desk-kicker">{live.linked ? `Linked · ${live.environment === 'live' ? 'Live account' : 'Demo account'}` : 'Not linked'}</p>
          <h1>Parallel desk</h1>
        </div>
        <button type="button" className="desk-refresh" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? 'spin' : ''} aria-hidden="true" />
          {loading ? 'Checking' : 'Refresh'}
        </button>
      </header>

      {!live.linked && <SignIn onDone={() => { void refresh(); }} />}

      <div className="desk-tabs" role="tablist" aria-label="Desk">
        <button type="button" role="tab" aria-selected={tab === 'DECISION'} onClick={() => setTab('DECISION')}>
          <Activity aria-hidden="true" /> Decision
        </button>
        <button type="button" role="tab" aria-selected={tab === 'CONTRACT'} onClick={() => setTab('CONTRACT')}>
          <Radio aria-hidden="true" /> Contract
        </button>
        <button type="button" role="tab" aria-selected={tab === 'NEWS'} onClick={() => setTab('NEWS')}>
          <Newspaper aria-hidden="true" /> News
        </button>
      </div>

      {tab === 'DECISION' ? (
        <>
          <div className="book-grid">
            <Book name="Gold" code="GC=F" unit="MGC $10 · GC $100 a point" signal={gold} error={goldError} live={live.books.gold} />
            <Book name="Nasdaq" code="NQ=F" unit="MNQ $2 · NQ $20 a point" signal={nasdaq} error={nasdaqError} live={live.books.nasdaq} />
          </div>
          <div className="desk-actions">
            <button type="button" onClick={toggleSound} aria-pressed={sound}>
              {sound ? <Volume2 aria-hidden="true" /> : <VolumeX aria-hidden="true" />}
              Sound {sound ? 'on' : 'off'}
            </button>
            {notifications.unread > 0 && (
              <button type="button" onClick={notifications.openInbox}>{notifications.unread} unread</button>
            )}
          </div>
          <p className="desk-note">Each market is decided from its own finished daily bar. You place the orders. This screen does not send them.</p>
        </>
      ) : (
        <p className="desk-note">{live.linked ? `Linked. Gold ${live.books.gold?.symbol ?? '—'} · Nasdaq ${live.books.nasdaq?.symbol ?? '—'}.` : 'There is one Sign in button. It is above. This screen does not have a second login.'}</p>
      )}
      <div hidden={tab !== 'NEWS'}>
        <LiveNewsAlertsPanel
          soundEnabled={sound && settings.newsAlertsEnabled}
          noticesEnabled={settings.newsAlertsEnabled}
          onNotices={notifications.publish}
          onMonitorStatus={(status) => notifications.report('news', status)}
        />
      </div>
    </div>
  );
};

export default SignalsView;
