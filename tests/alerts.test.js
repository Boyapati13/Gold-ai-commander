import { test } from 'node:test';
import assert from 'node:assert/strict';
import { evaluateSignalFormula, buildSignalMessage } from '../utils/signalFormulaCore.js';
import { collectConfirmedAlerts } from '../utils/confirmedAlerts.js';

const now = Date.parse('2026-12-28T15:15:20Z');
const iso = ms => new Date(ms).toISOString();
function makeSignal(intervalKey = '15m', overrides = {}) {
  const closeAt = iso(now - 20_000);
  return {
    asset: 'XAUUSD', interval: intervalKey, intervalKey, updatedAt: iso(now), candleCloseAt: closeAt,
    candleClose: 3600, candleOpen: 3598, quoteObservedAt: iso(now), quotePrice: 3601, price: 3601,
    direction: 'LONG', verdict: 'STRONG BUY', score: 60, regime: 'Trending',
    matchedStrategy: 'EMA trend',
    indicators: { ema20: 3595, adx: 30, atrPct: 0.6, volumeRatio: 1.4, rsi: 57 },
    levels: { entry: 3600, stopLoss: 3590, stopDistance: 10, tp1: 3615, tp2: 3625, tp3: 3635, rrTP2: 2.5, stopPct: 0.28 },
    marketStatus: { isSpotOpen: true, isMacroStale: false, proxyGapPct: 0.1 },
    ...overrides,
  };
}
function scanner(signal = makeSignal(), overrides = {}) {
  return { updatedAt: iso(now), assets: [{ asset: 'XAUUSD', timeframes: ['5m', '15m', '1h', '4h', '1d'].map(iv => {
    const s = iv === signal.intervalKey ? signal : makeSignal(iv);
    return { intervalKey: iv, verdict: s.verdict, signal: s };
  }) }], ...overrides };
}

test('fresh closed candle plus near quote and aligned scanner can dispatch', () => {
  const signal = makeSignal();
  const result = evaluateSignalFormula(signal, scanner(signal), now);
  assert.equal(result.decision, 'SEND SIGNAL');
  assert.equal(result.confirmed, true);
  assert.match(buildSignalMessage(signal, result), /proxy-derived levels/);
});

test('missing or expired snapshot, quote, macro, or higher timeframe cannot dispatch', () => {
  for (const patch of [
    { updatedAt: iso(now - 91_000) },
    { quoteObservedAt: undefined },
    { candleCloseAt: iso(now - 2 * 3600000) },
    { marketStatus: undefined },
    { marketStatus: { isSpotOpen: false, isMacroStale: true } },
    { marketStatus: { isSpotOpen: true, isMacroStale: false, proxyGapPct: null } },
    { marketStatus: { isSpotOpen: true, isMacroStale: false, proxyGapPct: 1.1 } },
  ]) {
    const s = makeSignal('15m', patch);
    assert.equal(evaluateSignalFormula(s, scanner(s), now).actionable, false, JSON.stringify(patch));
  }
  const s = makeSignal();
  assert.equal(evaluateSignalFormula(s, null, now).actionable, false);
  assert.equal(evaluateSignalFormula(s, scanner(s, { updatedAt: iso(now - 91_000) }), now).actionable, false);
  const partial = scanner(s);
  partial.assets[0].timeframes = partial.assets[0].timeframes.slice(0, 3);
  assert.equal(evaluateSignalFormula(s, partial, now).actionable, false);
});

test('forming/unconfirmed or chased quote cannot be a ready trade', () => {
  for (const patch of [{ candleClose: 3590 }, { quotePrice: 3603 }, { quotePrice: 3594 }, { verdict: 'NEUTRAL', score: 0 }]) {
    const s = makeSignal('15m', patch);
    assert.notEqual(evaluateSignalFormula(s, scanner(s), now).decision, 'SEND SIGNAL');
  }
});

test('legacy proxy and public COMEX responses never generate confirmed trade alerts', () => {
  const scan = scanner();
  assert.equal(collectConfirmedAlerts(scan, {}, 70, now).alerts.length, 0);
  const publicScan = { ...scan, assets: [{ asset:'GC=F', timeframes:scan.assets[0].timeframes.map(c=>({...c,signal:{...c.signal,asset:'GC=F',sourceType:'COMEX_PUBLIC',marketStatus:{...c.signal.marketStatus,executionEligible:false,brokerVerified:false}}})) }] };
  const signal=publicScan.assets[0].timeframes[1].signal;
  const result=evaluateSignalFormula(signal,publicScan,now);
  assert.equal(result.actionable,false);
  assert.match(buildSignalMessage(signal,result),/COMEX GC=F delayed research/);
  const batch=collectConfirmedAlerts(publicScan,{},70,now);
  assert.equal(batch.alerts.length,0);
  assert.ok(Object.values(batch.state).every(t=>t==='HOLD'));
  // Mislabelled "eligible" public quotes are still rejected.
  signal.marketStatus.executionEligible=true;
  signal.marketStatus.brokerVerified=true;
  assert.equal(collectConfirmedAlerts(publicScan,{},70,now).alerts.length,0);
  assert.equal(evaluateSignalFormula(signal,publicScan,now).actionable,false);
});

test('short signal confirms only below EMA and with a valid short stop', () => {
  const s = makeSignal('15m', { direction: 'SHORT', verdict:'STRONG SELL', score:-60, candleClose:3590, quotePrice:3590,
    levels: { entry:3590, stopLoss:3600, stopDistance:10, tp1:3575, tp2:3565, tp3:3555, rrTP2:2.5, stopPct:0.28 } });
  const scan = scanner(s);
  scan.assets[0].timeframes = scan.assets[0].timeframes.map(c => ({ ...c, verdict:'STRONG SELL' }));
  assert.equal(evaluateSignalFormula(s, scan, now).actionable, true);
  assert.equal(evaluateSignalFormula({ ...s, quotePrice:3600 }, scan, now).actionable, false);
});

