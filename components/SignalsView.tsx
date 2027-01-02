import React, { useCallback, useEffect, useState } from 'react';
import { Activity, Radio, RefreshCw, Volume2, VolumeX } from 'lucide-react';
import { fetchParallelDesk } from '../services/signalService';
import {
  AlertSoundSettings,
  loadAlertSoundSettings,
  saveAlertSoundSettings,
  unlockAudioContext,
} from '../utils/alertAudio';
import FuturesDecisionPanel from './FuturesDecisionPanel';
import type { NotificationCenterState } from '../hooks/useNotificationCenter';
import type { JournalTrade, LiveSignal, PersonalAccountSettings, SignalAlertEntry } from '../types';

type DeskTab = 'DECISION' | 'CONTRACT';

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
  name, code, unit, signal, error,
}: {
  name: string;
  code: string;
  unit: string;
  signal: LiveSignal | null;
  error: string | null;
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

const SignalsView: React.FC<SignalsViewProps> = ({ visible, notifications, settings, onUpdateSettings }) => {
  const [tab, setTab] = useState<DeskTab>('DECISION');
  const [gold, setGold] = useState<LiveSignal | null>(null);
  const [nasdaq, setNasdaq] = useState<LiveSignal | null>(null);
  const [goldError, setGoldError] = useState<string | null>(null);
  const [nasdaqError, setNasdaqError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [sound, setSound] = useState<boolean>(() => settings.alertsEnabled && loadAlertSoundSettings().enabled);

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
          <p className="desk-kicker">GC and NQ · one rule · two orders</p>
          <h1>Parallel desk</h1>
        </div>
        <button type="button" className="desk-refresh" onClick={() => void refresh()} disabled={loading}>
          <RefreshCw className={loading ? 'spin' : ''} aria-hidden="true" />
          {loading ? 'Checking' : 'Refresh'}
        </button>
      </header>

      <div className="desk-tabs" role="tablist" aria-label="Desk">
        <button type="button" role="tab" aria-selected={tab === 'DECISION'} onClick={() => setTab('DECISION')}>
          <Activity aria-hidden="true" /> Decision
        </button>
        <button type="button" role="tab" aria-selected={tab === 'CONTRACT'} onClick={() => setTab('CONTRACT')}>
          <Radio aria-hidden="true" /> Contract
        </button>
      </div>

      {tab === 'DECISION' ? (
        <>
          <div className="book-grid">
            <Book name="Gold" code="GC=F" unit="MGC $10 · GC $100 a point" signal={gold} error={goldError} />
            <Book name="Nasdaq" code="NQ=F" unit="MNQ $2 · NQ $20 a point" signal={nasdaq} error={nasdaqError} />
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
        visible && (
          <FuturesDecisionPanel
            scanner={null}
            scannerLoading={loading}
            scannerError={goldError}
            onRefreshScanner={() => void refresh()}
            selectedInterval="1d"
            onSelectInterval={() => undefined}
            onSendFuturesToCalculator={() => setTab('DECISION')}
            onOpenChart={() => undefined}
          />
        )
      )}
    </div>
  );
};

export default SignalsView;
