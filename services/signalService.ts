import { fetchEconomicCalendar } from '../economicCalendar.js';
import {
  AssetSymbol,
  BacktestMarket,
  BacktestResponse,
  EconomicCalendarResponse,
  GoldEventReactionResponse,
  LiveSignal,
  NewsAlertsResponse,
  NinjaTraderGoldFeed,
  NinjaTraderStatus,
  ScannerResponse,
} from '../types';
import {
  analyzeAssetSignal,
  runMultiTimeframeScanner,
} from '../signalEngine.js';
import {
  fetchGoldNewsAlerts as fetchGoldNewsAlertsServer,
  fetchGoldNewsAlertsClient,
} from '../newsEngine.js';
import { playCustomAlertSound } from '../utils/alertAudio';

function isStandaloneApp(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.protocol === 'file:') return true;
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor;
  if (cap?.isNativePlatform?.()) return true;
  return false;
}

async function tryApiJson<T>(url: string, init?: RequestInit): Promise<T | null> {
  if (isStandaloneApp()) return null;
  try {
    const response = await fetch(url, { ...init, signal: init?.signal || AbortSignal.timeout(20000) });
    const contentType = response.headers.get('content-type') || '';
    if (!response.ok || !contentType.includes('application/json')) {
      return null;
    }
    return (await response.json()) as T;
  } catch {
    return null;
  }
}

export async function fetchLiveSignal(asset: AssetSymbol, interval: string): Promise<LiveSignal> {
  if (asset !== 'GC=F') throw new Error('Primary signals require COMEX GC=F');
  const api = await tryApiJson<LiveSignal>(
    `/api/signals/live?asset=${encodeURIComponent(asset)}&interval=${encodeURIComponent(interval)}`
  );
  if (api?.asset === 'GC=F' && api.sourceType === 'COMEX_PUBLIC' && api.marketStatus?.executionEligible === false) return api;
  // Direct standalone client-side execution (works inside .apk with zero Node server)
  return analyzeAssetSignal('GC=F', interval);
}

export async function fetchSignalScanner(): Promise<ScannerResponse> {
  const api = await tryApiJson<ScannerResponse>('/api/signals/scanner');
  if (api?.assets?.length === 1 && api.assets[0].asset === 'GC=F' && api.assets[0].timeframes?.length === 5 && api.assets[0].timeframes.every(c => c.signal?.asset === 'GC=F' && c.signal.sourceType === 'COMEX_PUBLIC' && c.signal.marketStatus?.executionEligible === false)) return api;
  return runMultiTimeframeScanner();
}

export async function fetchGoldEventReactions(lookbackDays = 30): Promise<GoldEventReactionResponse> {
  const api = await tryApiJson<GoldEventReactionResponse>(
    `/api/futures/event-reactions?lookbackDays=${encodeURIComponent(String(lookbackDays))}`
  );
  if (api) return api;
  const {computeLiveGoldEventReactions}=await import('../research/event-reactions.js');
  return computeLiveGoldEventReactions(lookbackDays);
}

export async function fetchGoldNewsAlerts(force = false): Promise<NewsAlertsResponse> {
  const url = force ? '/api/news/alerts?force=1' : '/api/news/alerts';
  const api = await tryApiJson<NewsAlertsResponse>(url);
  if (api?.sourcesUsed?.length) return api;

  // On native Capacitor APK (CapacitorHttp bypasses CORS), direct RSS works natively;
  // in plain browser standalone mode without server, rss2json gateway handles CORS.
  const isNative = Boolean(
    (typeof window !== 'undefined' &&
      (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.())
  );
  if (isNative) {
    try {
      const direct = await fetchGoldNewsAlertsServer(force);
      if (direct.sourcesUsed.length > 0) return direct;
    } catch {
      // Fallback to CORS JSON gateway below
    }
  }
  return fetchGoldNewsAlertsClient(force);
}

export async function runBacktest(params: {
  market: BacktestMarket;
  interval: string;
  bars: number;
  rrTarget: number;
  feePctRoundTrip: number;
  allowShorts: boolean;
  riskPerTradePct: number;
}): Promise<BacktestResponse> {
  const query = new URLSearchParams({
    market: params.market,
    interval: params.interval,
    bars: String(params.bars),
    rrTarget: String(params.rrTarget),
    feePct: String(params.feePctRoundTrip),
    allowShorts: String(params.allowShorts),
    riskPct: String(params.riskPerTradePct),
  });
  const api = await tryApiJson<BacktestResponse>(`/api/signals/backtest?${query.toString()}`);
  if (api?.market === params.market && api.interval===params.interval && api.selectionMethod === 'development-only-v2' && api.executionAllowed===false) return api;
  const {runBacktestComparison}=await import('../backtestEngine.js');
  return runBacktestComparison(params);
}

// Crisp customizable Web Audio API alert chime (respects saved user presets, pitch, volume, waveform, and repeat count)
export function playSignalChime(direction: 'BUY' | 'SELL') {
  playCustomAlertSound(direction);
}

export async function fetchCalendar(force = false): Promise<EconomicCalendarResponse> {
  const api = await tryApiJson<EconomicCalendarResponse>('/api/news/calendar');
  if (api && api.sources?.some(s => s.ok)) return api;
  return fetchEconomicCalendar(force);
}

export async function fetchNinjaTraderStatus(env?: 'demo' | 'live'): Promise<NinjaTraderStatus | null> {
  const q = env ? `?env=${env}` : '';
  return tryApiJson<NinjaTraderStatus>(`/api/broker/ninjatrader/status${q}`, {
    credentials: 'include',
  });
}

export async function fetchNinjaTraderAuthUrl(
  env: 'demo' | 'live' = 'demo'
): Promise<{ url?: string; error?: string; callbackUrl?: string }> {
  if (isStandaloneApp()) {
    return { error: 'NinjaTrader OAuth requires the hosted server environment.' };
  }
  const resp = await fetch('/api/broker/ninjatrader/auth/url', {
    method:'POST', credentials:'include', headers:{'Content-Type':'application/json'}, body:JSON.stringify({environment:env}),
  });
  return resp.json();
}

export async function disconnectNinjaTrader(): Promise<boolean> {
  if (isStandaloneApp()) return false;
  const resp = await fetch('/api/broker/ninjatrader/logout', {
    method: 'POST',
    credentials: 'include',
  });
  return resp.ok;
}

export async function fetchNinjaTraderGoldFeed(interval = '15m'): Promise<NinjaTraderGoldFeed | null> {
  if (isStandaloneApp()) return null;
  const resp = await fetch(`/api/broker/ninjatrader/gold?interval=${encodeURIComponent(interval)}`, {
    credentials: 'include',
  });
  const contentType = resp.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) return null;
  return resp.json();
}


export async function fetchNewsStrategyStudy(): Promise<import('../types').NewsStrategyReport> {
  const api=await tryApiJson<import('../types').NewsStrategyReport>('/api/futures/news-strategy');
  if(api?.executionEligible===false && api.policy?.version==='news-confirmation-v1' && api.marketSource==='COMEX_PUBLIC' && api.summary?.confirmation && api.summary?.momentum && api.skipCounts && api.exclusionCounts && Array.isArray(api.rows))return api;
  const {computeNewsStrategyStudy}=await import('../research/news-strategy.js');
  return computeNewsStrategyStudy();
}
