import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAssetSignal, runMultiTimeframeScanner } from '../signalEngine.js';

test('uses completed OHLCV bars, exposes current quote and falls back between Binance hosts', async () => {
  const savedFetch = globalThis.fetch;
  const now = Date.now();
  const intervalMs = {'5m':300000,'15m':900000,'1h':3600000,'4h':14400000,'1d':86400000};
  let fallbackRequests = 0;
  globalThis.fetch = async url => {
    const u = new URL(url);
    if (u.hostname === 'data-api.binance.vision') return new Response('unavailable',{status:503});
    if (u.hostname === 'api.binance.com') {
      fallbackRequests++;
      if (u.pathname.includes('klines')) {
        const ms = intervalMs[u.searchParams.get('interval')], base = Math.floor(now/ms)*ms;
        const rows = Array.from({length:220},(_, i)=>{
          const t = base - (219-i)*ms;
          const price = i===219 ? 9999 : 3500+i*.1;
          return [t,price-.5,price+1,price-1,price,100,t+ms-1];
        });
        return Response.json(rows);
      }
      return Response.json({lastPrice:'3522',closeTime:now,priceChange:1,priceChangePercent:0.1,highPrice:3525,lowPrice:3500,quoteVolume:1000});
    }
    const market = u.pathname.includes('GC%3DF') ? 3521 : 100;
    return Response.json({chart:{result:[{meta:{regularMarketPrice:market,chartPreviousClose:market,regularMarketTime:Math.floor(now/1000)}}]}});
  };
  try {
    const s = await analyzeAssetSignal('XAUUSD','15m');
    assert.equal(s.candleClose,3521.8);
    assert.equal(s.price,3522);
    assert.ok(Date.parse(s.candleCloseAt) <= Date.now());
    assert.ok(fallbackRequests >= 2);
    const scan = await runMultiTimeframeScanner();
    assert.equal(scan.assets[0].timeframes.length,5);
    assert.ok(scan.assets[0].timeframes.every(c => c.signal.candleClose < 4000));
    await assert.rejects(() => analyzeAssetSignal('XAUUSD','invalid'), /Unsupported interval/);
  } finally { globalThis.fetch = savedFetch; }
});
