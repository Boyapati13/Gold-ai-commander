import React from 'react';
import { Play, RotateCcw, SlidersHorizontal, Volume2, VolumeX, X } from 'lucide-react';
import {
  AlertSoundPreset,
  AlertSoundSettings,
  AlertWaveform,
  DEFAULT_ALERT_SOUND_SETTINGS,
  SOUND_PRESET_OPTIONS,
  WAVEFORM_OPTIONS,
  playCustomAlertSound,
  unlockAudioContext,
} from '../utils/alertAudio';

interface AlertSoundSettingsPanelProps {
  settings: AlertSoundSettings;
  onChange: (next: AlertSoundSettings) => void;
  onClose: () => void;
}

const AlertSoundSettingsPanel: React.FC<AlertSoundSettingsPanelProps> = ({
  settings,
  onChange,
  onClose,
}) => {
  const [audioStatus, setAudioStatus] = React.useState<{
    tone: 'ok' | 'warn';
    text: string;
  } | null>(null);

  const update = <K extends keyof AlertSoundSettings>(key: K, value: AlertSoundSettings[K]) => {
    onChange({ ...settings, [key]: value });
  };

  const handleTest = async (direction: 'BUY' | 'SELL', preset?: AlertSoundPreset) => {
    await unlockAudioContext();
    const ok = await playCustomAlertSound(direction, settings, preset);
    if (ok) {
      setAudioStatus({
        tone: 'ok',
        text: `Playing ${direction} alert (${Math.round(settings.volume * 100)}% volume). Check phone media volume if quiet.`,
      });
    } else {
      setAudioStatus({
        tone: 'warn',
        text: 'Audio blocked by browser/device. Tap once on the page, disable silent mode, and try again.',
      });
    }
    window.setTimeout(() => setAudioStatus(null), 4000);
  };

  return (
    <section className="rounded-xl border border-gold-500/25 bg-[#11161d] p-5 space-y-5">
      {audioStatus && (
        <div
          className={`rounded-lg border px-3.5 py-2 text-xs font-medium ${
            audioStatus.tone === 'ok'
              ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-300'
              : 'border-amber-500/35 bg-amber-500/10 text-amber-300'
          }`}
        >
          {audioStatus.text}
        </div>
      )}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.08] pb-3.5">
        <div className="flex items-center gap-2">
          <SlidersHorizontal className="h-4 w-4 text-gold-400" />
          <h2 className="font-display text-sm font-semibold text-slate-100">
            Web Audio Alert Settings (XAU/USD)
          </h2>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => onChange({ ...DEFAULT_ALERT_SOUND_SETTINGS, enabled: settings.enabled })}
            className="inline-flex items-center gap-1.5 rounded-lg border border-white/[0.1] px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:bg-white/[0.05]"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset
          </button>
          <button
            onClick={onClose}
            aria-label="Close sound settings"
            className="rounded-lg p-1.5 text-slate-400 hover:bg-white/[0.06] hover:text-slate-100"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Master Controls Row */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5 space-y-2">
          <div className="text-[11px] font-medium text-slate-400">Master Sound</div>
          <button
            onClick={() => {
              unlockAudioContext();
              update('enabled', !settings.enabled);
            }}
            className={`inline-flex w-full items-center justify-center gap-2 rounded-lg border px-3 py-2 text-xs font-semibold transition-colors ${
              settings.enabled
                ? 'border-gold-500/40 bg-gold-500/15 text-gold-300'
                : 'border-white/[0.1] bg-[#161c25] text-slate-300 hover:text-white'
            }`}
          >
            {settings.enabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
            {settings.enabled ? 'Alerts Enabled' : 'Alerts Muted'}
          </button>
        </div>

        <label className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5 space-y-2 block">
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Volume</span>
            <span className="font-mono text-slate-200 tabular-nums">
              {Math.round(settings.volume * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={5}
            max={100}
            step={5}
            value={Math.round(settings.volume * 100)}
            onChange={(e) => update('volume', Number(e.target.value) / 100)}
            className="w-full accent-amber-400"
          />
        </label>

        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5 space-y-2">
          <div className="text-[11px] font-medium text-slate-400">Waveform Tone</div>
          <div className="grid grid-cols-2 gap-1">
            {WAVEFORM_OPTIONS.map((w) => (
              <button
                key={w.id}
                onClick={() => update('waveform', w.id as AlertWaveform)}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors ${
                  settings.waveform === w.id
                    ? 'bg-white/[0.12] text-gold-300'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                {w.label}
              </button>
            ))}
          </div>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-3.5 space-y-2">
          <div className="text-[11px] font-medium text-slate-400">Repeat Chime</div>
          <div className="grid grid-cols-3 gap-1">
            {([1, 2, 3] as const).map((cnt) => (
              <button
                key={cnt}
                onClick={() => update('repeatCount', cnt)}
                className={`rounded px-2 py-1.5 font-mono text-xs font-medium transition-colors ${
                  settings.repeatCount === cnt
                    ? 'bg-white/[0.12] text-gold-300'
                    : 'text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                }`}
              >
                {cnt}×
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Formula Trigger Threshold */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4 space-y-3 lg:col-span-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <div className="text-xs font-semibold text-slate-100">
                Formula Trigger Rule
              </div>
              <div className="text-[11px] text-slate-400">
                High-conviction mode triggers only on 7-gate SEND SIGNAL with 0 hard blocks.
              </div>
            </div>
            <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
              <input
                type="checkbox"
                checked={settings.highConvictionOnly}
                onChange={(e) => update('highConvictionOnly', e.target.checked)}
                className="h-4 w-4 rounded accent-amber-400"
              />
              <span>High-Conviction Only</span>
            </label>
          </div>

          <label className="block space-y-1.5">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Minimum Formula Dispatch Score</span>
              <span className="font-mono font-semibold text-gold-300 tabular-nums">
                ≥ {settings.minDispatchScore} / 100
              </span>
            </div>
            <input
              type="range"
              min={50}
              max={95}
              step={5}
              value={settings.minDispatchScore}
              onChange={(e) => update('minDispatchScore', Number(e.target.value))}
              className="w-full accent-amber-400"
            />
          </label>
        </div>

        <div className="rounded-lg border border-white/[0.06] bg-[#0b0e12] p-4 flex flex-col justify-between gap-3 lg:col-span-6">
          <div>
            <div className="text-xs font-semibold text-slate-100">
              Breaking News Audio Chime
            </div>
            <p className="mt-1 text-[11px] text-slate-400">
              When enabled, also plays your custom BUY/SELL tone for brand-new HIGH-impact Fed, USD, or geopolitical Gold news alerts.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
            <input
              type="checkbox"
              checked={settings.newsAlertsEnabled}
              onChange={(e) => update('newsAlertsEnabled', e.target.checked)}
              className="h-4 w-4 rounded accent-amber-400"
            />
            <span>Play audio on HIGH-impact Gold news</span>
          </label>
        </div>
      </div>

      {/* BUY & SELL Sound Customizers */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {/* BUY Tone Card */}
        <div className="rounded-lg border border-emerald-500/20 bg-[#0b0e12] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-emerald-400">BUY Signal Alert Tone</span>
            <button
              onClick={() => handleTest('BUY')}
              className="inline-flex items-center gap-1.5 rounded-md border border-emerald-500/35 bg-emerald-500/10 px-3 py-1 text-xs font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/20"
            >
              <Play className="h-3 w-3" />
              Test BUY
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SOUND_PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                onClick={() => {
                  update('buyPreset', opt.id);
                  handleTest('BUY', opt.id);
                }}
                title={opt.desc}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  settings.buyPreset === opt.id
                    ? 'border-emerald-500/45 bg-emerald-500/15 text-emerald-200'
                    : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Base Pitch</span>
              <span className="font-mono text-slate-200 tabular-nums">
                {settings.buyPitchHz} Hz
              </span>
            </div>
            <input
              type="range"
              min={330}
              max={1046}
              step={10}
              value={settings.buyPitchHz}
              onChange={(e) => update('buyPitchHz', Number(e.target.value))}
              className="w-full accent-emerald-400"
            />
          </label>
        </div>

        {/* SELL Tone Card */}
        <div className="rounded-lg border border-red-500/20 bg-[#0b0e12] p-4 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-red-400">SELL Signal Alert Tone</span>
            <button
              onClick={() => handleTest('SELL')}
              className="inline-flex items-center gap-1.5 rounded-md border border-red-500/35 bg-red-500/10 px-3 py-1 text-xs font-semibold text-red-300 transition-colors hover:bg-red-500/20"
            >
              <Play className="h-3 w-3" />
              Test SELL
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {SOUND_PRESET_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                onClick={() => {
                  update('sellPreset', opt.id);
                  handleTest('SELL', opt.id);
                }}
                title={opt.desc}
                className={`rounded-md border px-2.5 py-1.5 text-xs font-medium transition-colors ${
                  settings.sellPreset === opt.id
                    ? 'border-red-500/45 bg-red-500/15 text-red-200'
                    : 'border-white/[0.08] text-slate-400 hover:text-slate-200'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <label className="block space-y-1">
            <div className="flex items-center justify-between text-[11px] text-slate-400">
              <span>Base Pitch</span>
              <span className="font-mono text-slate-200 tabular-nums">
                {settings.sellPitchHz} Hz
              </span>
            </div>
            <input
              type="range"
              min={196}
              max={659}
              step={10}
              value={settings.sellPitchHz}
              onChange={(e) => update('sellPitchHz', Number(e.target.value))}
              className="w-full accent-red-400"
            />
          </label>
        </div>
      </div>

      <p className="text-[11px] text-slate-500">
        All alert tones are synthesized locally via Web Audio API (no external audio files; works offline and in standalone Android APK). Click any preset or Test button to unlock audio playback.
      </p>
    </section>
  );
};

export default AlertSoundSettingsPanel;
