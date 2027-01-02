import assert from 'node:assert/strict';
import test from 'node:test';
import { ema, sessionOf, sessionVwap, vwapEmaDecision } from '../services/vwapEma.js';

test('VWAP resets with the New York session and the 9 EMA needs both sides', () => {
  assert.equal(sessionOf(Date.parse('2027-01-04T23:30:00Z')), '2027-01-04');
  assert.equal(sessionOf(Date.parse('2027-01-04T22:30:00Z')), '2027-01-03');
  assert.equal(sessionOf(Date.parse('2027-01-05T15:00:00Z')), '2027-01-04');
  const reset = sessionVwap([
    { time: Date.parse('2027-01-04T23:30:00Z'), high: 100, low: 100, close: 100, volume: 1 },
    { time: Date.parse('2027-01-05T23:30:00Z'), high: 200, low: 200, close: 200, volume: 1 },
  ]);
  assert.equal(reset[1], 200);
  const first = Date.parse('2027-01-04T23:00:00Z');
  const bars = [];
  for (let i = 0; i < 9; i += 1) bars.push({ time: first + i * 300000, open: 100, high: 101, low: 99, close: 100, volume: 10 });
  bars.push({ time: first + 9 * 300000, open: 110, high: 112, low: 109, close: 111, volume: 10 });
  const line = ema(bars.map((bar) => bar.close), 9);
  assert.ok(line[8] > 99 && line[8] < 101);
  assert.equal(vwapEmaDecision(bars, bars[9].time + 300000).verdict, 'BUY');
  const sellBars = bars.map((bar, index) => (index < 9 ? bar : { ...bar, open: 90, high: 91, low: 88, close: 89 }));
  assert.equal(vwapEmaDecision(sellBars, sellBars[9].time + 300000).verdict, 'SELL');
  assert.equal(vwapEmaDecision(bars.slice(0, 8), bars[8].time).verdict, 'NEUTRAL');
});
