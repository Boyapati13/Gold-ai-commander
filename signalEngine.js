// COMEX GC=F technical research engine. Public rolling futures quotes are delayed, not executable.
import { parseGoldFuturesHistory } from "./historicalFutures.js";

const INTERVAL_MAP = { '5m': {label:'5m'}, '15m': {label:'15m'}, '1h': {label:'1H'}, '4h': {label:'4H'}, '1d': {label:'1D'} };

export const SUPPORTED_INTERVALS = ['5m', '15m', '1h', '4h', '1d'];

// Short-lived cache so rapid UI refreshes stay snappy and polite to upstream APIs
const cache = new Map();
const CACHE_TTL_MS = 30_000;
const MACRO_TTL_MS = 30_000;
const STALE_MACRO_HOURS = 4;

const IS_BROWSER = typeof window !== 'undefined';
const nativeHttp = typeof window !== 'undefined' && Boolean(window.Capacitor?.isNativePlatform?.());
async function fetchJson(url, timeoutMs = 6000) {
  const options = {
    signal: AbortSignal.timeout(timeoutMs),
  };
  if (!IS_BROWSER || nativeHttp) {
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

let macroInFlight = null;
async function fetchGoldMacro() {
  const key = 'gold_macro';
  const hit = getCached(key, MACRO_TTL_MS);
  if (hit) return hit;
  if (macroInFlight) return macroInFlight;
  macroInFlight = Promise.all([
    fetchYahooSnapshot('DX-Y.NYB'),
    fetchYahooSnapshot('^TNX'),
    fetchYahooSnapshot('GC=F'),
  ]).then(([dxy,us10y,comex]) => setCached(key,{dxy,us10y,comex}));
  try {return await macroInFlight;} finally {macroInFlight=null;}
}

// --- Core Signal Analysis & Level Generation ---

function classifyVerdict(score) {
  // Thresholds scaled for cleaner research-aligned score (max ~70)
  if (score >= 40) return 'STRONG BUY';
  if (score >= 18) return 'BUY';
  if (score <= -40) return 'STRONG SELL';
  if (score <= -18) return 'SELL';
  return 'NEUTRAL';
}

function selectStrategy(_smc, _bb, _adx, _emaAligned, _rsi, verdict) {
  if (!verdict || verdict === 'NEUTRAL') return 'Flat — wait for a daily close through the 20-day high or low';
  return '20-day liquidity breakout with the 20/50 trend';
}

const YAHOO_BASES = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];
const LISTED_FUTURES = {
  'GC=F': {
    symbolLabel: 'COMEX Gold Futures (rolling GC=F)',
    dataSource: 'Yahoo Finance COMEX GC=F (delayed public research)',
    sourceType: 'COMEX_PUBLIC',
    exchangeFallback: 'COMEX (CMX)',
    freshLabel: 'COMEX public delayed — research only',
    staleLabel: 'COMEX public quote stale or session closed',
    note: 'Rolling GC=F market research only; not an executable fixed-expiry GC/MGC bid/ask. Confirmed trade alerts are blocked.',
    unavailable: 'COMEX GC=F feed unavailable',
    point: 100,
    micro: 10,
  },
  'NQ=F': {
    symbolLabel: 'CME Nasdaq-100 Futures (rolling NQ=F)',
    dataSource: 'Yahoo Finance CME NQ=F (delayed public research)',
    sourceType: 'CME_PUBLIC',
    exchangeFallback: 'CME',
    freshLabel: 'CME public delayed — research only',
    staleLabel: 'CME public quote stale or session closed',
    note: 'Rolling NQ=F research only; not an executable fixed-expiry NQ/MNQ bid/ask. A separate order from gold.',
    unavailable: 'CME NQ=F feed unavailable',
    point: 20,
    micro: 2,
  },
};

// Share exactly the same completed-bar validation as historical backtests.
export async function fetchYahooFuturesCandles(symbol = 'GC=F', interval = '15m') {
  const book = LISTED_FUTURES[symbol];
  if (!book || !SUPPORTED_INTERVALS.includes(interval)) throw new Error('Unsupported COMEX instrument or timeframe');
  const key = `yfut:${symbol}:${interval}`;
  const hit = getCached(key, CACHE_TTL_MS);
  if (hit) return hit;
  const yahooIv = interval === '4h' ? '1h' : interval;
  const range = ({'5m':'60d','15m':'60d','1h':'2y','4h':'2y','1d':'10y'})[interval];
  let lastError;
  for (const base of YAHOO_BASES) {
    try {
      const payload = await fetchJson(`${base}/v8/finance/chart/${encodeURIComponent(symbol)}?interval=${yahooIv}&range=${range}`, 10000);
      const {candles, quoteObservedAt, quality} = parseGoldFuturesHistory(payload, interval, Date.now(), symbol);
      const meta = payload.chart.result[0].meta;
      const price = meta.regularMarketPrice;
      if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0 ||
          !quoteObservedAt || Date.parse(quoteObservedAt) > Date.now() + 60000) {
        throw new Error(`${symbol} quote missing a valid price or provider timestamp`);
      }
      const observed = Date.parse(quoteObservedAt);
      const recent = candles.filter(c => c.closeTime >= observed - 86400000);
      const previous = recent[0]?.open;
      return setCached(key, {candles, quality, ticker: {
        symbol, exchangeName:meta.exchangeName || book.exchangeFallback, marketState:meta.marketState || '',
        price, observedAt:quoteObservedAt,
        changePct24h: previous ? (price-previous)/previous*100 : 0,
        high24h: Math.max(price,...recent.map(c=>c.high)),
        low24h: Math.min(price,...recent.map(c=>c.low)),
        volume24h: recent.reduce((sum,c)=>sum+c.volume,0),
      }});
    } catch (error) { lastError=error; }
  }
  throw new Error(`${book.unavailable}: ${lastError?.message || 'feed error'}. No proxy substituted.`);
}

function lastTwoAtr(candles, period) {
  if (candles.length < period + 2) return [0, 0];
  const trs = [];
  for (let i = 1; i < candles.length; i++) {
    const c = candles[i];
    const p = candles[i - 1];
    trs.push(Math.max(c.high - c.low, Math.abs(c.high - p.close), Math.abs(c.low - p.close)));
  }
  let atr = 0;
  for (let i = 0; i < period; i++) atr += trs[i];
  atr /= period;
  let prev = atr;
  for (let i = period; i < trs.length; i++) {
    prev = atr;
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return [prev, atr];
}

function isDailyResearchLabel(label) {
  return String(label || '').toLowerCase().replace(/\s+/g, '') === '1d';
}
// Cleaner research-aligned confluence (prioritizes HTF EMA trend; confirmation-only oscillators; SMC only when aligned)
function computeCleanConfluence(price, ema20, ema50, ema200, rsi, prevRsi, macdNow, sigNow, histNow, histPrev, adx, vwap, smc) {
  let score = 0;
  const notes = [];

  // 1. Primary: EMA Trend Stack (max 32) — strongest edge on gold
  let emaBias = 0;
  if (price > ema20 && ema20 > ema50 && ema50 > ema200) {
    score += 32;
    emaBias = 1;
    notes.push('Full bullish EMA stack');
  } else if (price < ema20 && ema20 < ema50 && ema50 < ema200) {
    score -= 32;
    emaBias = -1;
    notes.push('Full bearish EMA stack');
  } else if (price > ema50 && ema20 > ema50) {
    score += 16;
    emaBias = 1;
    notes.push('Above EMA50 with rising EMA20');
  } else if (price < ema50 && ema20 < ema50) {
    score -= 16;
    emaBias = -1;
    notes.push('Below EMA50 with falling EMA20');
  }

  // 2. RSI as momentum confirmation only (max 8) — no pure OB/OS
  if (emaBias > 0 && rsi > 50 && rsi > prevRsi) {
    score += 8;
    notes.push('RSI rising above 50 with trend');
  } else if (emaBias < 0 && rsi < 50 && rsi < prevRsi) {
    score -= 8;
    notes.push('RSI falling below 50 with trend');
  } else if (smc.rsiDivergence === 'BULLISH' && emaBias >= 0) {
    score += 6;
    notes.push('Bullish divergence (aligned/neutral)');
  } else if (smc.rsiDivergence === 'BEARISH' && emaBias <= 0) {
    score -= 6;
    notes.push('Bearish divergence (aligned/neutral)');
  }

  // 3. MACD confirmation (max 10)
  const bullCross = macdNow > sigNow && histPrev <= 0;
  const bearCross = macdNow < sigNow && histPrev >= 0;
  if ((bullCross || (histNow > 0 && histNow > histPrev)) && emaBias >= 0) {
    score += 10;
    notes.push('MACD bullish confirmation');
  } else if ((bearCross || (histNow < 0 && histNow < histPrev)) && emaBias <= 0) {
    score -= 10;
    notes.push('MACD bearish confirmation');
  }

  // 4. ADX regime strength (max 10) — only when direction matches
  if (adx.adx >= 22) {
    if (adx.plusDI > adx.minusDI && emaBias > 0) {
      score += 10;
      notes.push('ADX confirms uptrend');
    } else if (adx.minusDI > adx.plusDI && emaBias < 0) {
      score -= 10;
      notes.push('ADX confirms downtrend');
    }
  }

  // 5. VWAP position (max 6) — secondary
  if (price > vwap && emaBias >= 0) {
    score += 6;
    notes.push('Above VWAP');
  } else if (price < vwap && emaBias <= 0) {
    score -= 6;
    notes.push('Below VWAP');
  }

  // 6. SMC only when aligned with EMA bias (max 8)
  if (emaBias > 0 && (smc.sweep === 'BULLISH_SSL_SWEEP' || smc.bos === 'BULLISH_BOS')) {
    score += 8;
    notes.push('SMC structure aligned long');
  } else if (emaBias < 0 && (smc.sweep === 'BEARISH_BSL_SWEEP' || smc.bos === 'BEARISH_BOS')) {
    score -= 8;
    notes.push('SMC structure aligned short');
  }

  return { score: Math.max(-100, Math.min(100, Math.round(score))), notes };
}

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

  // Decision is a daily close through the prior 20-day high or low,
  // and only in the direction of the 20/50 trend. One position.
  // Sweeps and intraday bars cannot open a verdict.
  const prior = candles.slice(-21, -1);
  const priorHigh = prior.length >= 20 ? Math.max(...prior.map((c) => c.high)) : null;
  const priorLow = prior.length >= 20 ? Math.min(...prior.map((c) => c.low)) : null;
  const trendUp = price > ema20 && ema20 > ema50;
  const trendDown = price < ema20 && ema20 < ema50;
  const longBreak = priorHigh !== null && price > priorHigh && trendUp;
  const shortBreak = priorLow !== null && price < priorLow && trendDown;
  const daily = isDailyResearchLabel(cfgLabel);
  let decisionScore = 0;
  let decisionNote = 'Flat. No daily close through the 20-day high or low.';
  if (!daily) {
    decisionNote = 'Intraday is context only. A qualified signal is a daily close through the 20-day high or low with the 20/50 trend.';
  } else if (longBreak) {
    decisionScore = 28;
    decisionNote = 'Daily close broke the prior 20-day high and the 20-day average is above the 50-day.';
  } else if (shortBreak) {
    decisionScore = -28;
    decisionNote = 'Daily close broke the prior 20-day low and the 20-day average is below the 50-day.';
  } else if (priorHigh !== null && (price > priorHigh || price < priorLow)) {
    decisionNote = 'The 20-day level broke without the 20/50 trend. Staying flat.';
  } else {
    decisionNote = 'Daily close is still inside the prior 20 days. Staying flat.';
  }
  factors.push({
    name: 'Qualified setup',
    value: decisionScore === 0 ? 'Flat' : decisionScore > 0 ? 'Long breakout' : 'Short breakout',
    bias: decisionScore > 0 ? 'Bullish' : decisionScore < 0 ? 'Bearish' : 'Neutral',
    score: decisionScore === 0 ? 0 : decisionScore > 0 ? 1 : -1,
    maxScore: 1,
    note: decisionNote,
  });
  const score = Math.max(-100, Math.min(100, Math.round(decisionScore)));
  const verdict = classifyVerdict(score);
  const confidence = Math.min(95, Math.max(20, Math.round(Math.abs(score) * 0.9 + 20)));
  const direction = verdict.includes('SELL') ? 'SHORT' : 'LONG';
  const barExtreme = direction === 'LONG' ? price - lastBar.low : lastBar.high - price;
  const stopDist = Math.max(atr * 1.5, barExtreme, price * 0.002);
  const round = (v) => Number(v.toFixed(2));
  const stopLoss = round(direction === 'LONG' ? price - stopDist : price + stopDist);
  const tp1 = round(direction === 'LONG' ? price + stopDist * 2 : price - stopDist * 2);
  const tp2 = round(direction === 'LONG' ? price + stopDist * 3 : price - stopDist * 3);
  const tp3 = round(direction === 'LONG' ? price + stopDist * 4 : price - stopDist * 4);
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
      rrTP1: 2,
      rrTP2: 3,
      rrTP3: 4,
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

function packListedSignal(symbol, interval, futuresData, analysis, session) {
  const book = LISTED_FUTURES[symbol];
  const { ticker } = futuresData;
  const round = (v) => Number(v.toFixed(2));
  const stopDist = analysis.levels.stopDistance;
  return {
    asset: symbol,
    instrument: symbol,
    symbolLabel: book.symbolLabel,
    dataSource: book.dataSource,
    sourceType: book.sourceType,
    exchange: ticker.exchangeName || book.exchangeFallback,
    interval: INTERVAL_MAP[interval].label,
    intervalKey: interval,
    updatedAt: new Date().toISOString(),
    candleCloseAt: new Date(analysis.lastBar.closeTime + 1).toISOString(),
    candleClose: round(analysis.lastBar.close),
    candleOpen: round(analysis.lastBar.open),
    quotePrice: round(ticker.price),
    macro: session.macro,
    marketStatus: session.marketStatus,
    quoteObservedAt: ticker.observedAt,
    price: round(ticker.price),
    spotProxyPrice: null,
    basisUsd: null,
    basisPct: null,
    changePct24h: Number((ticker.changePct24h || 0).toFixed(2)),
    high24h: round(ticker.high24h),
    low24h: round(ticker.low24h),
    volume24h: Math.round(ticker.volume24h || 0),
    barsAnalyzed: futuresData.candles.length,
    isMarketOpen: session.marketStatus.isSpotOpen,
    isWeekendClosed: session.isWeekendClosed,
    sessionBreak: session.sessionBreak,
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
      mgcStopRiskUsd: round(stopDist * book.micro),
      gcStopRiskUsd: round(stopDist * book.point),
      mgcTp2Usd: round(stopDist * 2 * book.micro),
      gcTp2Usd: round(stopDist * 2 * book.point),
    },
  };
}

export async function analyzeAssetSignal(asset = 'GC=F', interval = '15m') {
  if (asset !== 'GC=F' && asset !== 'NQ=F') throw new Error('Primary signals require COMEX GC=F; no spot/token substitution.');
  if (asset === 'NQ=F') return analyzeNasdaqFuturesSignal(interval);
  return analyzeGoldFuturesSignal(interval);
}

export async function analyzeNasdaqFuturesSignal(interval = '1d') {
  if (!SUPPORTED_INTERVALS.includes(interval)) throw new Error('Unsupported interval');
  const futuresData = await fetchYahooFuturesCandles('NQ=F', interval);
  if (futuresData.candles.length < 200) throw new Error(`Insufficient completed NQ=F candles (${futuresData.candles.length}) for ${INTERVAL_MAP[interval].label}; EMA200 requires 200.`);
  const analysis = computeTechnicalConfluence(futuresData.candles, INTERVAL_MAP[interval].label, null);
  const book = LISTED_FUTURES['NQ=F'];
  const quoteDelaySeconds = Math.max(0, Math.floor((Date.now() - Date.parse(futuresData.ticker.observedAt)) / 1000));
  const sessionFresh = quoteDelaySeconds <= 1800 && !['CLOSED', 'POST', 'PRE'].includes(futuresData.ticker.marketState);
  return packListedSignal('NQ=F', interval, futuresData, analysis, {
    macro: null,
    isWeekendClosed: false,
    sessionBreak: false,
    marketStatus: {
      isSpotOpen: sessionFresh, isWeekendClosed: false, isMacroStale: false,
      label: sessionFresh ? book.freshLabel : book.staleLabel,
      note: book.note,
      lastMacroTimestamp: null, proxyGapUsd: null, proxyGapPct: null,
      executionEligible: false, brokerVerified: false, quoteDelaySeconds,
    },
  });
}

export async function analyzeGoldFuturesSignal(interval = '15m') {
  if (!SUPPORTED_INTERVALS.includes(interval)) throw new Error('Unsupported interval');
  const cfg = INTERVAL_MAP[interval];
  const [futuresData, extra] = await Promise.all([
    fetchYahooFuturesCandles('GC=F', interval),
    fetchGoldMacro(),
  ]);
  const { candles, ticker } = futuresData;
  if (candles.length < 200) throw new Error(`Insufficient completed GC=F candles (${candles.length}) for ${cfg.label}; EMA200 requires 200.`);
  const macroCtx = buildMacroAssessment(extra, ticker.price, new Date());
  const analysis = computeTechnicalConfluence(candles, cfg.label, macroCtx.flowFactor);
  const quoteDelaySeconds = Math.max(0, Math.floor((Date.now() - Date.parse(ticker.observedAt))/1000));
  const sessionFresh = !macroCtx.isWeekendClosed && !macroCtx.sessionBreak && quoteDelaySeconds <= 1800 && !['CLOSED','POST','PRE'].includes(ticker.marketState);
  const book = LISTED_FUTURES['GC=F'];
  return packListedSignal('GC=F', interval, futuresData, analysis, {
    macro: macroCtx.hydratedMacro,
    isWeekendClosed: macroCtx.isWeekendClosed,
    sessionBreak: macroCtx.sessionBreak,
    marketStatus: {
      isSpotOpen: sessionFresh, isWeekendClosed: macroCtx.isWeekendClosed, isMacroStale: macroCtx.isMacroStale,
      label: sessionFresh ? book.freshLabel : book.staleLabel,
      note: book.note,
      lastMacroTimestamp: macroCtx.lastMacroTimestamp, proxyGapUsd: null, proxyGapPct: null,
      executionEligible: false, brokerVerified: false, quoteDelaySeconds,
    },
  });
}

let futuresScanInFlight = null;
export async function runFuturesScanner() {
  const cached = getCached('futures_scanner', CACHE_TTL_MS);
  if (cached) return cached;
  if (futuresScanInFlight) return futuresScanInFlight;
  futuresScanInFlight = (async () => {
    const settled = await Promise.allSettled(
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
    const timeframes = settled.filter((item) => item.status === 'fulfilled').map((item) => item.value);
    if (!timeframes.some((item) => item.intervalKey === '1d')) {
      const failed = settled.find((item) => item.status === 'rejected');
      throw failed?.reason || new Error('Daily GC=F history unavailable');
    }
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

export async function runMultiTimeframeScanner() {
  const scan = await runFuturesScanner();
  return {updatedAt:scan.updatedAt, assets:[{asset:'GC=F',timeframes:scan.timeframes}]};
}
