import { TimesFmAuditResponse, TimesFmBacktestResponse, TimesFmForecastResponse } from '../types';
import { validForecast, validBacktest, validForecastAudit } from '../utils/timesfmValidation.js';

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

function isValidForecastPayload(data: unknown): data is TimesFmForecastResponse { return validForecast(data); }
function isValidBacktestPayload(data: unknown): data is TimesFmBacktestResponse { return validBacktest(data); }

export async function fetchTimesFmForecast(
  endpointUrl?: string
): Promise<TimesFmForecastResponse> {
  const url = (endpointUrl || loadTimesFmEndpoint()).trim();
  const sep = url.includes('?') ? '&' : '?';
  const cacheBustUrl = `${url}${sep}_t=${Date.now()}`;

  const res = await fetch(cacheBustUrl, {
    method: 'GET',
    headers: { Accept: 'application/json' }, cache:'no-store', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(15000),
  });

  if (res.status === 404) {
    throw new Error(
      'TIMESFM_NOT_PUBLISHED: No forecast feed found yet. The scheduled research forecast has not been published.'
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
    headers: { Accept: 'application/json' }, cache:'no-store', credentials:'omit', redirect:'error', signal:AbortSignal.timeout(15000),
  });

  if (res.status === 404) {
    throw new Error(
      'BACKTEST_NOT_PUBLISHED: No TimesFM backtest report found yet. The scheduled research report has not been published.'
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



export async function fetchTimesFmAudit(): Promise<TimesFmAuditResponse> {
  const url = 'https://raw.githubusercontent.com/Boyapati13/Gold-ai-commander/timesfm-data/forecast-audit.json';
  const res = await fetch(url + '?_t=' + Date.now(), {
    headers: { Accept: 'application/json' }, cache: 'no-store', credentials: 'omit',
    redirect: 'error', signal: AbortSignal.timeout(15000),
  });
  if (!res.ok) throw new Error('Forward audit unavailable');
  const data = await res.json();
  if (!validForecastAudit(data)) throw new Error('Forward audit invalid');
  return data;
}
