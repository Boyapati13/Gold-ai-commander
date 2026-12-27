export type AlertSoundPreset = 'chime' | 'bell' | 'synth' | 'pulse' | 'classic';
export type AlertWaveform = 'sine' | 'triangle' | 'sawtooth' | 'square';

export interface AlertSoundSettings {
  enabled: boolean;
  volume: number; // 0.05 to 1.0
  buyPreset: AlertSoundPreset;
  sellPreset: AlertSoundPreset;
  waveform: AlertWaveform;
  repeatCount: 1 | 2 | 3;
  buyPitchHz: number; // 330 to 1046
  sellPitchHz: number; // 196 to 659
  highConvictionOnly: boolean;
  minDispatchScore: number; // 50 to 95
  newsAlertsEnabled: boolean;
}

export const ALERT_SOUND_STORAGE_KEY = 'aurum_gold_audio_settings_v1';

export const DEFAULT_ALERT_SOUND_SETTINGS: AlertSoundSettings = {
  enabled: false,
  volume: 0.6,
  buyPreset: 'chime',
  sellPreset: 'bell',
  waveform: 'sine',
  repeatCount: 1,
  buyPitchHz: 659, // E5
  sellPitchHz: 392, // G4
  highConvictionOnly: true,
  minDispatchScore: 70,
  newsAlertsEnabled: true,
};

export const SOUND_PRESET_OPTIONS: Array<{
  id: AlertSoundPreset;
  label: string;
  desc: string;
}> = [
  { id: 'chime', label: 'Chime', desc: 'Clean 2-note interval' },
  { id: 'bell', label: 'Bell', desc: 'Resonant desk bell' },
  { id: 'synth', label: 'Arpeggio', desc: '3-note chord sweep' },
  { id: 'pulse', label: 'Pulse', desc: 'Crisp double-beep' },
  { id: 'classic', label: 'Radar', desc: 'Single precision ping' },
];

export const WAVEFORM_OPTIONS: Array<{ id: AlertWaveform; label: string }> = [
  { id: 'sine', label: 'Sine' },
  { id: 'triangle', label: 'Triangle' },
  { id: 'sawtooth', label: 'Sawtooth' },
  { id: 'square', label: 'Square' },
];

let sharedCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;
  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new AudioCtx();
  }
  if (sharedCtx.state === 'suspended') {
    sharedCtx.resume().catch(() => {
      // Ignore autoplay blocks until user interacts
    });
  }
  return sharedCtx;
}

export function unlockAudioContext(): void {
  try {
    getAudioContext();
  } catch {
    // Ignore unsupported audio contexts
  }
}

export function loadAlertSoundSettings(): AlertSoundSettings {
  if (typeof window === 'undefined') return { ...DEFAULT_ALERT_SOUND_SETTINGS };
  try {
    const raw = window.localStorage.getItem(ALERT_SOUND_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_ALERT_SOUND_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AlertSoundSettings>;
    return {
      ...DEFAULT_ALERT_SOUND_SETTINGS,
      ...parsed,
      volume: Math.max(0.05, Math.min(1, Number(parsed.volume ?? DEFAULT_ALERT_SOUND_SETTINGS.volume))),
      buyPitchHz: Math.max(330, Math.min(1046, Number(parsed.buyPitchHz ?? DEFAULT_ALERT_SOUND_SETTINGS.buyPitchHz))),
      sellPitchHz: Math.max(196, Math.min(659, Number(parsed.sellPitchHz ?? DEFAULT_ALERT_SOUND_SETTINGS.sellPitchHz))),
      minDispatchScore: Math.max(50, Math.min(95, Number(parsed.minDispatchScore ?? DEFAULT_ALERT_SOUND_SETTINGS.minDispatchScore))),
      repeatCount: ([1, 2, 3].includes(Number(parsed.repeatCount))
        ? Number(parsed.repeatCount)
        : 1) as 1 | 2 | 3,
    };
  } catch {
    return { ...DEFAULT_ALERT_SOUND_SETTINGS };
  }
}

export function saveAlertSoundSettings(settings: AlertSoundSettings): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ALERT_SOUND_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // Ignore storage quota errors
  }
}

function scheduleNote(
  ctx: AudioContext,
  destination: AudioNode,
  freq: number,
  startTime: number,
  duration: number,
  waveform: AlertWaveform,
  peakGain: number
) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = waveform;
  osc.frequency.setValueAtTime(freq, startTime);

  gain.gain.setValueAtTime(0.0001, startTime);
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.02);
}

function schedulePresetBurst(
  ctx: AudioContext,
  destination: AudioNode,
  preset: AlertSoundPreset,
  direction: 'BUY' | 'SELL',
  baseHz: number,
  waveform: AlertWaveform,
  startAt: number
): number {
  const isBuy = direction === 'BUY';
  // Scale harmonic softness so sawtooth/square aren't piercing
  const waveScale = waveform === 'sawtooth' || waveform === 'square' ? 0.42 : 0.9;

  switch (preset) {
    case 'chime': {
      const f1 = baseHz;
      const f2 = isBuy ? baseHz * 1.25 : baseHz * 0.794; // major 3rd up vs down
      scheduleNote(ctx, destination, f1, startAt, 0.22, waveform, 0.55 * waveScale);
      scheduleNote(ctx, destination, f2, startAt + 0.14, 0.34, waveform, 0.65 * waveScale);
      return 0.52;
    }
    case 'bell': {
      // Fundamental + bell overtones
      const f = baseHz;
      const f2 = isBuy ? baseHz * 1.5 : baseHz * 0.75;
      scheduleNote(ctx, destination, f, startAt, 0.5, waveform, 0.5 * waveScale);
      scheduleNote(ctx, destination, f * 2.0, startAt, 0.28, 'sine', 0.22);
      scheduleNote(ctx, destination, f2, startAt + 0.18, 0.5, waveform, 0.45 * waveScale);
      scheduleNote(ctx, destination, f2 * 2.75, startAt + 0.18, 0.22, 'sine', 0.12);
      return 0.68;
    }
    case 'synth': {
      const ratios = isBuy ? [1, 1.25, 1.5] : [1.5, 1.19, 1];
      ratios.forEach((ratio, idx) => {
        scheduleNote(
          ctx,
          destination,
          baseHz * ratio,
          startAt + idx * 0.1,
          0.24,
          waveform,
          0.5 * waveScale
        );
      });
      return 0.56;
    }
    case 'pulse': {
      const f = baseHz;
      scheduleNote(ctx, destination, f, startAt, 0.12, waveform, 0.6 * waveScale);
      scheduleNote(ctx, destination, isBuy ? f * 1.12 : f * 0.89, startAt + 0.16, 0.14, waveform, 0.65 * waveScale);
      return 0.38;
    }
    case 'classic':
    default: {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = waveform;
      osc.frequency.setValueAtTime(baseHz, startAt);
      osc.frequency.exponentialRampToValueAtTime(
        isBuy ? baseHz * 1.33 : baseHz * 0.75,
        startAt + 0.18
      );
      gain.gain.setValueAtTime(0.0001, startAt);
      gain.gain.linearRampToValueAtTime(0.6 * waveScale, startAt + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.38);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(startAt);
      osc.stop(startAt + 0.4);
      return 0.42;
    }
  }
}

export function playCustomAlertSound(
  direction: 'BUY' | 'SELL',
  customSettings?: AlertSoundSettings,
  overridePreset?: AlertSoundPreset
): void {
  try {
    const settings = customSettings ?? loadAlertSoundSettings();
    const ctx = getAudioContext();
    if (!ctx) return;

    const master = ctx.createGain();
    // Safe cap so 100% volume is crisp and clear without distortion
    master.gain.setValueAtTime(Math.max(0.02, Math.min(0.4, settings.volume * 0.35)), ctx.currentTime);
    master.connect(ctx.destination);

    const preset = overridePreset ?? (direction === 'BUY' ? settings.buyPreset : settings.sellPreset);
    const baseHz = direction === 'BUY' ? settings.buyPitchHz : settings.sellPitchHz;
    const repeats = Math.max(1, Math.min(3, settings.repeatCount));

    let cursor = ctx.currentTime + 0.02;
    for (let i = 0; i < repeats; i++) {
      const burstLen = schedulePresetBurst(
        ctx,
        master,
        preset,
        direction,
        baseHz,
        settings.waveform,
        cursor
      );
      cursor += burstLen + 0.16;
    }
  } catch {
    // Browser blocked audio playback before interaction
  }
}
