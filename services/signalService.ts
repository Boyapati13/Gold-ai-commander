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

const DESK_ORIGIN_KEY = 'aurum_desk_origin';
const NT_SESSION_KEY = 'aurum_nt_session';

export function readDeskOrigin(): string {
  try {
    const url = new URL(localStorage.getItem(DESK_ORIGIN_KEY) || '');
    if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return '';
    return url.origin;
  } catch {
    return '';
  }
}

export function saveDeskOrigin(value: string): string {
  const url = new URL(value.trim());
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Desk address must start with https://');
  localStorage.setItem(DESK_ORIGIN_KEY, url.origin);
  return url.origin;
}

function brokerPath(path: string): string {
  if (!isStandaloneApp()) return path;
  const origin = readDeskOrigin();
  if (!origin) throw new Error('Enter the desk server address first.');
  return origin + path;
}

function brokerInit(init: RequestInit = {}): RequestInit {
  const headers = new Headers(init.headers);
  if (!isStandaloneApp()) return { ...init, headers, credentials: 'include' };
  const token = localStorage.getItem(NT_SESSION_KEY);
  if (token) headers.set('Authorization', 'Bearer ' + token);
  return { ...init, headers, credentials: 'omit' };
}

export async function redeemNinjaTraderHandoff(code: string): Promise<void> {
  const resp = await fetch(brokerPath('/api/broker/ninjatrader/handoff'), brokerInit({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ code }),
  }));
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || typeof data.token !== 'string') throw new Error(data.error || 'Sign-in did not finish.');
  localStorage.setItem(NT_SESSION_KEY, data.token);
}

export function watchNinjaTraderReturn(onUrl: (url: string) => void): () => void {
  const cap = (window as unknown as { Capacitor?: { registerPlugin?: (name: string) => { addListener?: (event: string, cb: (e: { url?: string }) => void) => Promise<{ remove?: () => void }>; getLaunchUrl?: () => Promise<{ url?: string } | null> } } }).Capacitor;
  const App = cap?.registerPlugin?.('App');
  if (!App?.addListener) return () => undefined;
  let remove = () => undefined;
  const take = (url?: string) => {
    if (!url || !url.startsWith('com.aurumgold.desk://ninjatrader')) return;
    onUrl(url);
  };
  void App.addListener('appUrlOpen', (event) => take(event?.url)).then((handle) => {
    remove = () => handle?.remove?.();
  });
  void App.getLaunchUrl?.().then((launch) => take(launch?.url));
  return () => remove();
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

export async function fetchNasdaqDaily(): Promise<LiveSignal> {
  const api = await tryApiJson<LiveSignal>('/api/signals/live?asset=NQ%3DF&interval=1d');
  if (api?.asset === 'NQ=F' && api.marketStatus?.executionEligible === false) return api;
  return analyzeAssetSignal('NQ=F', '1d');
}

async function vwapSignal(asset: AssetSymbol): Promise<LiveSignal> {
  const { fetchVwapEma } = await import('./vwapEma.js');
  const decision = await fetchVwapEma(asset);
  const distance = decision.stop == null || decision.close == null ? 0 : Math.abs(decision.close - decision.stop);
  const micro = asset === 'NQ=F' ? 2 : 10;
  const full = decision.point;
  return {
    asset,
    symbolLabel: asset === 'NQ=F' ? 'Nasdaq' : 'Gold',
    dataSource: 'Public 5-minute bars',
    interval: '5m',
    intervalKey: '5m',
    updatedAt: new Date().toISOString(),
    candleCloseAt: decision.time || undefined,
    candleClose: decision.close ?? undefined,
    price: decision.close ?? 0,
    changePct24h: 0,
    high24h: decision.close ?? 0,
    low24h: decision.close ?? 0,
    volume24h: 0,
    verdict: decision.verdict,
    direction: decision.verdict === 'SELL' ? 'SHORT' : 'LONG',
    score: decision.verdict === 'BUY' ? 1 : decision.verdict === 'SELL' ? -1 : 0,
    confidence: decision.verdict === 'NEUTRAL' ? 20 : 60,
    regime: 'VWAP + 9 EMA',
    matchedStrategy: decision.note,
    levels: {
      entry: decision.close ?? 0,
      stopLoss: decision.stop ?? 0,
      tp1: decision.target ?? 0,
      tp2: decision.target ?? 0,
      tp3: decision.target ?? 0,
      atr: distance,
      stopDistance: distance,
      stopPct: decision.close ? (distance / decision.close) * 100 : 0,
      rrTP1: 2,
      rrTP2: 2,
      rrTP3: 2,
    },
    indicators: {
      ema20: decision.ema ?? 0, ema50: 0, ema200: 0, rsi: 0, macdHist: 0, adx: 0,
      vwap: decision.vwap ?? 0, bbUpper: 0, bbLower: 0, bbWidthPct: 0, bbSqueeze: false,
      swingHigh: null, swingLow: null, sweep: null, fvg: null, bos: null, rsiDivergence: null,
    },
    macro: null,
    marketStatus: {
      executionEligible: false,
      isSpotOpen: false,
      isWeekendClosed: false,
      isMacroStale: false,
      label: 'VWAP + 9 EMA',
      note: decision.note,
      lastMacroTimestamp: decision.time,
      proxyGapUsd: null,
      proxyGapPct: null,
    },
    factors: [],
    contractRisk: distance > 0 ? {
      mgcStopRiskUsd: distance * micro,
      gcStopRiskUsd: distance * full,
      mgcTp2Usd: distance * micro * 2,
      gcTp2Usd: distance * full * 2,
    } : undefined,
  };
}

export async function fetchParallelDesk(): Promise<{
  gold: LiveSignal | null;
  nasdaq: LiveSignal | null;
  goldError: string | null;
  nasdaqError: string | null;
}> {
  const [gold, nasdaq] = await Promise.all([
    vwapSignal('GC=F').then((value) => ({ ok: true as const, value })).catch(() => ({ ok: false as const, value: null })),
    vwapSignal('NQ=F').then((value) => ({ ok: true as const, value })).catch(() => ({ ok: false as const, value: null })),
  ]);
  return {
    gold: gold.ok ? gold.value : null,
    nasdaq: nasdaq.ok ? nasdaq.value : null,
    goldError: gold.ok ? null : 'Gold 5-minute bars unavailable.',
    nasdaqError: nasdaq.ok ? null : 'Nasdaq 5-minute bars unavailable.',
  };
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
  if (isStandaloneApp()) {
    const { readDeviceSession } = await import('./deviceOAuth.js');
    const session = readDeviceSession();
    const environment = session?.environment || env || 'live';
    return {
      provider: 'NinjaTrader MCP',
      environment,
      endpoint: environment === 'live' ? 'https://mcp-live.tradovateapi.com/mcp' : 'https://mcp-demo.tradovateapi.com/mcp',
      connected: Boolean(session),
      oauthImplemented: true,
      oauthConfigured: true,
      executionEnabled: false,
      status: session ? 'connected' : 'signed-out',
    };
  }
  const q = env ? `?env=${env}` : '';
  try {
    const resp = await fetch(brokerPath(`/api/broker/ninjatrader/status${q}`), brokerInit());
    if (!resp.ok) return null;
    return await resp.json();
  } catch {
    return null;
  }
}

export async function fetchNinjaTraderAuthUrl(
  env: 'demo' | 'live' = 'demo'
): Promise<{ url?: string; error?: string; callbackUrl?: string }> {
  try {
    const resp = await fetch(brokerPath('/api/broker/ninjatrader/auth/url'), brokerInit({
      method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify({environment:env, client: isStandaloneApp() ? 'apk' : 'web'}),
    }));
    return resp.json();
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'NinjaTrader sign-in could not start.' };
  }
}

export function ninjaTraderStartUrl(env: 'demo' | 'live'): string {
  return brokerPath(`/auth/ninjatrader/start?env=${env}`);
}

export function openDeviceBrowser(url: string): void {
  const cap = (window as unknown as { Capacitor?: { registerPlugin?: (name: string) => { open?: (opts: { url: string }) => Promise<void> } } }).Capacitor;
  const browser = cap?.registerPlugin?.('Browser');
  if (browser?.open) {
    void browser.open({ url });
    return;
  }
  window.open(url, '_blank');
}

export async function disconnectNinjaTrader(): Promise<boolean> {
  if (isStandaloneApp()) {
    const { clearDeviceSession } = await import('./deviceOAuth.js');
    clearDeviceSession();
    return true;
  }
  localStorage.removeItem(NT_SESSION_KEY);
  try {
    const resp = await fetch(brokerPath('/api/broker/ninjatrader/logout'), brokerInit({ method: 'POST' }));
    return resp.ok;
  } catch {
    return isStandaloneApp();
  }
}

export async function fetchNinjaTraderGoldFeed(interval = '15m'): Promise<NinjaTraderGoldFeed | null> {
  try {
    const resp = await fetch(brokerPath(`/api/broker/ninjatrader/gold?interval=${encodeURIComponent(interval)}`), brokerInit());
    const contentType = resp.headers.get('content-type') || '';
    if (!contentType.includes('application/json')) return null;
    return resp.json();
  } catch {
    return null;
  }
}

export interface LiveBookQuote {
  symbol: string;
  micro: string | null;
  last: number | null;
  bid: number | null;
  ask: number | null;
  observedAt: string | null;
  delayed: boolean | null;
  microLast: number | null;
}

export interface LiveBooks {
  linked: boolean;
  environment?: 'demo' | 'live';
  updatedAt?: string;
  error?: string;
  note?: string;
  books: { gold: LiveBookQuote | null; nasdaq: LiveBookQuote | null };
}

export async function fetchLiveBooks(): Promise<LiveBooks> {
  const { ensureAccountFeed, readAccountBooks, readAccountSession } = await import('./accountFeed.js');
  const account = readAccountSession();
  if (account) {
    ensureAccountFeed(account);
    return readAccountBooks();
  }
  if (!isStandaloneApp()) {
    try {
      const resp = await fetch('/api/mobile/books', { headers: { Accept: 'application/json' }, credentials: 'include' });
      const body = await resp.json().catch(() => null) as LiveBooks | null;
      if (resp.ok && body?.books && (body.linked || body.books.gold || body.books.nasdaq)) return body;
    } catch {
      /* The desk is not signed in. The public quote below still answers. */
    }
  }
  const { fetchPublicBooks } = await import('./publicBooks.js');
  return fetchPublicBooks();
}


export async function fetchNewsStrategyStudy(): Promise<import('../types').NewsStrategyReport> {
  const api=await tryApiJson<import('../types').NewsStrategyReport>('/api/futures/news-strategy');
  if(api?.executionEligible===false && api.policy?.version==='news-confirmation-v1' && api.marketSource==='COMEX_PUBLIC' && api.summary?.confirmation && api.summary?.momentum && api.skipCounts && api.exclusionCounts && Array.isArray(api.rows))return api;
  const {computeNewsStrategyStudy}=await import('../research/news-strategy.js');
  return computeNewsStrategyStudy();
}
