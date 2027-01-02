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
    description: 'Daily decision used by the desk: a close through the prior 20-day high or low, only with the 20/50 trend. One position, 2R target, flat after 20 sessions.',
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
  const price = c.close;
  const ema20 = ind.ema20[i];
  const ema50 = ind.ema50[i];
  const ema200 = ind.ema200[i];
  const rsi = ind.rsi[i];
  const prevRsi = ind.rsi[i - 1] ?? rsi;
  const macdNow = ind.macdLine[i];
  const sigNow = ind.macdSignal[i];
  const histNow = ind.macdHist[i];
  const histPrev = ind.macdHist[i - 1] ?? histNow;
  const adxVal = ind.adx[i];
  const plusDI = ind.plusDI[i];
  const minusDI = ind.minusDI[i];
  const vwap = ind.vwap[i];

  let score = 0;
  let emaBias = 0;

  // Primary EMA trend
  if (price > ema20 && ema20 > ema50 && ema50 > ema200) {
    score += 32;
    emaBias = 1;
  } else if (price < ema20 && ema20 < ema50 && ema50 < ema200) {
    score -= 32;
    emaBias = -1;
  } else if (price > ema50 && ema20 > ema50) {
    score += 16;
    emaBias = 1;
  } else if (price < ema50 && ema20 < ema50) {
    score -= 16;
    emaBias = -1;
  }

  // RSI momentum only
  if (emaBias > 0 && rsi > 50 && rsi > prevRsi) score += 8;
  else if (emaBias < 0 && rsi < 50 && rsi < prevRsi) score -= 8;

  // MACD confirmation
  const bullCross = macdNow > sigNow && histPrev <= 0;
  const bearCross = macdNow < sigNow && histPrev >= 0;
  if ((bullCross || (histNow > 0 && histNow > histPrev)) && emaBias >= 0) score += 10;
  else if ((bearCross || (histNow < 0 && histNow < histPrev)) && emaBias <= 0) score -= 10;

  // ADX confirmation
  if (adxVal >= 22) {
    if (plusDI > minusDI && emaBias > 0) score += 10;
    else if (minusDI > plusDI && emaBias < 0) score -= 10;
  }

  // VWAP
  if (price > vwap && emaBias >= 0) score += 6;
  else if (price < vwap && emaBias <= 0) score -= 6;

  // Simplified SMC alignment (using available swing data)
  const swingHigh = ind.highestPrev(i - 2, 28);
  const swingLow = ind.lowestPrev(i - 2, 28);
  if (emaBias > 0 && c.low < swingLow && c.close > swingLow) score += 8;
  else if (emaBias < 0 && c.high > swingHigh && c.close < swingHigh) score -= 8;

  const hi = ind.highestPrev(i, 20);
  const lo = ind.lowestPrev(i, 20);
  const longBreak = price > hi && price > ema20 && ema20 > ema50;
  const shortBreak = price < lo && price < ema20 && ema20 < ema50;
  if (!longBreak && !shortBreak) return 0;

  return longBreak ? Math.max(28, Math.min(36, score)) : Math.min(-28, Math.max(-36, score));
}


// --- Core Simulator over [sliceStart, sliceEnd) ---

function simulateSlice(candles, ind, strategyId, sliceStart, sliceEnd, options = {}) {
  const {
    riskPerTradePct = 1.0,
    feePctRoundTrip = 0.08,
    rrTarget = 2.5,
    atrStopMult = 1.5,
    initialEquity = 10000,
    allowShorts = true,
  } = options;

  let equity = initialEquity;
  let peakEquity = initialEquity;
  let maxDrawdownPct = 0;
  let position = null;
  let pendingEntry = null;
  let pendingExit = null;
  const trades = [];
  const tradedDays = new Set();
  const equityCurve = [{ time: candles[sliceStart]?.time ?? 0, equity: initialEquity }];
  let consecLosses = 0;
  let maxConsecLosses = 0;

  const closePosition = (exitPrice, exitIdx, reason) => {
    const dirMult = position.direction === 'LONG' ? 1 : -1;
    const rawMove = (exitPrice - position.entry) * dirMult;
    const cost = position.entry * (feePctRoundTrip / 100);
    const netR = (rawMove-cost)/(position.riskDist+cost);
    const pnl = position.equityAtEntry * (riskPerTradePct / 100) * netR;
    equity = Math.max(0, equity + pnl);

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
      rMultiple: netR,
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
    pendingExit = null;
  };

  for (let i = sliceStart; i < sliceEnd; i++) {
    const bar = candles[i];
    const prev = candles[i - 1];

    // Signal exits learned at candle close can fill only at the next open.
    if (position && pendingExit) closePosition(bar.open,i,pendingExit);
    if (position && ['asian_box_brk','lon_orb_1h'].includes(strategyId) && ind.utcMin[i]>=1260) closePosition(bar.open,i,'End of Day Flat');
    if (equity<=0) break;
    if(pendingEntry && ['asian_box_brk','lon_orb_1h'].includes(strategyId) && (ind.dayKey[i]!==ind.dayKey[i-1]||ind.utcMin[i]>=1260)) pendingEntry=null;
    if (pendingEntry && !position) {
      const entry = bar.open;
      const dir = pendingEntry.direction;
      const stopDist = pendingEntry.stopDist;
      if (stopDist > entry * 0.0005) {
        const stop = dir === 'LONG' ? entry - stopDist : entry + stopDist;
        const rewardR = pendingEntry.rr ?? rrTarget;
        const tp =
          pendingEntry.useFixedTP && rewardR > 0
            ? dir === 'LONG'
              ? entry + stopDist * rewardR
              : entry - stopDist * rewardR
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
          if (ind.utcMin[i] >= 1260) pendingExit = 'End of Day Flat';
        } else if (strategyId === 'kz_box_20_10' || strategyId === 'darvas_box_20' || strategyId === 'donchian_turtle') {
          if (isLong && bar.close < ind.lowestPrev(i, 10)) pendingExit = '10-Bar Box Exit';
          else if (!isLong && bar.close > ind.highestPrev(i, 10)) pendingExit = '10-Bar Box Exit';
        } else if (strategyId === 'hybrid_box_trend') {
          if (isLong && bar.close < ind.lowestPrev(i, 12)) pendingExit = '12-Bar Box Exit';
          else if (!isLong && bar.close > ind.highestPrev(i, 12)) pendingExit = '12-Bar Box Exit';
        } else if (strategyId === 'turtle_55_20') {
          if (isLong && bar.close < ind.lowestPrev(i, 20)) pendingExit = '20-Bar Channel Exit';
          else if (!isLong && bar.close > ind.highestPrev(i, 20)) pendingExit = '20-Bar Channel Exit';
        } else if (strategyId === 'ema_cross_21_50') {
          if (isLong && ind.ema21[i] < ind.ema50[i]) pendingExit = 'EMA21/50 Cross';
          else if (!isLong && ind.ema21[i] > ind.ema50[i]) pendingExit = 'EMA21/50 Cross';
        } else if (strategyId === 'keltner_breakout') {
          if (isLong && bar.close < ind.ema20[i]) pendingExit = 'EMA20 Centerline';
          else if (!isLong && bar.close > ind.ema20[i]) pendingExit = 'EMA20 Centerline';
        } else if (strategyId === 'ichimoku_kumo') {
          if (isLong && bar.close < ind.kijun[i]) pendingExit = 'Kijun-sen Exit';
          else if (!isLong && bar.close > ind.kijun[i]) pendingExit = 'Kijun-sen Exit';
        } else if (strategyId === 'confluence') {
          if (i - position.entryIdx >= 20) pendingExit = '20-day time exit';
          else {
            const revScore = computeConfluenceScoreAt(candles, ind, i);
            if ((isLong && revScore <= -26) || (!isLong && revScore >= 26)) pendingExit = 'Signal Reversal';
          }
        } else if (strategyId === 'bb_mean_reversion') {
          if ((isLong && bar.high >= ind.bbMid[i-1]) || (!isLong && bar.low <= ind.bbMid[i-1])) {
            closePosition(ind.bbMid[i-1], i, 'BB Midline Target');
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
        const hi = ind.highestPrev(i, 20);
        const lo = ind.lowestPrev(i, 20);
        const bull = bar.close > ind.ema20[i] && ind.ema20[i] > ind.ema50[i];
        const bear = bar.close < ind.ema20[i] && ind.ema20[i] < ind.ema50[i];
        if (bar.close > hi && bull) {
          pendingEntry = { direction: 'LONG', stopDist: Math.max(bar.close - bar.low, atr * 1.5), useFixedTP: true, rr: 2 };
        } else if (allowShorts && bar.close < lo && bear) {
          pendingEntry = { direction: 'SHORT', stopDist: Math.max(bar.high - bar.close, atr * 1.5), useFixedTP: true, rr: 2 };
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
  const losses = trades.filter((t) => t.rMultiple < 0);
  const grossWinR = wins.reduce((s, t) => s + t.rMultiple, 0);
  const grossLossR = Math.abs(losses.reduce((s, t) => s + t.rMultiple, 0));
  const totalR = trades.reduce((s, t) => s + t.rMultiple, 0);
  const winRatePct = totalTrades > 0 ? (wins.length / totalTrades) * 100 : null;
  const avgWinR = wins.length > 0 ? grossWinR / wins.length : 0;
  const avgLossR = losses.length > 0 ? grossLossR / losses.length : 0;
  const expectancyR = totalTrades > 0 ? totalR / totalTrades : null;
  const profitFactor = grossLossR > 0 ? grossWinR / grossLossR : null;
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
  if (market !== 'GC_FUTURES') throw new Error('Unsupported backtest market');
  if (!INTERVAL_MS[interval]) throw new Error('Unsupported backtest interval');
  const resolvedFee = feePctRoundTrip ?? 0.08;
  if (!Number.isFinite(resolvedFee) || resolvedFee < 0 || resolvedFee > 0.5) throw new Error('Fee must be between 0 and 0.5 percent.');
  if (!Number.isFinite(rrTarget) || rrTarget < 0.5 || rrTarget > 10) throw new Error('Invalid reward target.');
  if (!Number.isFinite(riskPerTradePct) || riskPerTradePct <= 0 || riskPerTradePct > 5) throw new Error('Risk must be greater than zero and at most 5 percent.');
  if (!Number.isInteger(bars) || bars < 240 || bars > 15000) throw new Error('Invalid historical bar count.');
  const history = await fetchHistoricalFuturesCandles(interval, bars);
  return compareBacktestHistory(history, {market, interval, riskPerTradePct, feePctRoundTrip: resolvedFee, rrTarget, allowShorts});
}

const rounded = (n, digits = 2) => Number.isFinite(n) ? Number(n.toFixed(digits)) : null;
const eligible = r => r.totalTrades >= 20 && r.expectancyR > 0 && r.profitFactor > 1;

/** Rank on development statistics only. Never pass holdout metrics here. */
export function rankDevelopment(records) {
  return [...records].sort((a,b) => Number(eligible(b))-Number(eligible(a)) ||
    (b.expectancyR ?? -Infinity)-(a.expectancyR ?? -Infinity) || b.totalTrades-a.totalTrades ||
    a.strategyId.localeCompare(b.strategyId));
}

function metrics(result) {
  return {
    totalTrades:result.totalTrades,wins:result.wins,losses:result.losses,
    winRatePct:rounded(result.winRatePct,1),avgWinR:rounded(result.avgWinR),avgLossR:rounded(result.avgLossR),
    expectancyR:rounded(result.expectancyR),totalR:rounded(result.totalR),profitFactor:rounded(result.profitFactor),
    netReturnPct:rounded(result.netReturnPct),maxDrawdownPct:rounded(result.maxDrawdownPct),
    maxConsecLosses:result.maxConsecLosses,finalEquity:rounded(result.finalEquity)
  };
}

export function compareBacktestHistory(history,opts) {
  const {market,interval}=opts;
  const candles=history.candles;
  if (!candles || candles.length < 240) throw new Error('Insufficient historical candles (240 minimum, including 205 warm-up).');
  const ind=precomputeIndicators(candles);
  const startIdx=205;
  const splitIdx=startIdx+Math.floor((candles.length-startIdx)*0.6);
  const buyAndHoldPct=rounded((candles[splitIdx-1].close/candles[startIdx].open-1)*100);
  const intraday=['asian_box_brk','lon_orb_1h','kz_box_20_10'];
  const development=BACKTEST_STRATEGIES.filter(meta=>['5m','15m','1h'].includes(interval)||!intraday.includes(meta.id)).map(meta=>({
    ...simulateSlice(candles,ind,meta.id,startIdx,splitIdx,opts),strategyId:meta.id,meta
  }));
  const ranked=rankDevelopment(development);
  const chosen=ranked.find(eligible);
  const holdout=chosen?simulateSlice(candles,ind,chosen.strategyId,splitIdx,candles.length,opts):null;
  const stress=chosen?simulateSlice(candles,ind,chosen.strategyId,splitIdx,candles.length,{...opts,feePctRoundTrip:opts.feePctRoundTrip*2}):null;
  const validationStatus=!chosen?'NO_DEVELOPMENT_CANDIDATE':
    holdout.totalTrades<30?'INSUFFICIENT_HOLDOUT_TRADES':
    !(holdout.expectancyR>0&&holdout.profitFactor>1&&stress.expectancyR>0&&stress.profitFactor>1)?'HOLDOUT_OR_STRESS_FAILED':
    'FURTHER_FORWARD_REVIEW_REQUIRED';
  const results=ranked.map(r=>{
    const sampled=r.equityCurve.length<=80?r.equityCurve:Array.from({length:80},(_,i)=>r.equityCurve[Math.round(i*(r.equityCurve.length-1)/79)]);
    return {
      strategyId:r.strategyId,strategyName:r.meta.name,description:r.meta.description,...metrics(r),
      isProfitFactor:rounded(r.profitFactor),oosProfitFactor:r===chosen?rounded(holdout.profitFactor):null,
      buyAndHoldPct,verdict:r.totalTrades<20?'Low Sample (<20)':eligible(r)?'Development candidate':'Development not qualified',
      equityCurve:sampled,recentTrades:r.trades.slice(-20).reverse().map(t=>({...t,rMultiple:rounded(t.rMultiple)}))
    };
  });
  return {
    asset:'GC=F',market,symbolLabel:'COMEX Gold Futures (GC=F)',
    dataSource:'Yahoo Finance COMEX GC=F rolling futures OHLCV (public research feed)',
    historyQuality:history.quality?{...history.quality,availableBars:history.quality.availableBars??candles.length,requestedBars:history.quality.requestedBars??candles.length}:null,
    historyNote:'Rolling GC=F, not a fixed-expiry GC/MGC contract. Roll gaps, missing/session-short bars and delayed data may affect results; 4H uses UTC buckets of completed hourly bars. Research sizing is fractional, not integer futures contracts.',
    interval,totalBarsFetched:candles.length,barsTested:candles.length-startIdx,
    testStart:new Date(candles[startIdx].time).toISOString(),
    splitDate:new Date(candles[splitIdx].time).toISOString(),
    testEnd:new Date(candles[candles.length-1].time).toISOString(),
    assumptions:{entryModel:'Next-bar Open (zero lookahead)',conflictRule:'Stop first on ambiguous candles; gap-through stop filled at worse open. Signal exits fill at next open. Risk denominator includes estimated round-trip cost. Drawdown uses closed-trade equity.',riskPerTradePct:opts.riskPerTradePct,feePctRoundTrip:opts.feePctRoundTrip,rrTarget:opts.rrTarget,allowShorts:opts.allowShorts},
    buyAndHoldPct,topStrategyId:chosen?.strategyId??null,selectionMethod:'development-only-v2',validationStatus,
    holdout:holdout?{strategyId:chosen.strategyId,base:metrics(holdout),stress:metrics(stress),stressFeePct:opts.feePctRoundTrip*2}:null,
    results,executionAllowed:false
  };
}

export function scoreEveryStrategy(history, opts) {
  const candles = history.candles;
  if (!candles || candles.length < 240) throw new Error('Insufficient historical candles.');
  const ind = precomputeIndicators(candles);
  const startIdx = 205;
  const splitIdx = startIdx + Math.floor((candles.length - startIdx) * 0.6);
  const intraday = ['asian_box_brk', 'lon_orb_1h', 'kz_box_20_10'];
  const list = BACKTEST_STRATEGIES.filter((meta) => ['5m', '15m', '1h'].includes(opts.interval) || !intraday.includes(meta.id));
  const rows = list.map((meta) => {
    const dev = simulateSlice(candles, ind, meta.id, startIdx, splitIdx, opts);
    const oos = simulateSlice(candles, ind, meta.id, splitIdx, candles.length, opts);
    return {
      id: meta.id, name: meta.name,
      devTrades: dev.totalTrades, devExp: rounded(dev.expectancyR), devPf: rounded(dev.profitFactor), devRet: rounded(dev.netReturnPct), devDd: rounded(dev.maxDrawdownPct),
      oosTrades: oos.totalTrades, oosExp: rounded(oos.expectancyR), oosPf: rounded(oos.profitFactor), oosRet: rounded(oos.netReturnPct), oosDd: rounded(oos.maxDrawdownPct),
    };
  });
  return {
    interval: opts.interval,
    from: new Date(candles[startIdx].time).toISOString().slice(0, 10),
    split: new Date(candles[splitIdx].time).toISOString().slice(0, 10),
    to: new Date(candles[candles.length - 1].time).toISOString().slice(0, 10),
    bars: candles.length,
    devBuyHoldPct: rounded((candles[splitIdx - 1].close / candles[startIdx].open - 1) * 100),
    holdoutBuyHoldPct: rounded((candles[candles.length - 1].close / candles[splitIdx].open - 1) * 100),
    rows,
  };
}
