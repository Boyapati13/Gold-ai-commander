// Quantitative real-time technical, SMC, and macro signal engine for Gold (XAU/USD)
// Runs on genuine live OHLCV candles fetched from public exchange/market APIs.

const INTERVAL_MAP = {
  '5m': { binance: '5m', yahoo: '5m', range: '5d', label: '5m' },
  '15m': { binance: '15m', yahoo: '15m', range: '10d', label: '15m' },
  '1h': { binance: '1h', yahoo: '1h', range: '1mo', label: '1H' },
  '4h': { binance: '4h', yahoo: '1h', range: '3mo', label: '4H' },
  '1d': { binance: '1d', yahoo: '1d', range: '1y', label: '1D' },
};

export const SUPPORTED_INTERVALS = ['5m', '15m', '1h', '4h', '1d'];

// Short-lived cache so rapid UI refreshes stay snappy and polite to upstream APIs
const cache = new Map();
const CACHE_TTL_MS = 10_000;
const MACRO_TTL_MS = 30_000;

const IS_BROWSER = typeof window !== 'undefined';
const BINANCE_BASES = ['https://data-api.binance.vision', 'https://api.binance.com'];
async function fetchBinance(path) {
  let lastError;
  for (const base of BINANCE_BASES) {
    try { return await fetchJson(base + path); } catch (error) { lastError = error; }
  }
  throw lastError;
}

async function fetchJson(url, timeoutMs = 6000) {
  const options = {
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (!IS_BROWSER) {
    options.headers = { 'User-Agent': 'Mozilla/5.0' };
  }
  const response = await fetch(url, options);
  if (!response.ok) {
    throw new Error(`Upstream ${response.status} from ${new URL(url).hostname}`);
  }
  return response.json();
}

function getCached(key, ttl) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < ttl) return hit.value;
  return null;
}

function setCached(key, value) {
  cache.set(key, { at: Date.now(), value });
  return value;
}

// --- Technical Indicator Math ---

function calcEMA(values, period) {
  if (values.length === 0) return [];
  const k = 2 / (period + 1);
  const out = new Array(values.length).fill(values[0]);
  let ema = values[0];
  if (values.length >= period) {
    let sum = 0;
    for (let i = 0; i < period; i++) sum += values[i];
    ema = sum / period;
    for (let i = 0; i < period; i++) out[i] = ema;
    for (let i = period; i < values.length; i++) {
      ema = values[i] * k + ema * (1 - k);
      out[i] = ema;
    }
  } else {
    for (let i = 1; i < values.length; i++) {
      ema = values[i] * k + ema * (1 - k);
      out[i] = ema;
    }
  }
  return out;
}

function calcSMA(values, period) {
  if (values.length < period) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) sum += values[i];
  return sum / period;
}

function calcRSI(closes, period = 14) {
  if (closes.length < period + 1) return closes.map(() => 50);
  const rsis = new Array(closes.length).fill(50);
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  rsis[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    rsis[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return rsis;
}

function calcMACD(closes) {
  const ema12 = calcEMA(closes, 12);
  const ema26 = calcEMA(closes, 26);
  const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
  const signalLine = calcEMA(macdLine, 9);
  const hist = macdLine.map((v, i) => v - signalLine[i]);
  return { macdLine, signalLine, hist };
}

function calcATR(candles, period = 14) {
  if (candles.length < 2) return 0;
  const trs = [candles[0].high - candles[0].low];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  if (trs.length < period) {
    return trs.reduce((a, b) => a + b, 0) / trs.length;
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

function calcADX(candles, period = 14) {
  if (candles.length < period * 2 + 1) return { adx: 20, plusDI: 20, minusDI: 20 };
  const tr = [];
  const dmPlus = [];
  const dmMinus = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    tr.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
    const up = c.high - p.high;
    const down = p.low - c.low;
    dmPlus.push(up > down && up > 0 ? up : 0);
    dmMinus.push(down > up && down > 0 ? down : 0);
  }

  let sTR = tr.slice(0, period).reduce((a, b) => a + b, 0);
  let sPlus = dmPlus.slice(0, period).reduce((a, b) => a + b, 0);
  let sMinus = dmMinus.slice(0, period).reduce((a, b) => a + b, 0);

  const dxArr = [];
  let lastPlusDI = 0;
  let lastMinusDI = 0;

  for (let i = period; i < tr.length; i++) {
    sTR = sTR - sTR / period + tr[i];
    sPlus = sPlus - sPlus / period + dmPlus[i];
    sMinus = sMinus - sMinus / period + dmMinus[i];
    const pDI = sTR > 0 ? (100 * sPlus) / sTR : 0;
    const mDI = sTR > 0 ? (100 * sMinus) / sTR : 0;
    const sum = pDI + mDI;
    const dx = sum > 0 ? (100 * Math.abs(pDI - mDI)) / sum : 0;
    dxArr.push(dx);
    lastPlusDI = pDI;
    lastMinusDI = mDI;
  }

  let adx = dxArr.slice(0, period).reduce((a, b) => a + b, 0) / Math.min(period, dxArr.length || 1);
  for (let i = period; i < dxArr.length; i++) {
    adx = (adx * (period - 1) + dxArr[i]) / period;
  }

  return { adx, plusDI: lastPlusDI, minusDI: lastMinusDI };
}

function calcBollinger(closes, period = 20, mult = 2) {
  if (closes.length < period) {
    const last = closes[closes.length - 1] || 0;
    return { mid: last, upper: last, lower: last, widthPct: 0, percentB: 0.5, isSqueeze: false };
  }
  const slice = closes.slice(-period);
  const mid = slice.reduce((a, b) => a + b, 0) / period;
  const variance = slice.reduce((a, b) => a + Math.pow(b - mid, 2), 0) / period;
  const sd = Math.sqrt(variance);
  const upper = mid + mult * sd;
  const lower = mid - mult * sd;
  const last = closes[closes.length - 1];
  const widthPct = mid > 0 ? ((upper - lower) / mid) * 100 : 0;
  const percentB = upper - lower > 0 ? (last - lower) / (upper - lower) : 0.5;

  // Compare current width to recent 60-bar widths to detect genuine squeezes
  const widths = [];
  const start = Math.max(period, closes.length - 60);
  for (let i = start; i <= closes.length; i++) {
    const wSlice = closes.slice(i - period, i);
    const wMean = wSlice.reduce((a, b) => a + b, 0) / period;
    const wVar = wSlice.reduce((a, b) => a + Math.pow(b - wMean, 2), 0) / period;
    widths.push(wMean > 0 ? ((2 * mult * Math.sqrt(wVar)) / wMean) * 100 : 0);
  }
  const sorted = [...widths].sort((a, b) => a - b);
  const threshold = sorted[Math.floor(sorted.length * 0.2)] ?? widthPct;

  return { mid, upper, lower, widthPct, percentB, isSqueeze: widthPct <= threshold && widths.length >= 20 };
}

function calcVWAP(candles, windowSize = 48) {
  const slice = candles.slice(-windowSize);
  let pv = 0;
  let vol = 0;
  for (const c of slice) {
    const tp = (c.high + c.low + c.close) / 3;
    const v = c.volume > 0 ? c.volume : 1;
    pv += tp * v;
    vol += v;
  }
  const vwap = vol > 0 ? pv / vol : slice[slice.length - 1]?.close || 0;
  let varianceSum = 0;
  for (const c of slice) {
    const tp = (c.high + c.low + c.close) / 3;
    const v = c.volume > 0 ? c.volume : 1;
    varianceSum += v * Math.pow(tp - vwap, 2);
  }
  const std = vol > 0 ? Math.sqrt(varianceSum / vol) : 0;
  return { vwap, upper2: vwap + 2 * std, lower2: vwap - 2 * std, std };
}

function detectSMC(candles, rsis) {
  if (candles.length < 30) {
    return {
      swingHigh: null,
      swingLow: null,
      sweep: null,
      fvg: null,
      bos: null,
      rsiDivergence: null,
    };
  }

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];
  // Lookback swing pool excluding most recent 3 bars
  const lookback = candles.slice(-33, -3);
  const swingHigh = Math.max(...lookback.map((c) => c.high));
  const swingLow = Math.min(...lookback.map((c) => c.low));

  // Liquidity sweep: recent 2 candles wicked through swing high/low and closed back inside
  let sweep = null;
  if ((last.low < swingLow && last.close > swingLow) || (prev.low < swingLow && prev.close > swingLow && last.close > swingLow)) {
    sweep = 'BULLISH_SSL_SWEEP';
  } else if ((last.high > swingHigh && last.close < swingHigh) || (prev.high > swingHigh && prev.close < swingHigh && last.close < swingHigh)) {
    sweep = 'BEARISH_BSL_SWEEP';
  }

  // Break of Structure: decisive close beyond lookback swing
  let bos = null;
  if (last.close > swingHigh && prev.close <= swingHigh) bos = 'BULLISH_BOS';
  else if (last.close < swingLow && prev.close >= swingLow) bos = 'BEARISH_BOS';
  else if (last.close > swingHigh) bos = 'ABOVE_SWING_HIGH';
  else if (last.close < swingLow) bos = 'BELOW_SWING_LOW';

  // Most recent Fair Value Gap (3-candle imbalance within last 12 bars)
  let fvg = null;
  for (let i = candles.length - 1; i >= Math.max(2, candles.length - 12); i--) {
    const c1 = candles[i - 2];
    const c3 = candles[i];
    if (c3.low > c1.high) {
      fvg = { type: 'BULLISH_FVG', low: c1.high, high: c3.low };
      break;
    }
    if (c3.high < c1.low) {
      fvg = { type: 'BEARISH_FVG', low: c3.high, high: c1.low };
      break;
    }
  }

  // Simple RSI divergence between last 10 bars and prior 20 bars
  let rsiDivergence = null;
  const recentSlice = candles.slice(-10);
  const priorSlice = candles.slice(-30, -10);
  const recentRsi = rsis.slice(-10);
  const priorRsi = rsis.slice(-30, -10);

  const recentLowIdx = recentSlice.reduce((best, c, i) => (c.low < recentSlice[best].low ? i : best), 0);
  const priorLowIdx = priorSlice.reduce((best, c, i) => (c.low < priorSlice[best].low ? i : best), 0);
  if (
    recentSlice[recentLowIdx].low < priorSlice[priorLowIdx].low &&
    recentRsi[recentLowIdx] > priorRsi[priorLowIdx] + 3 &&
    recentRsi[recentLowIdx] < 45
  ) {
    rsiDivergence = 'BULLISH';
  }

  const recentHighIdx = recentSlice.reduce((best, c, i) => (c.high > recentSlice[best].high ? i : best), 0);
  const priorHighIdx = priorSlice.reduce((best, c, i) => (c.high > priorSlice[best].high ? i : best), 0);
  if (
    !rsiDivergence &&
    recentSlice[recentHighIdx].high > priorSlice[priorHighIdx].high &&
    recentRsi[recentHighIdx] < priorRsi[priorHighIdx] - 3 &&
    recentRsi[recentHighIdx] > 55
  ) {
    rsiDivergence = 'BEARISH';
  }

  return { swingHigh, swingLow, sweep, fvg, bos, rsiDivergence };
}

// --- Live Market Data Fetchers ---

async function fetchBinanceKlines(symbol, interval, limit = 220) {
  const key = `kline:${symbol}:${interval}`;
  const hit = getCached(key, CACHE_TTL_MS);
  if (hit) return hit;

  const raw = await fetchBinance(`/api/v3/klines?symbol=${symbol}&interval=${interval}&limit=${limit}`);
  if (!Array.isArray(raw)) throw new Error('Invalid Binance candle data');
  const candles = raw.map((row) => ({
    time: Number(row[0]),
    closeTime: Number(row[6]),
    open: Number(row[1]),
    high: Number(row[2]),
    low: Number(row[3]),
    close: Number(row[4]),
    volume: Number(row[5]),
  }));
  const valid = candles.every(c => [c.time, c.closeTime, c.open, c.high, c.low, c.close, c.volume].every(Number.isFinite) && c.close > 0 && c.high >= c.low && c.closeTime > c.time);
  if (!valid) throw new Error('Invalid Binance OHLCV values');
  return setCached(key, candles);
}

async function fetchBinance24h(symbol) {
  const key = `t24:${symbol}`;
  const hit = getCached(key, CACHE_TTL_MS);
  if (hit) return hit;

  const raw = await fetchBinance(`/api/v3/ticker/24hr?symbol=${symbol}`);
  const ticker = {
    price: Number(raw.lastPrice),
    observedAt: Number(raw.closeTime),
    change24h: Number(raw.priceChange),
    changePct24h: Number(raw.priceChangePercent),
    high24h: Number(raw.highPrice),
    low24h: Number(raw.lowPrice),
    volume24h: Number(raw.quoteVolume),
  };
  if (!Number.isFinite(ticker.price) || ticker.price <= 0 || !Number.isFinite(ticker.observedAt)) throw new Error('Invalid Binance ticker');
  return setCached(key, ticker);
}

const STALE_MACRO_HOURS = 4;

function goldSessionStatus(now = new Date()) {
  const local = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago', weekday: 'short', hour: '2-digit', hourCycle: 'h23'
  }).formatToParts(now).map(p => [p.type, p.value]));
  const hour = Number(local.hour);
  const weekend = local.weekday === 'Sat' || (local.weekday === 'Fri' && hour >= 16) ||
    (local.weekday === 'Sun' && hour < 17);
  const sessionBreak = ['Mon', 'Tue', 'Wed', 'Thu'].includes(local.weekday) && hour === 16;
  return { weekend, sessionBreak };
}

function hydrateMacroSnapshot(snap, nowMs) {
  if (!snap) return null;
  if (!snap.updatedAt) {
    return { ...snap, ageHours: null, isStale: true };
  }
  const ts = Date.parse(snap.updatedAt);
  if (!Number.isFinite(ts)) {
    return { ...snap, ageHours: null, isStale: true };
  }
  const ageHours = Number(Math.max(0, (nowMs - ts) / 3600000).toFixed(1));
  return {
    ...snap,
    ageHours,
    isStale: nowMs - ts > STALE_MACRO_HOURS * 3600000 || ts > nowMs + 60000,
  };
}

async function fetchYahooSnapshot(symbol) {
  const key = `yahoo_snap:${symbol}`;
  const hit = getCached(key, MACRO_TTL_MS);
  if (hit) return hit;

  try {
    const data = await fetchJson(
      `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1h&range=5d`
    );
    const meta = data?.chart?.result?.[0]?.meta;
    const closes = (data?.chart?.result?.[0]?.indicators?.quote?.[0]?.close || []).filter(
      (v) => typeof v === 'number'
    );
    const price = meta?.regularMarketPrice ?? closes[closes.length - 1] ?? null;
    const prev = meta?.chartPreviousClose ?? closes[Math.max(0, closes.length - 25)] ?? price;
    if (price === null) return null;
    const changePct = prev && prev > 0 ? ((price - prev) / prev) * 100 : 0;
    const marketTimeSec = typeof meta?.regularMarketTime === 'number' ? meta.regularMarketTime : null;
    const updatedAt = marketTimeSec ? new Date(marketTimeSec * 1000).toISOString() : null;
    const ageHours = marketTimeSec
      ? Number(Math.max(0, (Date.now() - marketTimeSec * 1000) / 3600000).toFixed(1))
      : null;
    const snap = {
      price: Number(price),
      changePct: Number(changePct),
      marketState: meta?.marketState || '',
      updatedAt,
      ageHours,
      isStale: ageHours !== null ? ageHours > STALE_MACRO_HOURS : false,
    };
    return setCached(key, snap);
  } catch {
    return null;
  }
}

async function fetchGoldMacro() {
  const key = 'gold_macro';
  const hit = getCached(key, MACRO_TTL_MS);
  if (hit) return hit;

  const [dxy, us10y, comex] = await Promise.all([
    fetchYahooSnapshot('DX-Y.NYB'),
    fetchYahooSnapshot('^TNX'),
    fetchYahooSnapshot('GC=F'),
  ]);
  return setCached(key, { dxy, us10y, comex });
}

// --- Core Signal Analysis & Level Generation ---

function classifyVerdict(score) {
  if (score >= 50) return 'STRONG BUY';
  if (score >= 22) return 'BUY';
  if (score <= -50) return 'STRONG SELL';
  if (score <= -22) return 'SELL';
  return 'NEUTRAL';
}

function selectStrategy(smc, bb, adx, emaAligned, rsi, verdict) {
  const isBull = verdict.includes('BUY');
  if (smc.sweep === 'BULLISH_SSL_SWEEP' || smc.sweep === 'BEARISH_BSL_SWEEP') {
    return 'Liquidity Sweep & Stop Hunt Reversal';
  }
  if (smc.fvg && adx.adx >= 20 && ((isBull && smc.fvg.type === 'BULLISH_FVG') || (!isBull && smc.fvg.type === 'BEARISH_FVG'))) {
    return 'Order Block & Fair Value Gap Continuation';
  }
  if (smc.rsiDivergence) {
    return 'RSI Divergence at Key HTF Levels';
  }
  if (bb.isSqueeze) {
    return 'Bollinger Band Squeeze & Outer-Band Mean Reversion';
  }
  if (adx.adx >= 23 && emaAligned !== 0) {
    return 'EMA 20 / 50 / 200 Dynamic Pullback';
  }
  if (adx.adx < 20 && (rsi >= 65 || rsi <= 35)) {
    return 'VWAP Standard Deviation Reversion (±2σ / ±3σ)';
  }
  return 'Multi-Timeframe S/R Flip';
}

function intervalDurationMs(interval) {
  switch (interval) {
    case '5m': return 5 * 60_000;
    case '15m': return 15 * 60_000;
    case '1h': return 60 * 60_000;
    case '4h': return 4 * 60 * 60_000;
    case '1d': return 24 * 60 * 60_000;
    default: return 15 * 60_000;
  }
}

function resampleTo4h(candles) {
  const buckets = new Map();
  const fourHoursMs = 4 * 60 * 60_000;
  for (const c of candles) {
    const bucketStart = Math.floor(c.time / fourHoursMs) * fourHoursMs;
    const prev = buckets.get(bucketStart);
    if (!prev) {
      buckets.set(bucketStart, {
        time: bucketStart,
        closeTime: bucketStart + fourHoursMs - 1,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume,
      });
    } else {
      prev.high = Math.max(prev.high, c.high);
      prev.low = Math.min(prev.low, c.low);
      prev.close = c.close;
      prev.volume += c.volume;
    }
  }
  return Array.from(buckets.values()).sort((a, b) => a.time - b.time);
}

const YAHOO_BASES = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

export async function fetchYahooFuturesCandles(symbol = 'GC=F', interval = '15m') {
  const key = `yfut:${symbol}:${interval}`;
  const hit = getCached(key, CACHE_TTL_MS);
  if (hit) return hit;

  const yahooIv = interval === '4h' ? '1h' : (INTERVAL_MAP[interval]?.yahoo || '15m');
  const range =
    interval === '5m' ? '5d'
    : interval === '15m' ? '1mo'
    : interval === '1h' ? '3mo'
    : interval === '4h' ? '6mo'
    : '2y';

  let payload = null;
  let lastError;
  for (const base of YAHOO_BASES) {
    try {
      payload = await fetchJson(
        `${base}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${yahooIv}&range=${range}`,
        7000
      );
      if (payload?.chart?.result?.[0]) break;
    } catch (error) {
      lastError = error;
    }
  }
  const result = payload?.chart?.result?.[0];
  if (!result) throw lastError || new Error(`No chart data returned for ${symbol}`);

  const meta = result.meta || {};
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0] || {};
  const stepMs = intervalDurationMs(interval === '4h' ? '1h' : interval);
  const rawBars = [];

  for (let i = 0; i < timestamps.length; i++) {
    const tSec = Number(timestamps[i]);
    const o = Number(quote.open?.[i]);
    const h = Number(quote.high?.[i]);
    const l = Number(quote.low?.[i]);
    const c = Number(quote.close?.[i]);
    const v = Number(quote.volume?.[i] ?? 0);
    if (!Number.isFinite(tSec) || ![o, h, l, c].every(Number.isFinite) || c <= 0 || h < l) continue;
    const tMs = tSec * 1000;
    rawBars.push({
      time: tMs,
      closeTime: tMs + stepMs - 1,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }

  const candles = interval === '4h' ? resampleTo4h(rawBars) : rawBars;
  const nowMs = Date.now();
  const completed = candles.filter((c) => c.closeTime < nowMs);
  const regularPrice = Number(meta.regularMarketPrice ?? completed[completed.length - 1]?.close ?? 0);
  const prevClose = Number(
    meta.chartPreviousClose ?? meta.previousClose ?? completed[Math.max(0, completed.length - 2)]?.close ?? regularPrice
  );
  const marketTimeSec = typeof meta.regularMarketTime === 'number' ? meta.regularMarketTime : null;
  const observedAt = marketTimeSec ? new Date(marketTimeSec * 1000).toISOString() : new Date().toISOString();

  // Compute trailing ~24h stats from completed bars when available
  const lookbackBars = interval === '1d' ? 2 : interval === '4h' ? 6 : interval === '1h' ? 24 : interval === '15m' ? 96 : 288;
  const recent = completed.slice(-Math.min(lookbackBars, completed.length));
  const high24h = recent.length ? Math.max(...recent.map((c) => c.high), regularPrice) : regularPrice;
  const low24h = recent.length ? Math.min(...recent.map((c) => c.low), regularPrice) : regularPrice;
  const volume24h = recent.reduce((sum, c) => sum + (Number(c.volume) || 0), 0);
  const refOpen = recent[0]?.open || prevClose || regularPrice;
  const changePct24h = refOpen > 0 ? ((regularPrice - refOpen) / refOpen) * 100 : 0;

  return setCached(key, {
    candles: completed,
    ticker: {
      symbol: meta.symbol || symbol,
      exchangeName: meta.exchangeName || 'CMX',
      marketState: meta.marketState || '',
      price: regularPrice,
      observedAt,
      changePct24h,
      high24h,
      low24h,
      volume24h,
    },
  });
}

// Reusable deterministic quantitative & SMC candle evaluator shared across Spot Proxy, COMEX Futures, and NinjaTrader MCP history.
export function computeTechnicalConfluence(candles, cfgLabel, flowFactor = null) {
  const closes = candles.map((c) => c.close);
  const lastBar = candles[candles.length - 1];
  const price = lastBar.close;
  const ema20Arr = calcEMA(closes, 20);
  const ema50Arr = calcEMA(closes, 50);
  const ema200Arr = calcEMA(closes, Math.min(200, closes.length));
  const ema20 = ema20Arr[ema20Arr.length - 1];
  const ema50 = ema50Arr[ema50Arr.length - 1];
  const ema200 = ema200Arr[ema200Arr.length - 1];
  const ema20Slope = ema20Arr.length > 5 ? ema20 - ema20Arr[ema20Arr.length - 6] : 0;

  const rsis = calcRSI(closes, 14);
  const rsi = rsis[rsis.length - 1];
  const prevRsi = rsis[rsis.length - 2] ?? rsi;

  const macd = calcMACD(closes);
  const macdNow = macd.macdLine[macd.macdLine.length - 1];
  const sigNow = macd.signalLine[macd.signalLine.length - 1];
  const histNow = macd.hist[macd.hist.length - 1];
  const histPrev = macd.hist[macd.hist.length - 2] ?? histNow;

  const atr = calcATR(candles, 14);
  const adx = calcADX(candles, 14);
  const bb = calcBollinger(closes, 20, 2);
  const vwap = calcVWAP(candles, cfgLabel === '1D' ? 30 : 48);
  const smc = detectSMC(candles, rsis);
  const regime = adx.adx >= 25 ? 'Trending' : adx.adx <= 18 ? 'Ranging' : 'Transitional';

  const factors = [];

  // 1. EMA Trend Stack (weight 24)
  let emaAligned = 0;
  let emaScore = 0;
  let emaDetail = '';
  if (price > ema20 && ema20 > ema50 && ema50 > ema200) {
    emaScore = 24;
    emaAligned = 1;
    emaDetail = 'Full bullish stack (Price > EMA20 > EMA50 > EMA200)';
  } else if (price < ema20 && ema20 < ema50 && ema50 < ema200) {
    emaScore = -24;
    emaAligned = -1;
    emaDetail = 'Full bearish stack (Price < EMA20 < EMA50 < EMA200)';
  } else if (price > ema50 && ema20 > ema50) {
    emaScore = 12;
    emaAligned = 1;
    emaDetail = 'Price & EMA20 holding above EMA50';
  } else if (price < ema50 && ema20 < ema50) {
    emaScore = -12;
    emaAligned = -1;
    emaDetail = 'Price & EMA20 below EMA50';
  } else {
    emaScore = ema20Slope > 0 ? 4 : -4;
    emaDetail = 'Mixed EMAs (consolidation / transition)';
  }
  factors.push({
    name: 'EMA Stack (20/50/200)',
    value: `${ema20.toFixed(2)} / ${ema50.toFixed(2)}`,
    bias: emaScore > 0 ? 'Bullish' : emaScore < 0 ? 'Bearish' : 'Neutral',
    score: emaScore,
    maxScore: 24,
    note: emaDetail,
  });

  // 2. RSI Momentum & Regime (weight 18)
  let rsiScore = 0;
  let rsiNote = '';
  if (smc.rsiDivergence === 'BULLISH') {
    rsiScore = 18;
    rsiNote = 'Bullish RSI divergence detected at recent swing low';
  } else if (smc.rsiDivergence === 'BEARISH') {
    rsiScore = -18;
    rsiNote = 'Bearish RSI divergence detected at recent swing high';
  } else if (rsi <= 30) {
    rsiScore = 14;
    rsiNote = 'Oversold (<30) — mean reversion bounce setup';
  } else if (rsi >= 70) {
    rsiScore = -14;
    rsiNote = 'Overbought (>70) — stretched momentum / pullback risk';
  } else if (rsi > 52 && rsi > prevRsi) {
    rsiScore = 10;
    rsiNote = 'Constructive rising momentum above 50';
  } else if (rsi < 48 && rsi < prevRsi) {
    rsiScore = -10;
    rsiNote = 'Weakening momentum below 50';
  } else {
    rsiScore = 0;
    rsiNote = 'Neutral mid-range momentum';
  }
  factors.push({
    name: 'RSI (14)',
    value: rsi.toFixed(1),
    bias: rsiScore > 0 ? 'Bullish' : rsiScore < 0 ? 'Bearish' : 'Neutral',
    score: rsiScore,
    maxScore: 18,
    note: rsiNote,
  });

  // 3. MACD Histogram & Cross (weight 16)
  let macdScore = 0;
  let macdNote = '';
  const bullCross = macdNow > sigNow && (macd.macdLine[macd.macdLine.length - 2] ?? 0) <= (macd.signalLine[macd.signalLine.length - 2] ?? 0);
  const bearCross = macdNow < sigNow && (macd.macdLine[macd.macdLine.length - 2] ?? 0) >= (macd.signalLine[macd.signalLine.length - 2] ?? 0);
  if (bullCross) {
    macdScore = 16;
    macdNote = 'Fresh bullish MACD crossover';
  } else if (bearCross) {
    macdScore = -16;
    macdNote = 'Fresh bearish MACD crossover';
  } else if (histNow > 0 && histNow >= histPrev) {
    macdScore = 10;
    macdNote = 'Bullish histogram expanding';
  } else if (histNow < 0 && histNow <= histPrev) {
    macdScore = -10;
    macdNote = 'Bearish histogram expanding';
  } else if (histNow > 0) {
    macdScore = 4;
    macdNote = 'Positive MACD but momentum cooling';
  } else {
    macdScore = -4;
    macdNote = 'Negative MACD but downside easing';
  }
  factors.push({
    name: 'MACD (12/26/9)',
    value: histNow.toFixed(2),
    bias: macdScore > 0 ? 'Bullish' : macdScore < 0 ? 'Bearish' : 'Neutral',
    score: macdScore,
    maxScore: 16,
    note: macdNote,
  });

  // 4. ADX Trend Strength & Directional Movement (weight 12)
  let adxScore = 0;
  let adxNote = '';
  if (adx.adx >= 22) {
    adxScore = adx.plusDI > adx.minusDI ? 12 : -12;
    adxNote = `${regime} regime (DI+ ${adx.plusDI.toFixed(1)} vs DI- ${adx.minusDI.toFixed(1)})`;
  } else {
    adxNote = `Low trend strength (${adx.adx.toFixed(1)}) — favors mean reversion`;
  }
  factors.push({
    name: 'ADX (14) Regime',
    value: `${adx.adx.toFixed(1)} (${regime})`,
    bias: adxScore > 0 ? 'Bullish' : adxScore < 0 ? 'Bearish' : 'Neutral',
    score: adxScore,
    maxScore: 12,
    note: adxNote,
  });

  // 5. VWAP & Bollinger Position (weight 10)
  let volScore = 0;
  let volNote = '';
  if (regime === 'Ranging' && price <= bb.lower) {
    volScore = 10;
    volNote = 'Testing lower Bollinger Band in ranging regime';
  } else if (regime === 'Ranging' && price >= bb.upper) {
    volScore = -10;
    volNote = 'Testing upper Bollinger Band in ranging regime';
  } else if (price > vwap.vwap) {
    volScore = 6;
    volNote = `Above rolling VWAP ($${vwap.vwap.toFixed(2)})${bb.isSqueeze ? ' · BB Squeeze active' : ''}`;
  } else {
    volScore = -6;
    volNote = `Below rolling VWAP ($${vwap.vwap.toFixed(2)})${bb.isSqueeze ? ' · BB Squeeze active' : ''}`;
  }
  factors.push({
    name: 'VWAP & Bollinger',
    value: `${(bb.percentB * 100).toFixed(0)}%B`,
    bias: volScore > 0 ? 'Bullish' : volScore < 0 ? 'Bearish' : 'Neutral',
    score: volScore,
    maxScore: 10,
    note: volNote,
  });

  // 6. SMC Structure: Sweeps, BOS, FVG (weight 12)
  let smcScore = 0;
  const smcParts = [];
  if (smc.sweep === 'BULLISH_SSL_SWEEP') {
    smcScore += 10;
    smcParts.push('Bullish SSL liquidity sweep');
  } else if (smc.sweep === 'BEARISH_BSL_SWEEP') {
    smcScore -= 10;
    smcParts.push('Bearish BSL liquidity sweep');
  }
  if (smc.bos === 'BULLISH_BOS') {
    smcScore += 6;
    smcParts.push('Bullish BOS');
  } else if (smc.bos === 'BEARISH_BOS') {
    smcScore -= 6;
    smcParts.push('Bearish BOS');
  }
  if (smc.fvg?.type === 'BULLISH_FVG') {
    smcScore += 4;
    smcParts.push(`Bullish FVG ($${smc.fvg.low.toFixed(2)}–$${smc.fvg.high.toFixed(2)})`);
  } else if (smc.fvg?.type === 'BEARISH_FVG') {
    smcScore -= 4;
    smcParts.push(`Bearish FVG ($${smc.fvg.low.toFixed(2)}–$${smc.fvg.high.toFixed(2)})`);
  }
  smcScore = Math.max(-12, Math.min(12, smcScore));
  factors.push({
    name: 'SMC Structure',
    value: smc.sweep ? smc.sweep.replace(/_/g, ' ') : smc.bos ? smc.bos.replace(/_/g, ' ') : 'Consolidating',
    bias: smcScore > 0 ? 'Bullish' : smcScore < 0 ? 'Bearish' : 'Neutral',
    score: smcScore,
    maxScore: 12,
    note: smcParts.length ? smcParts.join(' · ') : `Range $${smc.swingLow?.toFixed(2) ?? '—'} – $${smc.swingHigh?.toFixed(2) ?? '—'}`,
  });

  if (flowFactor) factors.push(flowFactor);

  const rawScore = factors.reduce((sum, f) => sum + f.score, 0);
  const score = Math.max(-100, Math.min(100, Math.round(rawScore)));
  const verdict = classifyVerdict(score);
  const confidence = Math.min(95, Math.max(20, Math.round(Math.abs(score) * 0.9 + 20)));
  const direction = verdict.includes('SELL') ? 'SHORT' : 'LONG';
  const stopDist = Math.max(atr * 1.5, price * 0.002);
  const round = (v) => Number(v.toFixed(2));
  const stopLoss = round(direction === 'LONG' ? price - stopDist : price + stopDist);
  const tp1 = round(direction === 'LONG' ? price + stopDist * 1.5 : price - stopDist * 1.5);
  const tp2 = round(direction === 'LONG' ? price + stopDist * 2.5 : price - stopDist * 2.5);
  const tp3 = round(direction === 'LONG' ? price + stopDist * 3.5 : price - stopDist * 3.5);
  const matchedStrategy = selectStrategy(smc, bb, adx, emaAligned, rsi, verdict);

  const atrPct = price > 0 ? Number(((atr / price) * 100).toFixed(3)) : 0;
  let volumeRatio = 1;
  if (candles.length >= 25) {
    const recentCompleted = candles.slice(-3);
    const baseline = candles.slice(-23, -3);
    const recentAvg = recentCompleted.reduce((sum, c) => sum + (Number(c.volume) || 0), 0) / recentCompleted.length;
    const baseAvg = baseline.reduce((sum, c) => sum + (Number(c.volume) || 0), 0) / baseline.length;
    volumeRatio = baseAvg > 0 ? Number((recentAvg / baseAvg).toFixed(2)) : 1;
  }

  return {
    lastBar,
    price,
    score,
    verdict,
    confidence,
    direction,
    regime,
    matchedStrategy,
    factors,
    levels: {
      entry: round(price),
      stopLoss,
      tp1,
      tp2,
      tp3,
      atr: round(atr),
      stopDistance: round(stopDist),
      stopPct: Number(((stopDist / price) * 100).toFixed(2)),
      rrTP1: 1.5,
      rrTP2: 2.5,
      rrTP3: 3.5,
    },
    indicators: {
      ema20: round(ema20),
      ema50: round(ema50),
      ema200: round(ema200),
      rsi: Number(rsi.toFixed(1)),
      macdHist: Number(histNow.toFixed(3)),
      adx: Number(adx.adx.toFixed(1)),
      vwap: round(vwap.vwap),
      bbUpper: round(bb.upper),
      bbLower: round(bb.lower),
      bbWidthPct: Number(bb.widthPct.toFixed(2)),
      bbSqueeze: bb.isSqueeze,
      swingHigh: smc.swingHigh ? round(smc.swingHigh) : null,
      swingLow: smc.swingLow ? round(smc.swingLow) : null,
      sweep: smc.sweep,
      fvg: smc.fvg,
      bos: smc.bos,
      rsiDivergence: smc.rsiDivergence,
      atrPct,
      volumeRatio,
    },
  };
}

function buildMacroAssessment(extra, quotePrice, now = new Date()) {
  const nowMs = now.getTime();
  const hydratedMacro = extra
    ? {
        dxy: hydrateMacroSnapshot(extra.dxy, nowMs),
        us10y: hydrateMacroSnapshot(extra.us10y, nowMs),
        comex: hydrateMacroSnapshot(extra.comex, nowMs),
      }
    : null;
  const macroItems = hydratedMacro
    ? [hydratedMacro.comex, hydratedMacro.dxy, hydratedMacro.us10y].filter(Boolean)
    : [];
  const { weekend: isWeekendClosed, sessionBreak } = goldSessionStatus(now);
  const isMacroStale = macroItems.length !== 3 || macroItems.some((m) => m.isStale);
  const comexTimestamp = Date.parse(hydratedMacro?.comex?.updatedAt || '');
  const comexStale = !Number.isFinite(comexTimestamp) || nowMs - comexTimestamp > 30 * 60_000 || comexTimestamp > nowMs + 60000;
  const isSpotOpen = !isWeekendClosed && !sessionBreak && Boolean(hydratedMacro?.comex) && !comexStale;

  const lastMacroTimestamp =
    hydratedMacro?.comex?.updatedAt ||
    hydratedMacro?.dxy?.updatedAt ||
    hydratedMacro?.us10y?.updatedAt ||
    null;
  const formattedLastMacro = lastMacroTimestamp
    ? `${lastMacroTimestamp.slice(0, 16).replace('T', ' ')} UTC`
    : null;

  let flowScore = 0;
  let flowVal = 'N/A';
  let flowNote = 'Macro flow data temporarily unavailable';
  if (hydratedMacro) {
    const dxyPct = hydratedMacro.dxy?.changePct ?? 0;
    const tnxPct = hydratedMacro.us10y?.changePct ?? 0;
    if (!isSpotOpen || isMacroStale) {
      flowScore = 0;
      flowVal = `DXY ${dxyPct >= 0 ? '+' : ''}${dxyPct.toFixed(2)}% (stale)`;
      flowNote = `Macro closed/stale${formattedLastMacro ? ` (last tick ${formattedLastMacro})` : ''} — excluded from score`;
    } else {
      flowVal = `DXY ${dxyPct >= 0 ? '+' : ''}${dxyPct.toFixed(2)}%`;
      const combinedHeadwind = dxyPct + tnxPct * 0.5;
      if (combinedHeadwind <= -0.35) {
        flowScore = 8;
        flowNote = `Weakening USD & yields tailwind (US10Y ${hydratedMacro.us10y?.price?.toFixed(2) ?? '—'}%)`;
      } else if (combinedHeadwind >= 0.35) {
        flowScore = -8;
        flowNote = `Stronger USD & yields headwind (US10Y ${hydratedMacro.us10y?.price?.toFixed(2) ?? '—'}%)`;
      } else {
        flowNote = `Balanced macro backdrop (US10Y ${hydratedMacro.us10y?.price?.toFixed(2) ?? '—'}%)`;
      }
    }
  }
  const flowFactor = {
    name: 'DXY & US 10Y Overlay',
    value: flowVal,
    bias: flowScore > 0 ? 'Bullish' : flowScore < 0 ? 'Bearish' : 'Neutral',
    score: flowScore,
    maxScore: 8,
    note: flowNote,
  };

  return {
    hydratedMacro,
    isWeekendClosed,
    sessionBreak,
    isMacroStale,
    isSpotOpen,
    lastMacroTimestamp,
    flowFactor,
    quotePrice,
  };
}

export async function analyzeAssetSignal(_asset = 'XAUUSD', interval = '15m') {
  if (!SUPPORTED_INTERVALS.includes(interval)) throw new Error('Unsupported interval');
  const cfg = INTERVAL_MAP[interval];
  const normAsset = 'XAUUSD';
  const symbol = 'PAXGUSDT';

  const [rawCandles, ticker, extra] = await Promise.all([
    fetchBinanceKlines(symbol, cfg.binance, 220),
    fetchBinance24h(symbol),
    fetchGoldMacro(),
  ]);

  const nowMsForBars = Date.now();
  const candles = rawCandles.filter(c => c.closeTime < nowMsForBars);
  if (candles.length < 200) {
    throw new Error(`Insufficient live candles for ${normAsset} (${cfg.label}).`);
  }

  const macroCtx = buildMacroAssessment(extra, ticker.price, new Date());
  const round = (v) => Number(v.toFixed(2));
  const comexPrice = macroCtx.hydratedMacro?.comex?.price ?? null;
  const proxyGapUsd =
    comexPrice && comexPrice > 0 ? Number((ticker.price - comexPrice).toFixed(2)) : null;
  const proxyGapPct =
    comexPrice && comexPrice > 0 ? Number((((ticker.price - comexPrice) / comexPrice) * 100).toFixed(2)) : null;

  let marketLabel = 'Markets Open';
  let marketNote = 'PAXG proxy and macro feeds are available. COMEX and spot broker prices are not execution quotes.';
  if (macroCtx.isWeekendClosed) {
    marketLabel = 'Spot Gold / COMEX Closed (Weekend)';
    marketNote =
      'Real Spot Gold and COMEX futures are closed for the weekend. Signals below are derived solely from thin 24/7 Binance PAXGUSDT proxy candles.';
  } else if (macroCtx.sessionBreak) {
    marketLabel = 'Normal COMEX daily trading break';
    marketNote = 'Confirmed alerts are blocked during the normal futures session break.';
  } else if (!macroCtx.isSpotOpen) {
    marketLabel = 'COMEX feed unavailable or stale';
    marketNote =
      'No sufficiently recent COMEX snapshot. Market state is unverified; confirmed alerts are blocked.';
  } else if (macroCtx.isMacroStale) {
    marketLabel = 'Macro Feed Delayed / Closed';
    marketNote =
      'One or more macro benchmarks (DXY / US10Y) are stale and have been excluded from the confluence score.';
  }

  const marketStatus = {
    isSpotOpen: macroCtx.isSpotOpen,
    isWeekendClosed: macroCtx.isWeekendClosed,
    isMacroStale: macroCtx.isMacroStale,
    label: marketLabel,
    note: marketNote,
    lastMacroTimestamp: macroCtx.lastMacroTimestamp,
    proxyGapUsd,
    proxyGapPct,
  };

  const analysis = computeTechnicalConfluence(candles, cfg.label, macroCtx.flowFactor);

  return {
    asset: normAsset,
    symbolLabel: 'XAU/USD',
    dataSource: 'Binance PAXGUSDT (24/7 Gold Proxy) + COMEX/Macro',
    interval: cfg.label,
    intervalKey: interval,
    updatedAt: new Date().toISOString(),
    candleCloseAt: new Date(analysis.lastBar.closeTime + 1).toISOString(),
    candleClose: round(analysis.lastBar.close),
    candleOpen: round(analysis.lastBar.open),
    quoteObservedAt: new Date(ticker.observedAt).toISOString(),
    quotePrice: round(ticker.price),
    price: round(ticker.price),
    changePct24h: Number((ticker?.changePct24h || 0).toFixed(2)),
    high24h: round(ticker?.high24h || analysis.price),
    low24h: round(ticker?.low24h || analysis.price),
    volume24h: Math.round(ticker?.volume24h || 0),
    verdict: analysis.verdict,
    direction: analysis.direction,
    score: analysis.score,
    confidence: analysis.confidence,
    regime: analysis.regime,
    matchedStrategy: analysis.matchedStrategy,
    levels: analysis.levels,
    indicators: analysis.indicators,
    macro: macroCtx.hydratedMacro,
    marketStatus,
    factors: analysis.factors,
  };
}

export async function analyzeGoldFuturesSignal(interval = '15m') {
  if (!SUPPORTED_INTERVALS.includes(interval)) throw new Error('Unsupported interval');
  const cfg = INTERVAL_MAP[interval];

  const [futuresData, spotTicker, extra] = await Promise.all([
    fetchYahooFuturesCandles('GC=F', interval),
    fetchBinance24h('PAXGUSDT').catch(() => null),
    fetchGoldMacro(),
  ]);

  const { candles, ticker } = futuresData;
  if (candles.length < 60) {
    throw new Error(`Insufficient live COMEX GC=F candles (${candles.length}) for ${cfg.label}.`);
  }

  const macroCtx = buildMacroAssessment(extra, ticker.price, new Date());
  const analysis = computeTechnicalConfluence(candles, cfg.label, macroCtx.flowFactor);
  const round = (v) => Number(v.toFixed(2));
  const basisUsd = spotTicker?.price ? round(ticker.price - spotTicker.price) : null;
  const basisPct = spotTicker?.price ? Number((((ticker.price - spotTicker.price) / spotTicker.price) * 100).toFixed(2)) : null;

  const stopDist = analysis.levels.stopDistance;
  return {
    instrument: 'GC=F',
    symbolLabel: 'COMEX Gold Futures (GC / MGC)',
    dataSource: 'COMEX GC=F Real Futures OHLCV (Public Exchange Feed)',
    sourceType: 'COMEX_PUBLIC',
    exchange: ticker.exchangeName || 'COMEX (CMX)',
    interval: cfg.label,
    intervalKey: interval,
    updatedAt: new Date().toISOString(),
    candleCloseAt: new Date(analysis.lastBar.closeTime + 1).toISOString(),
    candleClose: round(analysis.lastBar.close),
    quoteObservedAt: ticker.observedAt,
    price: round(ticker.price),
    spotProxyPrice: spotTicker?.price ? round(spotTicker.price) : null,
    basisUsd,
    basisPct,
    changePct24h: Number((ticker.changePct24h || 0).toFixed(2)),
    high24h: round(ticker.high24h),
    low24h: round(ticker.low24h),
    volume24h: Math.round(ticker.volume24h || 0),
    barsAnalyzed: candles.length,
    isMarketOpen: !macroCtx.isWeekendClosed && !macroCtx.sessionBreak,
    isWeekendClosed: macroCtx.isWeekendClosed,
    sessionBreak: macroCtx.sessionBreak,
    verdict: analysis.verdict,
    direction: analysis.direction,
    score: analysis.score,
    confidence: analysis.confidence,
    regime: analysis.regime,
    matchedStrategy: analysis.matchedStrategy,
    levels: analysis.levels,
    indicators: analysis.indicators,
    factors: analysis.factors,
    contractRisk: {
      mgcStopRiskUsd: round(stopDist * 10),
      gcStopRiskUsd: round(stopDist * 100),
      mgcTp2Usd: round(stopDist * 2.5 * 10),
      gcTp2Usd: round(stopDist * 2.5 * 100),
    },
  };
}

let futuresScanInFlight = null;
export async function runFuturesScanner() {
  const cached = getCached('futures_scanner', CACHE_TTL_MS);
  if (cached) return cached;
  if (futuresScanInFlight) return futuresScanInFlight;
  futuresScanInFlight = (async () => {
    const timeframes = await Promise.all(
      SUPPORTED_INTERVALS.map(async (iv) => {
        const sig = await analyzeGoldFuturesSignal(iv);
        return {
          signal: sig,
          intervalKey: iv,
          interval: sig.interval,
          price: sig.price,
          verdict: sig.verdict,
          score: sig.score,
          confidence: sig.confidence,
          regime: sig.regime,
          rsi: sig.indicators.rsi,
          adx: sig.indicators.adx,
          matchedStrategy: sig.matchedStrategy,
          levels: sig.levels,
        };
      })
    );
    return setCached('futures_scanner', {
      updatedAt: new Date().toISOString(),
      instrument: 'GC=F',
      timeframes,
    });
  })();
  try {
    return await futuresScanInFlight;
  } finally {
    futuresScanInFlight = null;
  }
}

let scanInFlight = null;
export async function runMultiTimeframeScanner() {
  const cached = getCached('scanner', CACHE_TTL_MS);
  if (cached) return cached;
  if (scanInFlight) return scanInFlight;
  scanInFlight = computeScanner();
  try { return setCached('scanner', await scanInFlight); }
  finally { scanInFlight = null; }
}

async function computeScanner() {
  const results = await Promise.all(
    ['XAUUSD'].map(async (asset) => {
      const timeframes = await Promise.all(
        SUPPORTED_INTERVALS.map(async (iv) => {
          const sig = await analyzeAssetSignal(asset, iv);
          return {
            signal: sig,
            intervalKey: iv,
            interval: sig.interval,
            price: sig.price,
            verdict: sig.verdict,
            score: sig.score,
            confidence: sig.confidence,
            regime: sig.regime,
            rsi: sig.indicators.rsi,
            adx: sig.indicators.adx,
            matchedStrategy: sig.matchedStrategy,
            levels: sig.levels,
          };
        })
      );
      return { asset, timeframes };
    })
  );
  return {
    updatedAt: new Date().toISOString(),
    assets: results,
  };
}
