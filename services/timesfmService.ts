import { TimesFmBacktestResponse, TimesFmForecastResponse } from '../types';

export const DEFAULT_TIMESFM_FEED_URL =
  'https://raw.githubusercontent.com/Boyapati13/Gold-ai-commander/timesfm-data/forecast.json';

export const DEFAULT_TIMESFM_BACKTEST_URL =
  'https://raw.githubusercontent.com/Boyapati13/Gold-ai-commander/timesfm-data/backtest.json';

export const TIMESFM_ENDPOINT_STORAGE_KEY = 'aurum_gold_timesfm_endpoint_v1';

export function loadTimesFmEndpoint(): string {
  try {
    const saved = localStorage.getItem(TIMESFM_ENDPOINT_STORAGE_KEY);
    if (saved && saved.trim().length > 0) return saved.trim();
  } catch {
    // ignore storage errors
  }
  return DEFAULT_TIMESFM_FEED_URL;
}

export function saveTimesFmEndpoint(url: string): string {
  const clean = url.trim() || DEFAULT_TIMESFM_FEED_URL;
  try {
    localStorage.setItem(TIMESFM_ENDPOINT_STORAGE_KEY, clean);
  } catch {
    // ignore storage errors
  }
  return clean;
}

function isValidForecastPayload(data: unknown): data is TimesFmForecastResponse {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Partial<TimesFmForecastResponse>;
  return (
    obj.asset === 'GC=F' && obj.marketSource === 'COMEX_PUBLIC' && obj.horizonMode === 'trading-bars' &&
    typeof obj.updatedAt === 'string' &&
    typeof obj.model === 'string' &&
    !!obj.timeframes &&
    typeof obj.timeframes === 'object' &&
    Object.keys(obj.timeframes).length > 0
  );
}

function isValidBacktestPayload(data: unknown): data is TimesFmBacktestResponse {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Partial<TimesFmBacktestResponse>;
  return (
    obj.asset === 'GC=F' && obj.marketSource === 'COMEX_PUBLIC' &&
    typeof obj.updatedAt === 'string' &&
    typeof obj.model === 'string' &&
    !!obj.timeframes &&
    typeof obj.timeframes === 'object' &&
    Object.keys(obj.timeframes).length > 0
  );
}

export async function fetchTimesFmForecast(
  endpointUrl?: string
): Promise<TimesFmForecastResponse> {
  const url = (endpointUrl || loadTimesFmEndpoint()).trim();
  const sep = url.includes('?') ? '&' : '?';
  const cacheBustUrl = `${url}${sep}_t=${Date.now()}`;

  const res = await fetch(cacheBustUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (res.status === 404) {
    throw new Error(
      'TIMESFM_NOT_PUBLISHED: No forecast feed found yet. Run "Run TimesFM 2.5 Gold Forecast" in GitHub Actions once to generate live forecasts.'
    );
  }

  if (!res.ok) {
    throw new Error(`TimesFM endpoint returned HTTP ${res.status}.`);
  }

  const data = await res.json();
  if (!isValidForecastPayload(data)) {
    throw new Error('TimesFM COMEX forecast not published or invalid; previous proxy forecasts are rejected.');
  }
  return data;
}

export async function fetchTimesFmBacktest(
  url = DEFAULT_TIMESFM_BACKTEST_URL
): Promise<TimesFmBacktestResponse> {
  const sep = url.includes('?') ? '&' : '?';
  const res = await fetch(`${url}${sep}_t=${Date.now()}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });

  if (res.status === 404) {
    throw new Error(
      'BACKTEST_NOT_PUBLISHED: No TimesFM backtest report found yet. Run "Run TimesFM 2.5 Walk-Forward Backtest" in GitHub Actions.'
    );
  }

  if (!res.ok) {
    throw new Error(`TimesFM backtest feed returned HTTP ${res.status}.`);
  }

  const data = await res.json();
  if (!isValidBacktestPayload(data)) {
    throw new Error('TimesFM COMEX backtest not published or invalid; previous proxy results are rejected.');
  }
  return data;
}

