import { test } from 'node:test';
import assert from 'node:assert/strict';
import { analyzeAssetSignal, runMultiTimeframeScanner, runFuturesScanner, fetchYahooFuturesCandles } from '../signalEngine.js';
import { collectConfirmedAlerts } from '../utils/confirmedAlerts.js';

const intervalMs = {'5m':300000,'15m':900000,'1h':3600000,'1d':86400000};
function fixture(url, now, overrides={}) {
  const u = new URL(url);
  const symbol=decodeURIComponent(u.pathname.split('/').pop());
  const ms=intervalMs[u.searchParams.get('interval')] || 3600000;
  const quoteTime=now-10*60000;
  const base=Math.floor(quoteTime/ms)*ms;
  const count=850;
  const bars=Array.from({length:count},(_,i)=>({t:(base-(count-1-i)*ms)/1000,p:i===count-1?9999:3500+i*.1}));
  return {chart:{result:[{meta:{symbol,regularMarketPrice:3585,regularMarketTime:Math.floor(quoteTime/1000),exchangeName:'CMX',chartPreviousClose:3550,...overrides},timestamp:bars.map(b=>b.t),indicators:{quote:[{open:bars.map(b=>b.p-.5),high:bars.map(b=>b.p+1),low:bars.map(b=>b.p-1),close:bars.map(b=>b.p),volume:bars.map(()=>100)}]}}]}};
}

test('Nasdaq is a separate listed future and spot symbols stay rejected', async () => {
  await assert.rejects(() => analyzeAssetSignal('ES=F', '1d'), /no spot\/token substitution/);
  await assert.rejects(() => analyzeAssetSignal('XAUUSD', '1d'), /no spot\/token substitution/);
});

test('COMEX rejects proxy, missing provider quote and wrong market without substituting', async()=>{
  const savedFetch=globalThis.fetch, urls=[];
  try {
    await assert.rejects(()=>analyzeAssetSignal('XAUUSD','15m'),/no spot\/token substitution/);
    await assert.rejects(()=>analyzeAssetSignal('GC=F','invalid'),/Unsupported interval/);
    for(const override of [{symbol:'PAXGUSDT'},{regularMarketTime:null},{regularMarketPrice:null}]) {
      globalThis.fetch=async url=>{urls.push(url);return Response.json(fixture(url,Date.now(),override));};
      await assert.rejects(()=>fetchYahooFuturesCandles('GC=F','5m'),/No proxy substituted/);
    }
    assert.equal(urls.length,6);
    assert.ok(urls.every(u=>u.includes('GC%3DF')));
  } finally {globalThis.fetch=savedFetch;}
});

test('both scanners share completed COMEX bars, genuine delayed quote, host fallback; no trade dispatch',async()=>{
  const savedFetch=globalThis.fetch, now=Date.now(), urls=[];
  globalThis.fetch=async url=>{
    urls.push(url);
    const u=new URL(url);
    if(u.hostname==='query1.finance.yahoo.com' && u.pathname.includes('GC%3DF') && u.searchParams.get('range')!=='5d') return new Response('unavailable',{status:503});
    return Response.json(fixture(url,now));
  };
  try {
    const s=await analyzeAssetSignal('GC=F','15m');
    assert.equal(s.candleClose,3584.8);
    assert.equal(s.price,3585);
    assert.equal(s.asset,'GC=F');
    assert.equal(s.sourceType,'COMEX_PUBLIC');
    assert.equal(s.marketStatus.executionEligible,false);
    assert.equal(s.marketStatus.brokerVerified,false);
    assert.equal(Date.parse(s.quoteObservedAt),Math.floor((now-600000)/1000)*1000);
    assert.ok(Date.parse(s.candleCloseAt)<=Date.parse(s.quoteObservedAt));
    assert.ok(s.marketStatus.quoteDelaySeconds>=600);
    const scan=await runMultiTimeframeScanner();
    assert.equal(scan.assets[0].asset,'GC=F');
    assert.equal(scan.assets[0].timeframes.length,5);
    assert.deepEqual(scan.assets[0].timeframes,(await runFuturesScanner()).timeframes);
    assert.ok(scan.assets[0].timeframes.every(c=>c.signal.sourceType==='COMEX_PUBLIC' && c.signal.candleClose<4000 && c.signal.barsAnalyzed>=200));
    assert.equal(collectConfirmedAlerts(scan,{},70,Date.now()).alerts.length,0);
    assert.ok(urls.some(u=>u.includes('query2.finance.yahoo.com')));
    assert.ok(urls.every(u=>!u.includes('binance')&&!u.includes('PAXG')));
  } finally {globalThis.fetch=savedFetch;}
});
