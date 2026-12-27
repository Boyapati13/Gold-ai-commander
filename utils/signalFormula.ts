import { LiveSignal, ScannerResponse, SignalFormulaGate, SignalFormulaResult } from '../types';

const SEND_THRESHOLD = 70;

function minAtrPctForInterval(intervalKey: string): number {
  switch (intervalKey) {
    case '5m':
      return 0.03;
    case '15m':
      return 0.05;
    case '1h':
      return 0.1;
    case '4h':
      return 0.2;
    case '1d':
      return 0.4;
    default:
      return 0.05;
  }
}

function fmt(val: number): string {
  return val.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function evaluateSignalFormula(
  signal: LiveSignal,
  scanner: ScannerResponse | null
): SignalFormulaResult {
  const gates: SignalFormulaGate[] = [];
  const blockers: string[] = [];

  const isLong = signal.direction === 'LONG';
  const absScore = Math.abs(signal.score);
  const market = signal.marketStatus;

  // Gate 1: Market Hours & Macro Freshness (HARD GATE, max 20)
  let g1Score = 20;
  let g1Status: SignalFormulaGate['status'] = 'PASS';
  let g1Reading = 'Open & Fresh';
  let g1Detail = 'Spot Gold/COMEX and macro benchmarks are live.';

  if (market && (!market.isSpotOpen || market.isMacroStale)) {
    g1Score = 0;
    g1Status = 'BLOCK';
    g1Reading = market.isWeekendClosed
      ? 'Weekend Closed'
      : !market.isSpotOpen
        ? 'Holiday / Halted'
        : 'Macro Stale';
    g1Detail = market.lastMacroTimestamp
      ? `Last macro tick ${market.lastMacroTimestamp.slice(0, 16).replace('T', ' ')} UTC — proxy only.`
      : 'COMEX / macro feeds are closed or stale.';
    blockers.push(`Market closed or macro stale (${g1Reading})`);
  }
  gates.push({
    id: 'market',
    name: 'Market Hours & Macro',
    score: g1Score,
    maxScore: 20,
    status: g1Status,
    isHardGate: true,
    reading: g1Reading,
    detail: g1Detail,
  });

  // Gate 2: Confluence Magnitude (HARD GATE, max 25)
  let g2Score = 0;
  let g2Status: SignalFormulaGate['status'] = 'BLOCK';
  let g2Detail = `|Score| = ${absScore} (< 22 neutral zone — wait for conviction).`;

  if (absScore >= 50) {
    g2Score = 25;
    g2Status = 'PASS';
    g2Detail = `Strong conviction (|${signal.score}| ≥ 50).`;
  } else if (absScore >= 35) {
    g2Score = 20;
    g2Status = 'PASS';
    g2Detail = `Solid directional edge (|${signal.score}| ≥ 35).`;
  } else if (absScore >= 22) {
    g2Score = 14;
    g2Status = 'WARN';
    g2Detail = `Moderate edge (|${signal.score}| between 22–34).`;
  } else {
    blockers.push(`Confluence score too weak (${signal.score > 0 ? '+' : ''}${signal.score}, need ≥ ±22)`);
  }
  gates.push({
    id: 'confluence',
    name: 'Confluence Conviction',
    score: g2Score,
    maxScore: 25,
    status: g2Status,
    isHardGate: true,
    reading: `${signal.score > 0 ? '+' : ''}${signal.score} (${signal.verdict})`,
    detail: g2Detail,
  });

  // Gate 3: Multi-Timeframe Alignment (max 20, hard block if both 4H & 1D oppose)
  const cells = scanner?.assets?.find((a) => a.asset === signal.asset)?.timeframes ?? [];
  const totalTimeframes = cells.length || 5;
  const dirWord = isLong ? 'BUY' : 'SELL';
  const oppWord = isLong ? 'SELL' : 'BUY';

  let alignedTimeframes = 0;
  let htfBias: SignalFormulaResult['htfBias'] = 'Neutral';
  let g3Score = 10;
  let g3Status: SignalFormulaGate['status'] = 'WARN';
  let g3Reading = 'No scanner sync';
  let g3Detail = 'Waiting for multi-timeframe scanner snapshot.';

  if (cells.length > 0 && absScore >= 22) {
    alignedTimeframes = cells.filter((c) => c.verdict.includes(dirWord)).length;
    const htfCells = cells.filter((c) => c.intervalKey === '4h' || c.intervalKey === '1d');
    const htfAligned = htfCells.filter((c) => c.verdict.includes(dirWord)).length;
    const htfOpposed = htfCells.filter((c) => c.verdict.includes(oppWord)).length;

    if (htfAligned === 2) htfBias = isLong ? 'Bullish' : 'Bearish';
    else if (htfOpposed === 2) htfBias = isLong ? 'Bearish' : 'Bullish';
    else if (htfAligned === 1 && htfOpposed === 1) htfBias = 'Mixed';
    else htfBias = htfAligned > 0 ? (isLong ? 'Bullish' : 'Bearish') : htfOpposed > 0 ? (isLong ? 'Bearish' : 'Bullish') : 'Neutral';

    const baseAlign = Math.round((alignedTimeframes / totalTimeframes) * 14);
    const htfBonus = htfOpposed === 2 ? 0 : htfAligned === 2 ? 6 : htfAligned >= 1 && htfOpposed === 0 ? 5 : 3;
    g3Score = Math.min(20, baseAlign + htfBonus);
    g3Reading = `${alignedTimeframes}/${totalTimeframes} ${dirWord} · HTF ${htfBias}`;

    if (htfOpposed === 2) {
      g3Status = 'BLOCK';
      g3Score = 0;
      g3Detail = `Both 4H and 1D oppose this ${dirWord} signal — counter-trend trap risk.`;
      blockers.push(`4H and 1D both oppose ${dirWord}`);
    } else if (alignedTimeframes >= 3 && htfOpposed === 0) {
      g3Status = 'PASS';
      g3Detail = `Aligned across ${alignedTimeframes}/${totalTimeframes} timeframes with supportive HTF.`;
    } else {
      g3Status = 'WARN';
      g3Detail = `Partial alignment (${alignedTimeframes}/${totalTimeframes} TFs agree; HTF ${htfBias}).`;
    }
  } else if (cells.length > 0) {
    alignedTimeframes = cells.filter((c) => c.verdict !== 'NEUTRAL').length;
    g3Score = 0;
    g3Status = 'WARN';
    g3Reading = `Signal Neutral`;
    g3Detail = `Current timeframe has no directional signal to align.`;
  }
  gates.push({
    id: 'mtf',
    name: 'MTF & HTF Alignment',
    score: g3Score,
    maxScore: 20,
    status: g3Status,
    isHardGate: true,
    reading: g3Reading,
    detail: g3Detail,
  });

  // Gate 4: Trend / Regime Clarity via ADX (max 10)
  const adx = signal.indicators.adx;
  let g4Score = 2;
  let g4Status: SignalFormulaGate['status'] = 'WARN';
  let g4Detail = 'Flat chop (ADX < 18) — higher whipsaw risk.';
  if (adx >= 25) {
    g4Score = 10;
    g4Status = 'PASS';
    g4Detail = 'Strong trending regime (ADX ≥ 25).';
  } else if (adx >= 18) {
    g4Score = 7;
    g4Status = 'PASS';
    g4Detail = 'Developing directional momentum (ADX 18–24.9).';
  } else if (signal.indicators.bbSqueeze || signal.indicators.sweep) {
    g4Score = 5;
    g4Status = 'WARN';
    g4Detail = 'Low ADX, but active squeeze/sweep setup detected.';
  }
  gates.push({
    id: 'regime',
    name: 'Regime Clarity (ADX)',
    score: g4Score,
    maxScore: 10,
    status: g4Status,
    isHardGate: false,
    reading: `ADX ${adx.toFixed(1)} · ${signal.regime}`,
    detail: g4Detail,
  });

  // Gate 5: Volatility & Liquidity Floor (HARD GATE, max 10)
  const atrPct =
    signal.indicators.atrPct !== undefined
      ? signal.indicators.atrPct
      : signal.price > 0
        ? Number(((signal.levels.atr / signal.price) * 100).toFixed(3))
        : 0;
  const volRatio = signal.indicators.volumeRatio;
  const minAtr = minAtrPctForInterval(signal.intervalKey);

  let g5Score = 10;
  let g5Status: SignalFormulaGate['status'] = 'PASS';
  let g5Reading = `ATR ${atrPct.toFixed(2)}%${volRatio !== undefined ? ` · Vol ${volRatio.toFixed(2)}x` : ''}`;
  let g5Detail = 'Healthy volatility and active candle participation.';

  if (atrPct < minAtr) {
    g5Score = 0;
    g5Status = 'BLOCK';
    g5Detail = `Dead tape: ATR ${atrPct.toFixed(3)}% < ${minAtr.toFixed(2)}% minimum for ${signal.interval}.`;
    blockers.push(`Volatility too low for ${signal.interval} (ATR ${atrPct.toFixed(3)}%)`);
  } else if (volRatio !== undefined && volRatio < 0.25) {
    g5Score = 2;
    g5Status = 'BLOCK';
    g5Detail = `Ultra-thin candle volume (${volRatio.toFixed(2)}x of 20-bar average).`;
    blockers.push(`Thin liquidity (${volRatio.toFixed(2)}x average volume)`);
  } else if (atrPct > 1.8) {
    g5Score = 4;
    g5Status = 'WARN';
    g5Detail = 'Extreme volatility spike — reduce size and expect wider slippage.';
  } else if (volRatio !== undefined && volRatio < 0.6) {
    g5Score = 6;
    g5Status = 'WARN';
    g5Detail = `Below-average volume (${volRatio.toFixed(2)}x) — wait for session expansion.`;
  }
  gates.push({
    id: 'liquidity',
    name: 'Volatility & Liquidity',
    score: g5Score,
    maxScore: 10,
    status: g5Status,
    isHardGate: true,
    reading: g5Reading,
    detail: g5Detail,
  });

  // Gate 6: Momentum Chase Guard (RSI) (max 10)
  const rsi = signal.indicators.rsi;
  let g6Score = 10;
  let g6Status: SignalFormulaGate['status'] = 'PASS';
  let g6Detail = `RSI ${rsi.toFixed(1)} leaves room for continuation.`;

  if (isLong) {
    if (rsi > 75) {
      g6Score = 0;
      g6Status = 'WARN';
      g6Detail = `Overbought (RSI ${rsi.toFixed(1)} > 75) — avoid chasing highs; wait for pullback.`;
    } else if (rsi > 68) {
      g6Score = 5;
      g6Status = 'WARN';
      g6Detail = `Slightly stretched (RSI ${rsi.toFixed(1)}) — prefer pullback entry.`;
    } else if (rsi < 30 && signal.indicators.sweep !== 'BULLISH_SSL_SWEEP') {
      g6Score = 6;
      g6Status = 'WARN';
      g6Detail = `Deep oversold (RSI ${rsi.toFixed(1)}) — wait for bullish candle close.`;
    }
  } else {
    if (rsi < 25) {
      g6Score = 0;
      g6Status = 'WARN';
      g6Detail = `Oversold (RSI ${rsi.toFixed(1)} < 25) — avoid shorting the hole; wait for bounce.`;
    } else if (rsi < 32) {
      g6Score = 5;
      g6Status = 'WARN';
      g6Detail = `Slightly stretched (RSI ${rsi.toFixed(1)}) — prefer pullback entry.`;
    } else if (rsi > 70 && signal.indicators.sweep !== 'BEARISH_BSL_SWEEP') {
      g6Score = 6;
      g6Status = 'WARN';
      g6Detail = `Extended upside (RSI ${rsi.toFixed(1)}) — wait for bearish break confirmation.`;
    }
  }
  gates.push({
    id: 'momentum',
    name: 'Entry / Chase Guard',
    score: g6Score,
    maxScore: 10,
    status: g6Status,
    isHardGate: false,
    reading: `RSI ${rsi.toFixed(1)}${signal.indicators.sweep ? ' · Sweep' : signal.indicators.fvg ? ' · FVG' : ''}`,
    detail: g6Detail,
  });

  // Gate 7: Risk/Reward & Basis Spread (max 5)
  const rrOk = signal.levels.rrTP2 >= 2.0;
  const gapPct = market?.proxyGapPct ?? null;
  const gapOk = gapPct === null || Math.abs(gapPct) <= 0.5;
  const g7Score = (rrOk ? 3 : 0) + (gapOk ? 2 : 0);
  const g7Status: SignalFormulaGate['status'] = rrOk && gapOk ? 'PASS' : 'WARN';
  const g7Reading = `TP2 ${signal.levels.rrTP2}R${gapPct !== null ? ` · Gap ${gapPct >= 0 ? '+' : ''}${gapPct.toFixed(2)}%` : ''}`;
  const g7Detail = gapOk
    ? 'Risk/reward meets minimum 2.0R target and proxy basis is tight.'
    : `PAXG vs COMEX GC=F gap is ${gapPct?.toFixed(2)}% (> 0.50%) — verify live broker quote.`;

  gates.push({
    id: 'rr',
    name: 'R:R & Proxy Spread',
    score: g7Score,
    maxScore: 5,
    status: g7Status,
    isHardGate: false,
    reading: g7Reading,
    detail: g7Detail,
  });

  const dispatchScore = gates.reduce((sum, g) => sum + g.score, 0);
  const hasBlocker = blockers.length > 0;

  let decision: SignalFormulaResult['decision'];
  if (hasBlocker) {
    decision = 'HOLD (NO SEND)';
  } else if (dispatchScore >= SEND_THRESHOLD) {
    decision = 'SEND SIGNAL';
  } else {
    decision = 'WAIT CONFIRMATION';
  }

  const equation = `${gates.map((g) => g.score).join(' + ')} = ${dispatchScore} / 100 (Need ≥ ${SEND_THRESHOLD} & 0 Hard Blocks)`;

  const triggerRule = isLong
    ? `Enter LONG only after a ${signal.interval} candle closes above $${fmt(signal.indicators.ema20)} (or sweeps below $${fmt(signal.indicators.swingLow ?? signal.levels.stopLoss)} and reclaims $${fmt(signal.levels.entry)}).`
    : `Enter SHORT only after a ${signal.interval} candle closes below $${fmt(signal.indicators.ema20)} (or sweeps above $${fmt(signal.indicators.swingHigh ?? signal.levels.stopLoss)} and rejects $${fmt(signal.levels.entry)}).`;

  const invalidationRule = isLong
    ? `Cancel / exit immediately on a clean close below $${fmt(signal.levels.stopLoss)} (${signal.levels.stopPct.toFixed(2)}% risk) or if 4H flips SELL.`
    : `Cancel / exit immediately on a clean close above $${fmt(signal.levels.stopLoss)} (${signal.levels.stopPct.toFixed(2)}% risk) or if 4H flips BUY.`;

  return {
    decision,
    actionable: decision === 'SEND SIGNAL',
    dispatchScore,
    maxScore: 100,
    threshold: SEND_THRESHOLD,
    equation,
    gates,
    blockers,
    alignedTimeframes,
    totalTimeframes,
    htfBias,
    triggerRule,
    invalidationRule,
  };
}

export function buildSignalMessage(
  signal: LiveSignal,
  result: SignalFormulaResult
): string {
  const headerTag =
    result.decision === 'SEND SIGNAL'
      ? 'SIGNAL READY'
      : result.decision === 'WAIT CONFIRMATION'
        ? 'WATCH / WAIT CONFIRMATION'
        : 'NO-TRADE / HOLD';

  const lines = [
    `[XAU/USD · ${signal.interval}] ${headerTag} — ${signal.verdict} (${signal.direction})`,
    `Formula Score: ${result.dispatchScore}/100 (${result.equation.split('=')[0].trim()}) | Confluence: ${signal.score > 0 ? '+' : ''}${signal.score}/100`,
    `Strategy: ${signal.matchedStrategy} | Regime: ${signal.regime} (ADX ${signal.indicators.adx.toFixed(1)})`,
    `MTF Alignment: ${result.alignedTimeframes}/${result.totalTimeframes} TFs | HTF: ${result.htfBias}`,
    ``,
    `Entry: $${fmt(signal.levels.entry)}`,
    `Stop Loss: $${fmt(signal.levels.stopLoss)} (-${signal.levels.stopPct.toFixed(2)}%)`,
    `TP1 (1.5R): $${fmt(signal.levels.tp1)}`,
    `TP2 (2.5R): $${fmt(signal.levels.tp2)}`,
    `TP3 (3.5R): $${fmt(signal.levels.tp3)}`,
    ``,
    `Trigger: ${result.triggerRule}`,
    `Invalidation: ${result.invalidationRule}`,
  ];

  if (result.blockers.length > 0) {
    lines.push(``);
    lines.push(`Hard Blocks: ${result.blockers.join(' | ')}`);
  }

  if (signal.marketStatus && (!signal.marketStatus.isSpotOpen || signal.marketStatus.isMacroStale)) {
    lines.push(
      `Warning: ${signal.marketStatus.label}${
        signal.marketStatus.proxyGapUsd !== null
          ? ` | PAXG vs GC=F gap ${signal.marketStatus.proxyGapUsd >= 0 ? '+' : ''}$${signal.marketStatus.proxyGapUsd.toFixed(2)}`
          : ''
      }`
    );
  }

  lines.push(`Generated (Rule-Based, No AI): ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  return lines.join('\n');
}
