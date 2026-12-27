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
  minDispatchScore: number; // 70 to 95
  newsAlertsEnabled: boolean;
}

export const ALERT_SOUND_STORAGE_KEY = 'aurum_gold_audio_settings_v1';

export const DEFAULT_ALERT_SOUND_SETTINGS: AlertSoundSettings = {
  enabled: false,
  volume: 0.75,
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
let sharedCompressor: DynamicsCompressorNode | null = null;

function ensureAudioGraph(): { ctx: AudioContext; destination: AudioNode } | null {
  if (typeof window === 'undefined') return null;
  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) return null;

  if (!sharedCtx || sharedCtx.state === 'closed') {
    sharedCtx = new AudioCtx();
    sharedCompressor = null;
  }

  if (!sharedCompressor) {
    const comp = sharedCtx.createDynamicsCompressor();
    comp.threshold.setValueAtTime(-12, sharedCtx.currentTime);
    comp.knee.setValueAtTime(18, sharedCtx.currentTime);
    comp.ratio.setValueAtTime(6, sharedCtx.currentTime);
    comp.attack.setValueAtTime(0.005, sharedCtx.currentTime);
    comp.release.setValueAtTime(0.15, sharedCtx.currentTime);
    comp.connect(sharedCtx.destination);
    sharedCompressor = comp;
  }

  return { ctx: sharedCtx, destination: sharedCompressor };
}

function playSilentUnlockPulse(ctx: AudioContext): void {
  try {
    const buffer = ctx.createBuffer(1, 1, ctx.sampleRate);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);
    source.start(0);
  } catch {
    // Ignore unlock pulse errors
  }
}

export async function unlockAudioContext(): Promise<boolean> {
  try {
    const graph = ensureAudioGraph();
    if (!graph) return false;
    const { ctx } = graph;
    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    playSilentUnlockPulse(ctx);
    return ctx.state === 'running';
  } catch {
    return false;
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
      minDispatchScore: Math.max(70, Math.min(95, Number(parsed.minDispatchScore ?? DEFAULT_ALERT_SOUND_SETTINGS.minDispatchScore))),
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
  gain.gain.linearRampToValueAtTime(peakGain, startTime + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, startTime + duration);

  osc.connect(gain);
  gain.connect(destination);
  osc.start(startTime);
  osc.stop(startTime + duration + 0.03);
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
  // Keep sawtooth/square balanced while letting sine/triangle ring clearly on phone speakers
  const waveScale = waveform === 'sawtooth' || waveform === 'square' ? 0.45 : 0.95;

  switch (preset) {
    case 'chime': {
      const f1 = baseHz;
      const f2 = isBuy ? baseHz * 1.25 : baseHz * 0.794;
      scheduleNote(ctx, destination, f1, startAt, 0.24, waveform, 0.75 * waveScale);
      scheduleNote(ctx, destination, f2, startAt + 0.14, 0.36, waveform, 0.85 * waveScale);
      return 0.54;
    }
    case 'bell': {
      const f = baseHz;
      const f2 = isBuy ? baseHz * 1.5 : baseHz * 0.75;
      scheduleNote(ctx, destination, f, startAt, 0.52, waveform, 0.7 * waveScale);
      scheduleNote(ctx, destination, f * 2.0, startAt, 0.3, 'sine', 0.3);
      scheduleNote(ctx, destination, f2, startAt + 0.18, 0.52, waveform, 0.65 * waveScale);
      scheduleNote(ctx, destination, f2 * 2.75, startAt + 0.18, 0.24, 'sine', 0.18);
      return 0.7;
    }
    case 'synth': {
      const ratios = isBuy ? [1, 1.25, 1.5] : [1.5, 1.19, 1];
      ratios.forEach((ratio, idx) => {
        scheduleNote(
          ctx,
          destination,
          baseHz * ratio,
          startAt + idx * 0.1,
          0.25,
          waveform,
          0.7 * waveScale
        );
      });
      return 0.58;
    }
    case 'pulse': {
      const f = baseHz;
      scheduleNote(ctx, destination, f, startAt, 0.13, waveform, 0.8 * waveScale);
      scheduleNote(ctx, destination, isBuy ? f * 1.12 : f * 0.89, startAt + 0.16, 0.16, waveform, 0.85 * waveScale);
      return 0.4;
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
      gain.gain.linearRampToValueAtTime(0.8 * waveScale, startAt + 0.012);
      gain.gain.exponentialRampToValueAtTime(0.0001, startAt + 0.4);
      osc.connect(gain);
      gain.connect(destination);
      osc.start(startAt);
      osc.stop(startAt + 0.42);
      return 0.44;
    }
  }
}

export async function playCustomAlertSound(
  direction: 'BUY' | 'SELL',
  customSettings?: AlertSoundSettings,
  overridePreset?: AlertSoundPreset
): Promise<boolean> {
  try {
    const settings = customSettings ?? loadAlertSoundSettings();
    const graph = ensureAudioGraph();
    if (!graph) return false;
    const { ctx, destination } = graph;

    if (ctx.state === 'suspended') {
      await ctx.resume();
    }
    if (ctx.state !== 'running') {
      return false;
    }

    const master = ctx.createGain();
    // Loud, clear mobile/desktop level safely limited by DynamicsCompressorNode
    const vol = Math.max(0.08, Math.min(0.9, settings.volume * 0.85));
    master.gain.setValueAtTime(vol, ctx.currentTime);
    master.connect(destination);

    const preset = overridePreset ?? (direction === 'BUY' ? settings.buyPreset : settings.sellPreset);
    const baseHz = direction === 'BUY' ? settings.buyPitchHz : settings.sellPitchHz;
    const repeats = Math.max(1, Math.min(3, settings.repeatCount));

    let cursor = ctx.currentTime + 0.03;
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
    return true;
  } catch {
    return false;
  }
}

// Distinct single news notification beep; never sounds like a BUY/SELL sequence.
export async function playNewsChime(): Promise<boolean> {
  try {
    const settings = loadAlertSoundSettings();
    if (!settings.enabled || !settings.newsAlertsEnabled) return false;
    const graph = ensureAudioGraph();
    if (!graph) return false;
    if (graph.ctx.state === 'suspended') await graph.ctx.resume();
    if (graph.ctx.state !== 'running') return false;
    scheduleNote(graph.ctx, graph.destination, 880, graph.ctx.currentTime + 0.02, 0.25, 'sine', settings.volume * 0.5);
    return true;
  } catch { return false; }
}
