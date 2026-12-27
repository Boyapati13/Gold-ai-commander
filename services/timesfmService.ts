import { TimesFmForecastResponse } from '../types';

export const DEFAULT_TIMESFM_FEED_URL =
  'https://raw.githubusercontent.com/Boyapati13/Gold-ai-commander/timesfm-data/forecast.json';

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
    throw new Error('TimesFM endpoint returned an invalid forecast payload.');
  }
  return data;
}
