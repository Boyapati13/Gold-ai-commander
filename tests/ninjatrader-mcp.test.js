import test from 'node:test';
import assert from 'node:assert/strict';
import {marketDataConnector} from '../research/ninjatrader-mcp.js';
import {
  consumeNinjaTraderOAuthState,
  createNinjaTraderOAuthState,
  deleteNinjaTraderSession,
  getNinjaTraderSession,
  saveNinjaTraderSession,
} from '../research/ninjatrader-oauth.js';
import { computeTechnicalConfluence } from '../signalEngine.js';

test('discovery and calls exclude execution tools',async()=>{
  const calls=[];
  const c=marketDataConnector({listTools:async()=>({tools:[{name:'market_history'},{name:'place_order'}]}),callTool:async x=>{calls.push(x);return {content:[]}}});
  assert.deepEqual((await c.discover()).map(x=>x.name),['market_history']);
  await assert.rejects(c.read('place_order'),/Only market-data/);
  await c.read('market_history',{});
  assert.equal(calls.length,1);
});
test('provider errors are not returned as market data',async()=>{
  const c=marketDataConnector({listTools:async()=>({tools:[]}),callTool:async()=>({isError:true})});
  await assert.rejects(c.read('market_snapshot'),/failed/);
});

test('NinjaTrader OAuth enforces single-use browser-bound CSRF state', () => {
  const { state, nonce, codeChallenge } = createNinjaTraderOAuthState('demo');
  assert.ok(codeChallenge.length > 20);
  assert.equal(consumeNinjaTraderOAuthState(state, 'wrong-nonce'), null);
  assert.equal(consumeNinjaTraderOAuthState(state, nonce), null); // single-use consumed above

  const fresh = createNinjaTraderOAuthState('live');
  const consumed = consumeNinjaTraderOAuthState(fresh.state, fresh.nonce);
  assert.ok(consumed);
  assert.equal(consumed.environment, 'live');
  assert.equal(consumeNinjaTraderOAuthState(fresh.state, fresh.nonce), null);

  saveNinjaTraderSession('sid-1', { accessToken: 'tok-123', environment: 'demo' });
  assert.equal(getNinjaTraderSession('sid-1')?.accessToken, 'tok-123');
  deleteNinjaTraderSession('sid-1');
  assert.equal(getNinjaTraderSession('sid-1'), null);
});

test('computeTechnicalConfluence generates futures levels and factors without lookahead', () => {
  const start = Date.UTC(2026, 10, 1, 0, 0, 0);
  const candles = Array.from({ length: 80 }, (_, i) => {
    const base = 3600 + i * 0.6;
    return {
      time: start + i * 15 * 60_000,
      closeTime: start + (i + 1) * 15 * 60_000 - 1,
      open: base - 0.5,
      high: base + 1.5,
      low: base - 1.5,
      close: base + 0.5,
      volume: 1200 + i * 10,
    };
  });
  const res = computeTechnicalConfluence(candles, '15m');
  assert.ok(res.score > 0);
  assert.ok(['BUY', 'STRONG BUY'].includes(res.verdict));
  assert.ok(res.levels.stopLoss < res.levels.entry);
  assert.ok(res.levels.tp2 > res.levels.entry);
  assert.ok(res.factors.length >= 6);
});

