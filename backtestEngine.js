import { fetchHistoricalFuturesCandles } from './historicalFutures.js';

// Zero-lookahead historical strategy backtesting engine
// Compares classic textbook methodologies, Box Theory (Darvas / Donchian / VCP),
// trend systems, mean reversion, and the app's live confluence engine.
// Includes strict In-Sample (first 60%) vs Out-of-Sample (last 40%) split validation.
// Entries fill strictly on the NEXT bar open; ambiguous bars assume Stop Loss hit FIRST.

const INTERVAL_MS = {
  '5m': 5 * 60 * 1000,
  '15m': 15 * 60 * 1000,
  '1h': 60 * 60 * 1000,
  '4h': 4 * 60 * 60 * 1000,
  '1d': 24 * 60 * 60 * 1000,
};

export const BACKTEST_STRATEGIES = [
  {
    id: 'asian_box_brk',
    name: 'Asian Box Breakout (07–15 UTC, 1/day)',
    description: 'Intraday: marks 00–06 UTC Asian range, trades breakout aligned with daily VWAP (flat by 21:00 UTC).',
  },
  {
    id: 'lon_orb_1h',
    name: 'London 1H ORB Breakout (1/day)',
    description: 'Intraday: marks 07–08 UTC London opening range, trades VWAP-aligned breakout (2.0R TP, flat by 21:00 UTC).',
  },
  {
    id: 'kz_box_20_10',
    name: 'Killzone Box 20/10 (07–18 UTC)',
    description: 'Intraday: 20-bar box breakout strictly inside London/NY hours with 1.15× volume & EMA50 filter.',
  },
  {
    id: 'darvas_box_20',
    name: 'Darvas Box Breakout (20/10 + Vol)',
    description: 'Breaks above/below 20-bar consolidation box with 1.15× volume & EMA50 alignment; trails exit at 10-bar box extreme.',
  },
  {
    id: 'hybrid_box_trend',
    name: 'Hybrid Box / Donchian + EMA200 + ADX',
    description: '20-bar box breakout filtered strictly by EMA50/200 macro trend and ADX ≥ 18; trails 12-bar channel exit.',
  },
  {
    id: 'ema_cross_21_50',
    name: 'EMA 21 / 50 Trend Cross',
    description: 'Textbook intermediate trend-following system capturing full multi-week Gold legs with 2.5× ATR protection.',
  },
  {
    id: 'keltner_breakout',
    name: 'Keltner Channel Breakout (20, 1.5 ATR)',
    description: 'Enters decisive closes outside ATR-normalized Keltner envelope; exits on close back across the EMA20 centerline.',
  },
  {
    id: 'ichimoku_kumo',
    name: 'Ichimoku Kumo Breakout (9/26/52)',
    description: 'Requires full Kumo cloud breakout with Tenkan/Kijun confirmation; trails stop dynamically along the Kijun-sen.',
  },
  {
    id: 'donchian_turtle',
    name: 'Donchian Turtle System 1 (20 / 10)',
    description: 'Classic 20-bar high/low channel breakout with 2× ATR initial risk and opposite 10-bar trailing exit.',
  },
  {
    id: 'turtle_55_20',
    name: 'Donchian Turtle System 2 (55 / 20)',
    description: 'Slower 55-bar macro breakout system with 2× ATR stop and 20-bar trailing exit for major cycle trends.',
  },
  {
    id: 'confluence',
    name: '6-Factor Confluence Engine (App Brain)',
    description: 'Scores EMA Stack, RSI, MACD, ADX, VWAP/BB, and SMC Sweeps/BOS/FVG. Enters on strong confluence and exits on reversal.',
  },
  {
    id: 'ema_pullback',
    name: 'EMA 20 / 50 / 200 Trend Pullback',
    description: 'Stacked trend + ADX ≥ 18 pullback into the EMA20 zone closing back in trend direction with fixed R:R target.',
  },
  {
    id: 'bb_mean_reversion',
    name: 'Bollinger Mean Reversion (ADX < 22)',
    description: 'Fades 2σ outer-band extremes with RSI confirmation inside ranging regimes, targeting the 20 SMA midline.',
  },
  {
    id: 'box_fade',
    name: '20-Bar Range Box Fade (ADX < 20)',
    description: 'Contrarian fade of 20-bar range highs/lows back to the midpoint inside low-ADX chop (included to test breakout vs fade).',
  },
  {
    id: 'smc_sweep_fvg',
    name: 'SMC Liquidity Sweep (Mechanical)',
    description: 'Unfiltered mechanical fade of 24-bar wick sweeps closing back inside range (benchmark vs trend-filtered methods).',
  },
];

// --- Historical Data Fetcher (paginates up to 3,000 genuine closed candles) ---

const klineCache = new Map();
const KLINE_CACHE_TTL_MS = 5 * 60 * 1000;

async function fetchJson(url, timeoutMs = 12000) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'Mozilla/5.0' },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`Upstream ${res.status} from ${new URL(url).hostname}`);
  return res.json();
}

export async function fetchHistoricalCandles(_asset = 'XAUUSD', interval = '1d', targetBars = 2000) {
  const normAsset = 'XAUUSD';
  const normInterval = INTERVAL_MS[interval] ? interval : '1d';
  const symbol = 'PAXGUSDT';
  const clampedBars = Math.max(300, Math.min(3000, Math.round(targetBars)));
  const cacheKey = `${symbol}:${normInterval}:${clampedBars}`;

  const hit = klineCache.get(cacheKey);
  if (hit && Date.now() - hit.at < KLINE_CACHE_TTL_MS) return hit.candles;

  let combined = [];
  let endTime = undefined;
  const maxPages = Math.ceil(clampedBars / 1000);

  for (let page = 0; page < maxPages; page++) {
    const remaining = clampedBars - combined.length;
    if (remaining <= 0) break;
    const limit = Math.min(1000, remaining);
    const url = `https://api.binance.com/api/v3/klines?symbol=${symbol}&interval=${normInterval}&limit=${limit}${
      endTime ? `&endTime=${endTime}` : ''
    }`;
    const batch = await fetchJson(url);
    if (!Array.isArray(batch) || batch.length === 0) break;
    combined = [...batch, ...combined];
    if (batch.length < limit) break;
    endTime = Number(batch[0][0]) - 1;
  }

  const seen = new Set();
  const dedup = [];
  for (const row of combined) {
    const t = Number(row[0]);
    if (!seen.has(t)) {
      seen.add(t);
      dedup.push({
        time: t,
        open: Number(row[1]),
        high: Number(row[2]),
        low: Number(row[3]),
        close: Number(row[4]),
        volume: Number(row[5]),
      });
    }
  }
  dedup.sort((a, b) => a.time - b.time);

  // Drop currently-forming live candle so every simulated bar is closed
  const candles = dedup.length > 1 ? dedup.slice(0, -1) : dedup;
  klineCache.set(cacheKey, { at: Date.now(), candles });
  return candles;
}

// --- Strictly Causal Indicator Arrays ---

function precomputeIndicators(candles) {
  const n = candles.length;
  const closes = candles.map((c) => c.close);
  const highs = candles.map((c) => c.high);
  const lows = candles.map((c) => c.low);
  const opens = candles.map((c) => c.open);
  const vols = candles.map((c) => c.volume);

  const ema = (period) => {
    const out = new Array(n).fill(closes[0]);
    const k = 2 / (period + 1);
    if (n < period) {
      for (let i = 1; i < n; i++) out[i] = closes[i] * k + out[i - 1] * (1 - k);
      return out;
    }
    let sum = 0;
    for (let i = 0; i < period; i++) sum += closes[i];
    let val = sum / period;
    for (let i = 0; i < period; i++) out[i] = val;
    for (let i = period; i < n; i++) {
      val = closes[i] * k + val * (1 - k);
      out[i] = val;
    }
    return out;
  };

  const ema12 = ema(12);
  const ema20 = ema(20);
  const ema21 = ema(21);
  const ema26 = ema(26);
  const ema50 = ema(50);
  const ema200 = ema(200);

  const macdLine = closes.map((_, i) => ema12[i] - ema26[i]);
  const macdSignal = new Array(n).fill(0);
  const k9 = 2 / 10;
  for (let i = 1; i < n; i++) {
    macdSignal[i] = macdLine[i] * k9 + macdSignal[i - 1] * (1 - k9);
  }
  const macdHist = macdLine.map((v, i) => v - macdSignal[i]);

  // Wilder RSI (14)
  const rsi = new Array(n).fill(50);
  if (n > 15) {
    let gSum = 0;
    let lSum = 0;
    for (let i = 1; i <= 14; i++) {
      const d = closes[i] - closes[i - 1];
      if (d >= 0) gSum += d;
      else lSum -= d;
    }
    let ag = gSum / 14;
    let al = lSum / 14;
    rsi[14] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    for (let i = 15; i < n; i++) {
      const d = closes[i] - closes[i - 1];
      ag = (ag * 13 + (d > 0 ? d : 0)) / 14;
      al = (al * 13 + (d < 0 ? -d : 0)) / 14;
      rsi[i] = al === 0 ? 100 : 100 - 100 / (1 + ag / al);
    }
  }

  // ATR (14) & ATR (20)
  const tr = new Array(n).fill(0);
  tr[0] = highs[0] - lows[0];
  for (let i = 1; i < n; i++) {
    tr[i] = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
  }
  const smoothTR = (period) => {
    const out = new Array(n).fill(tr[0]);
    if (n <= period) return out;
    let s = 0;
    for (let i = 0; i < period; i++) s += tr[i];
    let val = s / period;
    for (let i = 0; i < period; i++) out[i] = val;
    for (let i = period; i < n; i++) {
      val = (val * (period - 1) + tr[i]) / period;
      out[i] = val;
    }
    return out;
  };
  const atr14 = smoothTR(14);
  const atr20 = smoothTR(20);

  // ADX (14)
  const adx = new Array(n).fill(20);
  const plusDI = new Array(n).fill(20);
  const minusDI = new Array(n).fill(20);
  if (n > 30) {
    const dmP = new Array(n).fill(0);
    const dmM = new Array(n).fill(0);
    for (let i = 1; i < n; i++) {
      const up = highs[i] - highs[i - 1];
      const down = lows[i - 1] - lows[i];
      dmP[i] = up > down && up > 0 ? up : 0;
      dmM[i] = down > up && down > 0 ? down : 0;
    }
    let sTR = 0;
    let sP = 0;
    let sM = 0;
    for (let i = 1; i <= 14; i++) {
      sTR += tr[i];
      sP += dmP[i];
      sM += dmM[i];
    }
    const dx = new Array(n).fill(0);
    for (let i = 15; i < n; i++) {
      sTR = sTR - sTR / 14 + tr[i];
      sP = sP - sP / 14 + dmP[i];
      sM = sM - sM / 14 + dmM[i];
      const pDI = sTR > 0 ? (100 * sP) / sTR : 0;
      const mDI = sTR > 0 ? (100 * sM) / sTR : 0;
      plusDI[i] = pDI;
      minusDI[i] = mDI;
      const sum = pDI + mDI;
      dx[i] = sum > 0 ? (100 * Math.abs(pDI - mDI)) / sum : 0;
    }
    let adxVal = 0;
    for (let i = 15; i < 29; i++) adxVal += dx[i];
    adxVal /= 14;
    adx[28] = adxVal;
    for (let i = 29; i < n; i++) {
      adxVal = (adxVal * 13 + dx[i]) / 14;
      adx[i] = adxVal;
    }
  }

  // Bollinger Bands (20, 2)
  const bbMid = new Array(n).fill(closes[0]);
  const bbUpper = new Array(n).fill(closes[0]);
  const bbLower = new Array(n).fill(closes[0]);
  for (let i = 19; i < n; i++) {
    let sum = 0;
    for (let j = i - 19; j <= i; j++) sum += closes[j];
    const mean = sum / 20;
    let sq = 0;
    for (let j = i - 19; j <= i; j++) sq += (closes[j] - mean) ** 2;
    const sd = Math.sqrt(sq / 20);
    bbMid[i] = mean;
    bbUpper[i] = mean + 2 * sd;
    bbLower[i] = mean - 2 * sd;
  }

  // Keltner Channels (20, 1.5 ATR)
  const kcUpper = ema20.map((v, i) => v + 1.5 * atr20[i]);
  const kcLower = ema20.map((v, i) => v - 1.5 * atr20[i]);

  // Rolling Volume SMA (20)
  const volSma = new Array(n).fill(1);
  let vs = 0;
  for (let i = 0; i < n; i++) {
    vs += vols[i];
    if (i >= 20) vs -= vols[i - 20];
    volSma[i] = i >= 19 ? vs / 20 : vols[i];
  }

  // Rolling VWAP (48 bars)
  const vwap = new Array(n).fill(closes[0]);
  for (let i = 0; i < n; i++) {
    const start = Math.max(0, i - 47);
    let pv = 0;
    let vol = 0;
    for (let j = start; j <= i; j++) {
      const tp = (highs[j] + lows[j] + closes[j]) / 3;
      const v = vols[j] > 0 ? vols[j] : 1;
      pv += tp * v;
      vol += v;
    }
    vwap[i] = vol > 0 ? pv / vol : closes[i];
  }

  // Ichimoku (9, 26, 52) — strictly shifted forward safely without lookahead
  const midHL = (i, p) => {
    let h = -Infinity;
    let l = Infinity;
    for (let j = Math.max(0, i - p + 1); j <= i; j++) {
      if (highs[j] > h) h = highs[j];
      if (lows[j] < l) l = lows[j];
    }
    return (h + l) / 2;
  };
  const tenkan = candles.map((_, i) => midHL(i, 9));
  const kijun = candles.map((_, i) => midHL(i, 26));
  const spanA = candles.map((_, i) => (i >= 26 ? (tenkan[i - 26] + kijun[i - 26]) / 2 : closes[i]));
  const spanB = candles.map((_, i) => (i >= 26 ? midHL(i - 26, 52) : closes[i]));

  const highestPrev = (i, p) => {
    let m = -Infinity;
    for (let j = Math.max(0, i - p); j < i; j++) if (highs[j] > m) m = highs[j];
    return m;
  };
  const lowestPrev = (i, p) => {
    let m = Infinity;
    for (let j = Math.max(0, i - p); j < i; j++) if (lows[j] < m) m = lows[j];
    return m;
  };

  // Intraday UTC session ranges & daily VWAP (for 15m/1h intraday playbooks)
  const dayKey = new Array(n).fill('');
  const utcMin = new Array(n).fill(0);
  const dailyVwap = new Array(n).fill(closes[0]);
  const asiaH = new Array(n).fill(null);
  const asiaL = new Array(n).fill(null);
  const lonH = new Array(n).fill(null);
  const lonL = new Array(n).fill(null);
  let curDay = '';
  let dpv = 0;
  let dvv = 0;
  let aH = -Infinity;
  let aL = Infinity;
  let lH = -Infinity;
  let lL = Infinity;

  for (let i = 0; i < n; i++) {
    const dt = new Date(candles[i].time);
    const dk = dt.toISOString().slice(0, 10);
    const um = dt.getUTCHours() * 60 + dt.getUTCMinutes();
    dayKey[i] = dk;
    utcMin[i] = um;
    if (dk !== curDay) {
      curDay = dk;
      dpv = 0;
      dvv = 0;
      aH = -Infinity;
      aL = Infinity;
      lH = -Infinity;
      lL = Infinity;
    }
    const tp = (highs[i] + lows[i] + closes[i]) / 3;
    const v = vols[i] > 0 ? vols[i] : 1;
    dpv += tp * v;
    dvv += v;
    dailyVwap[i] = dvv > 0 ? dpv / dvv : closes[i];

    if (um < 360) {
      if (highs[i] > aH) aH = highs[i];
      if (lows[i] < aL) aL = lows[i];
    }
    if (um >= 360 && aH > -Infinity) {
      asiaH[i] = aH;
      asiaL[i] = aL;
    }
    if (um >= 420 && um < 480) {
      if (highs[i] > lH) lH = highs[i];
      if (lows[i] < lL) lL = lows[i];
    }
    if (um >= 480 && lH > -Infinity) {
      lonH[i] = lH;
      lonL[i] = lL;
    }
  }

  return {
    closes,
    highs,
    lows,
    opens,
    vols,
    volSma,
    ema20,
    ema21,
    ema50,
    ema200,
    macdLine,
    macdSignal,
    macdHist,
    rsi,
    atr14,
    atr20,
    adx,
    plusDI,
    minusDI,
    bbMid,
    bbUpper,
    bbLower,
    kcUpper,
    kcLower,
    vwap,
    dailyVwap,
    dayKey,
    utcMin,
    asiaH,
    asiaL,
    lonH,
    lonL,
    tenkan,
    kijun,
    spanA,
    spanB,
    highestPrev,
    lowestPrev,
  };
}

function computeConfluenceScoreAt(candles, ind, i) {
  const c = candles[i];
  const p = candles[i - 1];
  const price = c.close;

  let emaScore = 0;
  if (price > ind.ema20[i] && ind.ema20[i] > ind.ema50[i] && ind.ema50[i] > ind.ema200[i]) emaScore = 24;
  else if (price < ind.ema20[i] && ind.ema20[i] < ind.ema50[i] && ind.ema50[i] < ind.ema200[i]) emaScore = -24;
  else if (price > ind.ema50[i] && ind.ema20[i] > ind.ema50[i]) emaScore = 12;
  else if (price < ind.ema50[i] && ind.ema20[i] < ind.ema50[i]) emaScore = -12;
  else emaScore = ind.ema20[i] > ind.ema20[i - 5] ? 4 : -4;

  let rsiScore = 0;
  const r = ind.rsi[i];
  if (r <= 30) rsiScore = 14;
  else if (r >= 70) rsiScore = -14;
  else if (r > 52 && r > ind.rsi[i - 1]) rsiScore = 10;
  else if (r < 48 && r < ind.rsi[i - 1]) rsiScore = -10;

  let macdScore = 0;
  const bullCross = ind.macdLine[i] > ind.macdSignal[i] && ind.macdLine[i - 1] <= ind.macdSignal[i - 1];
  const bearCross = ind.macdLine[i] < ind.macdSignal[i] && ind.macdLine[i - 1] >= ind.macdSignal[i - 1];
  if (bullCross) macdScore = 16;
  else if (bearCross) macdScore = -16;
  else if (ind.macdHist[i] > 0 && ind.macdHist[i] >= ind.macdHist[i - 1]) macdScore = 10;
  else if (ind.macdHist[i] < 0 && ind.macdHist[i] <= ind.macdHist[i - 1]) macdScore = -10;
  else if (ind.macdHist[i] > 0) macdScore = 4;
  else macdScore = -4;

  const adxScore = ind.adx[i] >= 22 ? (ind.plusDI[i] > ind.minusDI[i] ? 12 : -12) : 0;

  let volScore = 0;
  if (ind.adx[i] <= 18 && price <= ind.bbLower[i]) volScore = 10;
  else if (ind.adx[i] <= 18 && price >= ind.bbUpper[i]) volScore = -10;
  else volScore = price > ind.vwap[i] ? 6 : -6;

  const swingHigh = ind.highestPrev(i - 2, 28);
  const swingLow = ind.lowestPrev(i - 2, 28);
  let smcScore = 0;
  if (c.low < swingLow && c.close > swingLow) smcScore += 10;
  else if (c.high > swingHigh && c.close < swingHigh) smcScore -= 10;

  if (c.close > swingHigh && p.close <= swingHigh) smcScore += 6;
  else if (c.close < swingLow && p.close >= swingLow) smcScore -= 6;

  for (let j = i; j >= Math.max(2, i - 8); j--) {
    if (candles[j].low > candles[j - 2].high) {
      smcScore += 4;
      break;
    }
    if (candles[j].high < candles[j - 2].low) {
      smcScore -= 4;
      break;
    }
  }
  smcScore = Math.max(-12, Math.min(12, smcScore));

  return emaScore + rsiScore + macdScore + adxScore + volScore + smcScore;
}

// --- Core Simulator over [sliceStart, sliceEnd) ---

function simulateSlice(candles, ind, strategyId, sliceStart, sliceEnd, options = {}) {
  const {
    riskPerTradePct = 1.0,
    feePctRoundTrip = 0.08,
    rrTarget = 2.5,
    atrStopMult = 1.5,
    initialEquity = 10000,
    confluenceThreshold = 34,
    allowShorts = true,
  } = options;

  let equity = initialEquity;
  let peakEquity = initialEquity;
  let maxDrawdownPct = 0;
  let position = null;
  let pendingEntry = null;
  const trades = [];
  const tradedDays = new Set();
  const equityCurve = [{ time: candles[sliceStart]?.time ?? 0, equity: initialEquity }];
  let consecLosses = 0;
  let maxConsecLosses = 0;

  const closePosition = (exitPrice, exitIdx, reason) => {
    const dirMult = position.direction === 'LONG' ? 1 : -1;
    const rawMove = (exitPrice - position.entry) * dirMult;
    const rawR = position.riskDist > 0 ? rawMove / position.riskDist : 0;
    const feeR = position.riskDist > 0 ? (position.entry * (feePctRoundTrip / 100)) / position.riskDist : 0;
    const netR = rawR - feeR;
    const pnl = position.equityAtEntry * (riskPerTradePct / 100) * netR;
    equity = Math.max(1, equity + pnl);

    if (equity > peakEquity) peakEquity = equity;
    const dd = peakEquity > 0 ? ((peakEquity - equity) / peakEquity) * 100 : 0;
    if (dd > maxDrawdownPct) maxDrawdownPct = dd;

    if (netR < 0) {
      consecLosses += 1;
      if (consecLosses > maxConsecLosses) maxConsecLosses = consecLosses;
    } else {
      consecLosses = 0;
    }

    trades.push({
      direction: position.direction,
      entryTime: new Date(position.entryTime).toISOString(),
      exitTime: new Date(candles[exitIdx].time).toISOString(),
      entryPrice: Number(position.entry.toFixed(2)),
      exitPrice: Number(exitPrice.toFixed(2)),
      stopLoss: Number(position.stop.toFixed(2)),
      takeProfit: position.tp ? Number(position.tp.toFixed(2)) : null,
      rMultiple: Number(netR.toFixed(2)),
      pnl: Number(pnl.toFixed(2)),
      equityAfter: Number(equity.toFixed(2)),
      reason,
      barsHeld: exitIdx - position.entryIdx,
    });

    equityCurve.push({
      time: candles[exitIdx].time,
      equity: Number(equity.toFixed(2)),
    });
    position = null;
  };

  for (let i = sliceStart; i < sliceEnd; i++) {
    const bar = candles[i];
    const prev = candles[i - 1];

    if (pendingEntry && !position) {
      const entry = bar.open;
      const dir = pendingEntry.direction;
      const stopDist = pendingEntry.stopDist;
      if (stopDist > entry * 0.0005) {
        const stop = dir === 'LONG' ? entry - stopDist : entry + stopDist;
        const tp =
          pendingEntry.useFixedTP && rrTarget > 0
            ? dir === 'LONG'
              ? entry + stopDist * rrTarget
              : entry - stopDist * rrTarget
            : null;
        position = {
          direction: dir,
          entry,
          entryIdx: i,
          entryTime: bar.time,
          stop,
          tp,
          riskDist: stopDist,
          equityAtEntry: equity,
        };
      }
      pendingEntry = null;
    }

    if (position) {
      const isLong = position.direction === 'LONG';
      const hitSL = isLong ? bar.low <= position.stop : bar.high >= position.stop;
      const hitTP = position.tp !== null && (isLong ? bar.high >= position.tp : bar.low <= position.tp);

      if (hitSL) {
        const stopFill = isLong ? Math.min(position.stop, bar.open) : Math.max(position.stop, bar.open);
        closePosition(stopFill, i, stopFill !== position.stop ? 'Gap Stop Loss' : 'Stop Loss');
      } else if (hitTP) {
        closePosition(position.tp, i, 'Take Profit');
      } else {
        if (strategyId === 'asian_box_brk' || strategyId === 'lon_orb_1h') {
          if (ind.utcMin[i] >= 1260) closePosition(bar.close, i, 'End of Day Flat');
        } else if (strategyId === 'kz_box_20_10' || strategyId === 'darvas_box_20' || strategyId === 'donchian_turtle') {
          if (isLong && bar.close < ind.lowestPrev(i, 10)) closePosition(bar.close, i, '10-Bar Box Exit');
          else if (!isLong && bar.close > ind.highestPrev(i, 10)) closePosition(bar.close, i, '10-Bar Box Exit');
        } else if (strategyId === 'hybrid_box_trend') {
          if (isLong && bar.close < ind.lowestPrev(i, 12)) closePosition(bar.close, i, '12-Bar Box Exit');
          else if (!isLong && bar.close > ind.highestPrev(i, 12)) closePosition(bar.close, i, '12-Bar Box Exit');
        } else if (strategyId === 'turtle_55_20') {
          if (isLong && bar.close < ind.lowestPrev(i, 20)) closePosition(bar.close, i, '20-Bar Channel Exit');
          else if (!isLong && bar.close > ind.highestPrev(i, 20)) closePosition(bar.close, i, '20-Bar Channel Exit');
        } else if (strategyId === 'ema_cross_21_50') {
          if (isLong && ind.ema21[i] < ind.ema50[i]) closePosition(bar.close, i, 'EMA21/50 Cross');
          else if (!isLong && ind.ema21[i] > ind.ema50[i]) closePosition(bar.close, i, 'EMA21/50 Cross');
        } else if (strategyId === 'keltner_breakout') {
          if (isLong && bar.close < ind.ema20[i]) closePosition(bar.close, i, 'EMA20 Centerline');
          else if (!isLong && bar.close > ind.ema20[i]) closePosition(bar.close, i, 'EMA20 Centerline');
        } else if (strategyId === 'ichimoku_kumo') {
          if (isLong && bar.close < ind.kijun[i]) closePosition(bar.close, i, 'Kijun-sen Exit');
          else if (!isLong && bar.close > ind.kijun[i]) closePosition(bar.close, i, 'Kijun-sen Exit');
        } else if (strategyId === 'confluence') {
          const revScore = computeConfluenceScoreAt(candles, ind, i);
          if ((isLong && revScore <= -26) || (!isLong && revScore >= 26)) {
            closePosition(bar.close, i, 'Signal Reversal');
          }
        } else if (strategyId === 'bb_mean_reversion') {
          if ((isLong && bar.high >= ind.bbMid[i]) || (!isLong && bar.low <= ind.bbMid[i])) {
            closePosition(ind.bbMid[i], i, 'BB Midline Target');
          }
        } else if (strategyId === 'box_fade') {
          const mid = (ind.highestPrev(i, 20) + ind.lowestPrev(i, 20)) / 2;
          if ((isLong && bar.high >= mid) || (!isLong && bar.low <= mid)) {
            closePosition(mid, i, 'Box Midpoint');
          }
        }
      }
    }

    if (!position && !pendingEntry && i < sliceEnd - 1) {
      const atr = ind.atr14[i] > 0 ? ind.atr14[i] : bar.close * 0.01;
      const atr20 = ind.atr20[i] > 0 ? ind.atr20[i] : atr;

      if (strategyId === 'asian_box_brk') {
        const dk = ind.dayKey[i];
        const aH = ind.asiaH[i];
        const aL = ind.asiaL[i];
        if (!tradedDays.has(dk) && ind.utcMin[i] >= 420 && ind.utcMin[i] <= 900 && aH && aL && aH > aL) {
          const stopDist = Math.max(atr * 1.2, Math.min(aH - aL, atr * 2.5));
          if (bar.close > aH && bar.close > ind.dailyVwap[i]) {
            tradedDays.add(dk);
            pendingEntry = { direction: 'LONG', stopDist, useFixedTP: true };
          } else if (allowShorts && bar.close < aL && bar.close < ind.dailyVwap[i]) {
            tradedDays.add(dk);
            pendingEntry = { direction: 'SHORT', stopDist, useFixedTP: true };
          }
        }
      } else if (strategyId === 'lon_orb_1h') {
        const dk = ind.dayKey[i];
        const lH = ind.lonH[i];
        const lL = ind.lonL[i];
        if (!tradedDays.has(dk) && ind.utcMin[i] >= 480 && ind.utcMin[i] <= 960 && lH && lL) {
          if (bar.close > lH && bar.close > ind.dailyVwap[i]) {
            tradedDays.add(dk);
            pendingEntry = { direction: 'LONG', stopDist: Math.max(atr * 1.5, Math.min(atr * 3, bar.close - lL)), useFixedTP: true };
          } else if (allowShorts && bar.close < lL && bar.close < ind.dailyVwap[i]) {
            tradedDays.add(dk);
            pendingEntry = { direction: 'SHORT', stopDist: Math.max(atr * 1.5, Math.min(atr * 3, lH - bar.close)), useFixedTP: true };
          }
        }
      } else if (strategyId === 'kz_box_20_10') {
        if (ind.utcMin[i] >= 420 && ind.utcMin[i] <= 1080) {
          const boxH = ind.highestPrev(i, 20);
          const boxL = ind.lowestPrev(i, 20);
          if (bar.close > boxH && bar.volume > ind.volSma[i] * 1.15 && bar.close > ind.ema50[i]) {
            pendingEntry = { direction: 'LONG', stopDist: atr20 * 2, useFixedTP: false };
          } else if (allowShorts && bar.close < boxL && bar.volume > ind.volSma[i] * 1.15 && bar.close < ind.ema50[i]) {
            pendingEntry = { direction: 'SHORT', stopDist: atr20 * 2, useFixedTP: false };
          }
        }
      } else if (strategyId === 'darvas_box_20') {
        const boxH = ind.highestPrev(i, 20);
        const boxL = ind.lowestPrev(i, 20);
        if (bar.close > boxH && bar.volume > ind.volSma[i] * 1.15 && bar.close > ind.ema50[i]) {
          pendingEntry = {
            direction: 'LONG',
            stopDist: Math.min(atr * 2.5, Math.max(atr * 1.2, bar.close - boxL)),
            useFixedTP: false,
          };
        } else if (allowShorts && bar.close < boxL && bar.volume > ind.volSma[i] * 1.15 && bar.close < ind.ema50[i]) {
          pendingEntry = {
            direction: 'SHORT',
            stopDist: Math.min(atr * 2.5, Math.max(atr * 1.2, boxH - bar.close)),
            useFixedTP: false,
          };
        }
      } else if (strategyId === 'hybrid_box_trend') {
        if (ind.adx[i] >= 18) {
          const boxH = ind.highestPrev(i, 20);
          const boxL = ind.lowestPrev(i, 20);
          if (bar.close > boxH && bar.close > ind.ema200[i] && ind.ema50[i] > ind.ema200[i]) {
            pendingEntry = { direction: 'LONG', stopDist: atr20 * 2, useFixedTP: false };
          } else if (allowShorts && bar.close < boxL && bar.close < ind.ema200[i] && ind.ema50[i] < ind.ema200[i]) {
            pendingEntry = { direction: 'SHORT', stopDist: atr20 * 2, useFixedTP: false };
          }
        }
      } else if (strategyId === 'ema_cross_21_50') {
        if (ind.ema21[i] > ind.ema50[i] && ind.ema21[i - 1] <= ind.ema50[i - 1]) {
          pendingEntry = { direction: 'LONG', stopDist: atr * 2.5, useFixedTP: false };
        } else if (allowShorts && ind.ema21[i] < ind.ema50[i] && ind.ema21[i - 1] >= ind.ema50[i - 1]) {
          pendingEntry = { direction: 'SHORT', stopDist: atr * 2.5, useFixedTP: false };
        }
      } else if (strategyId === 'keltner_breakout') {
        if (bar.close > ind.kcUpper[i] && prev.close <= ind.kcUpper[i - 1]) {
          pendingEntry = { direction: 'LONG', stopDist: atr * 2, useFixedTP: false };
        } else if (allowShorts && bar.close < ind.kcLower[i] && prev.close >= ind.kcLower[i - 1]) {
          pendingEntry = { direction: 'SHORT', stopDist: atr * 2, useFixedTP: false };
        }
      } else if (strategyId === 'ichimoku_kumo') {
        const top = Math.max(ind.spanA[i], ind.spanB[i]);
        const bot = Math.min(ind.spanA[i], ind.spanB[i]);
        const prevTop = Math.max(ind.spanA[i - 1], ind.spanB[i - 1]);
        const prevBot = Math.min(ind.spanA[i - 1], ind.spanB[i - 1]);
        if (bar.close > top && ind.tenkan[i] > ind.kijun[i] && prev.close <= prevTop) {
          pendingEntry = { direction: 'LONG', stopDist: Math.max(atr * 1.8, bar.close - ind.kijun[i]), useFixedTP: false };
        } else if (allowShorts && bar.close < bot && ind.tenkan[i] < ind.kijun[i] && prev.close >= prevBot) {
          pendingEntry = { direction: 'SHORT', stopDist: Math.max(atr * 1.8, ind.kijun[i] - bar.close), useFixedTP: false };
        }
      } else if (strategyId === 'donchian_turtle') {
        if (bar.close > ind.highestPrev(i, 20)) {
          pendingEntry = { direction: 'LONG', stopDist: atr20 * 2, useFixedTP: false };
        } else if (allowShorts && bar.close < ind.lowestPrev(i, 20)) {
          pendingEntry = { direction: 'SHORT', stopDist: atr20 * 2, useFixedTP: false };
        }
      } else if (strategyId === 'turtle_55_20') {
        if (bar.close > ind.highestPrev(i, 55)) {
          pendingEntry = { direction: 'LONG', stopDist: atr20 * 2, useFixedTP: false };
        } else if (allowShorts && bar.close < ind.lowestPrev(i, 55)) {
          pendingEntry = { direction: 'SHORT', stopDist: atr20 * 2, useFixedTP: false };
        }
      } else if (strategyId === 'confluence') {
        const score = computeConfluenceScoreAt(candles, ind, i);
        if (score >= confluenceThreshold) {
          pendingEntry = { direction: 'LONG', stopDist: atr * atrStopMult, useFixedTP: true };
        } else if (allowShorts && score <= -confluenceThreshold) {
          pendingEntry = { direction: 'SHORT', stopDist: atr * atrStopMult, useFixedTP: true };
        }
      } else if (strategyId === 'ema_pullback') {
        const bullStack = ind.ema20[i] > ind.ema50[i] && ind.ema50[i] > ind.ema200[i];
        const bearStack = ind.ema20[i] < ind.ema50[i] && ind.ema50[i] < ind.ema200[i];
        if (bullStack && ind.adx[i] >= 18 && prev.low <= ind.ema20[i - 1] * 1.002 && bar.close > ind.ema20[i] && bar.close > bar.open) {
          pendingEntry = { direction: 'LONG', stopDist: atr * 1.6, useFixedTP: true };
        } else if (
          allowShorts &&
          bearStack &&
          ind.adx[i] >= 18 &&
          prev.high >= ind.ema20[i - 1] * 0.998 &&
          bar.close < ind.ema20[i] &&
          bar.close < bar.open
        ) {
          pendingEntry = { direction: 'SHORT', stopDist: atr * 1.6, useFixedTP: true };
        }
      } else if (strategyId === 'bb_mean_reversion') {
        if (ind.adx[i] < 22) {
          if (prev.close < ind.bbLower[i - 1] && bar.close > ind.bbLower[i] && ind.rsi[i - 1] < 38) {
            pendingEntry = { direction: 'LONG', stopDist: atr * 1.4, useFixedTP: false };
          } else if (allowShorts && prev.close > ind.bbUpper[i - 1] && bar.close < ind.bbUpper[i] && ind.rsi[i - 1] > 62) {
            pendingEntry = { direction: 'SHORT', stopDist: atr * 1.4, useFixedTP: false };
          }
        }
      } else if (strategyId === 'box_fade') {
        if (ind.adx[i] < 20) {
          const boxH = ind.highestPrev(i, 20);
          const boxL = ind.lowestPrev(i, 20);
          if (bar.low <= boxL && bar.close > boxL && bar.close > bar.open) {
            pendingEntry = { direction: 'LONG', stopDist: Math.max(atr * 1.2, bar.close - bar.low + atr * 0.4), useFixedTP: false };
          } else if (allowShorts && bar.high >= boxH && bar.close < boxH && bar.close < bar.open) {
            pendingEntry = { direction: 'SHORT', stopDist: Math.max(atr * 1.2, bar.high - bar.close + atr * 0.4), useFixedTP: false };
          }
        }
      } else if (strategyId === 'smc_sweep_fvg') {
        const swingHigh = ind.highestPrev(i - 1, 23);
        const swingLow = ind.lowestPrev(i - 1, 23);
        if (bar.low < swingLow && bar.close > swingLow && bar.close > bar.open) {
          pendingEntry = { direction: 'LONG', stopDist: Math.max(atr * 0.9, bar.close - bar.low + atr * 0.25), useFixedTP: true };
        } else if (allowShorts && bar.high > swingHigh && bar.close < swingHigh && bar.close < bar.open) {
          pendingEntry = { direction: 'SHORT', stopDist: Math.max(atr * 0.9, bar.high - bar.close + atr * 0.25), useFixedTP: true };
        }
      }
    }
  }

  if (position) {
    closePosition(candles[sliceEnd - 1].close, sliceEnd - 1, 'End of Window');
  }

  const totalTrades = trades.length;
  const wins = trades.filter((t) => t.rMultiple > 0);
  const losses = trades.filter((t) => t.rMultiple <= 0);
  const grossWinR = wins.reduce((s, t) => s + t.rMultiple, 0);
  const grossLossR = Math.abs(losses.reduce((s, t) => s + t.rMultiple, 0));
  const totalR = trades.reduce((s, t) => s + t.rMultiple, 0);
  const winRatePct = totalTrades > 0 ? (wins.length / totalTrades) * 100 : 0;
  const avgWinR = wins.length > 0 ? grossWinR / wins.length : 0;
  const avgLossR = losses.length > 0 ? grossLossR / losses.length : 0;
  const expectancyR = totalTrades > 0 ? totalR / totalTrades : 0;
  const profitFactor = grossLossR > 0 ? grossWinR / grossLossR : grossWinR > 0 ? 9.99 : 0;
  const netReturnPct = ((equity - initialEquity) / initialEquity) * 100;

  return {
    trades,
    equityCurve,
    totalTrades,
    wins: wins.length,
    losses: losses.length,
    winRatePct,
    avgWinR,
    avgLossR,
    expectancyR,
    totalR,
    profitFactor,
    netReturnPct,
    maxDrawdownPct,
    maxConsecLosses,
    finalEquity: equity,
  };
}

export async function runBacktestComparison({
  market = 'GC_FUTURES',
  interval = '1d',
  bars = 3000,
  rrTarget = 2.5,
  feePctRoundTrip,
  allowShorts = true,
  riskPerTradePct = 1.0,
} = {}) {
  if (!['GC_FUTURES', 'PAXG_PROXY'].includes(market)) throw new Error('Unsupported backtest market');
  if (!INTERVAL_MS[interval]) throw new Error('Unsupported backtest interval');
  const isFutures = market === 'GC_FUTURES';
  const normAsset = isFutures ? 'GC=F' : 'PAXGUSDT';
  const normInterval = interval;
  const resolvedFee =
    typeof feePctRoundTrip === 'number' && !Number.isNaN(feePctRoundTrip)
      ? Math.max(0, Math.min(0.5, feePctRoundTrip))
      : 0.03;

  const futuresHistory = isFutures ? await fetchHistoricalFuturesCandles(normInterval, bars) : null;
  const candles = futuresHistory ? futuresHistory.candles : await fetchHistoricalCandles(normAsset, normInterval, bars);
  if (!candles || candles.length < 240) {
    throw new Error(`Insufficient historical candles for ${normAsset} (${normInterval}).`);
  }

  const ind = precomputeIndicators(candles);
  const startIdx = Math.min(205, Math.max(55, Math.floor(candles.length * 0.1)));
  const splitIdx = startIdx + Math.floor((candles.length - startIdx) * 0.6);
  const opts = { riskPerTradePct, feePctRoundTrip: resolvedFee, rrTarget, allowShorts };

  const bhStart = candles[startIdx]?.close || 1;
  const bhEnd = candles[candles.length - 1]?.close || bhStart;
  const buyAndHoldPct = Number((((bhEnd - bhStart) / bhStart) * 100).toFixed(2));

  const results = BACKTEST_STRATEGIES.map((meta) => {
    const full = simulateSlice(candles, ind, meta.id, startIdx, candles.length, opts);
    const is = simulateSlice(candles, ind, meta.id, startIdx, splitIdx, opts);
    const oos = simulateSlice(candles, ind, meta.id, splitIdx, candles.length, opts);

    let sampledCurve = full.equityCurve;
    if (sampledCurve.length > 80) {
      const step = (sampledCurve.length - 1) / 79;
      sampledCurve = Array.from({ length: 80 }, (_, idx) => sampledCurve[Math.round(idx * step)]);
    }

    let verdict = 'Negative Expectancy';
    if (full.totalTrades < 10) verdict = 'Low Sample (<10)';
    else if (full.profitFactor >= 1.5 && is.profitFactor > 1.0 && oos.profitFactor > 1.0 && full.maxDrawdownPct <= 20) {
      verdict = 'Both historical splits positive';
    } else if (full.profitFactor >= 1.2 && full.expectancyR > 0 && oos.profitFactor >= 1.0) {
      verdict = 'OOS Positive';
    } else if (full.profitFactor >= 1.0) {
      verdict = 'Mixed / Regime-Bound';
    }

    return {
      strategyId: meta.id,
      strategyName: meta.name,
      description: meta.description,
      totalTrades: full.totalTrades,
      wins: full.wins,
      losses: full.losses,
      winRatePct: Number(full.winRatePct.toFixed(1)),
      avgWinR: Number(full.avgWinR.toFixed(2)),
      avgLossR: Number(full.avgLossR.toFixed(2)),
      expectancyR: Number(full.expectancyR.toFixed(2)),
      totalR: Number(full.totalR.toFixed(2)),
      profitFactor: Number(full.profitFactor.toFixed(2)),
      isProfitFactor: Number(is.profitFactor.toFixed(2)),
      oosProfitFactor: Number(oos.profitFactor.toFixed(2)),
      netReturnPct: Number(full.netReturnPct.toFixed(2)),
      maxDrawdownPct: Number(full.maxDrawdownPct.toFixed(2)),
      maxConsecLosses: full.maxConsecLosses,
      finalEquity: Number(full.finalEquity.toFixed(2)),
      buyAndHoldPct,
      verdict,
      equityCurve: sampledCurve,
      recentTrades: full.trades.slice(-20).reverse(),
    };
  });

  // Rank prioritizing BOTH In-Sample & Out-of-Sample profitability
  const ranked = [...results].sort((a, b) => {
    const scoreTier = (r) => {
      if (r.totalTrades < 10) return 0;
      if (r.isProfitFactor > 1 && r.oosProfitFactor > 1) return 2;
      if (r.expectancyR > 0) return 1;
      return 0;
    };
    const ta = scoreTier(a);
    const tb = scoreTier(b);
    if (ta !== tb) return tb - ta;
    return b.expectancyR - a.expectancyR;
  });

  return {
    asset: normAsset,
    market,
    symbolLabel: isFutures ? 'COMEX Gold Futures (GC=F)' : 'PAXGUSDT gold proxy',
    dataSource: isFutures ? 'Yahoo Finance COMEX GC=F rolling futures OHLCV (public research feed)' : 'Binance PAXGUSDT Historical OHLCV (Gold Proxy)',
    historyQuality: futuresHistory?.quality ?? null,
    historyNote: isFutures ? 'Rolling GC=F, not a fixed-expiry GC/MGC contract. Roll gaps, missing/session-short bars and delayed data may affect results; 4H uses UTC buckets of completed hourly bars. Research sizing is fractional, not integer futures contracts.' : 'PAXGUSDT is a 24/7 gold proxy, not COMEX futures or broker XAUUSD.',
    interval: normInterval,
    totalBarsFetched: candles.length,
    barsTested: candles.length - startIdx,
    testStart: new Date(candles[startIdx].time).toISOString(),
    splitDate: new Date(candles[splitIdx].time).toISOString(),
    testEnd: new Date(candles[candles.length - 1].time).toISOString(),
    assumptions: {
      entryModel: 'Next-bar Open (zero lookahead)',
      conflictRule: 'Stop first on ambiguous candles; gap-through stop filled at worse open. Drawdown uses closed-trade equity.',
      riskPerTradePct,
      feePctRoundTrip: resolvedFee,
      rrTarget,
      allowShorts,
    },
    buyAndHoldPct,
    topStrategyId: ranked[0]?.strategyId ?? 'darvas_box_20',
    results: ranked,
  };
}

