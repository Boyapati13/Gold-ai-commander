import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseGoldFuturesHistory, fetchHistoricalFuturesCandles} from '../historicalFutures.js';
import {runBacktestComparison} from '../backtestEngine.js';
const base=Date.UTC(2026,0,1)/1000;
function payload(times, symbol='GC=F', changes={}) {return {chart:{result:[{meta:{symbol,regularMarketTime:times.at(-1)},timestamp:times,indicators:{quote:[{open:times.map(()=>3000),high:times.map(()=>3005),low:times.map(()=>2990),close:times.map(()=>3001),volume:times.map(()=>100),...changes}]}}]}};}
test('closed GC=F bars only; null, duplicate and snapshot timestamps excluded',()=>{
 const p=payload([base,base+900,base+900,base+1800,base+2700,base+2800], 'GC=F',{close:[3001,3002,3002,null,3003,3004]});
 const r=parseGoldFuturesHistory(p,'15m',(base+3000)*1000);
 assert.deepEqual(r.candles.map(c=>c.time),[base*1000,(base+900)*1000]);
 assert.equal(r.quality.invalidBars,1);assert.equal(r.quality.snapshotRows,1);assert.equal(r.quality.duplicateBars,1);assert.equal(r.quality.notClosed,1);
});
test('4h UTC buckets retain real session-short hours and exclude unfinished bucket',()=>{
 const r=parseGoldFuturesHistory(payload([base+3600,base+7200,base+10800,base+14400]),'4h',(base+18000)*1000);
 assert.equal(r.candles.length,1);assert.equal(r.candles[0].hourCount,3);assert.equal(r.candles[0].time,(base+3600)*1000);assert.equal(r.candles[0].volume,300);assert.equal(r.quality.partial4hBuckets,1);
});
test('rejects unexpected symbol, never falls back to crypto',async()=>{
 assert.throws(()=>parseGoldFuturesHistory(payload([base],'PAXGUSDT'),'1h',(base+10000)*1000),/GC=F/);
 const urls=[];await assert.rejects(fetchHistoricalFuturesCandles('1h',300,async url=>{urls.push(url);return new Response(JSON.stringify(payload([base],'PAXGUSDT')),{status:200});}),/No gold proxy was substituted/);
 assert.equal(urls.length,2);assert.ok(urls.every(u=>u.includes('GC%3DF')));
});
test('backtester rejects an unknown market or timeframe instead of silently substituting',async()=>{
 await assert.rejects(runBacktestComparison({market:'UNKNOWN'}),/Unsupported backtest market/);
 await assert.rejects(runBacktestComparison({market:'PAXG_PROXY'}),/Unsupported backtest market/);
 await assert.rejects(runBacktestComparison({interval:'3h'}),/Unsupported backtest interval/);
});

test('provider delay prevents a wall-clock-closed bar being accepted prematurely',()=>{
 const p=payload([base,base+3600,base+7200]);
 p.chart.result[0].meta.regularMarketTime=base+7500;
 const r=parseGoldFuturesHistory(p,'1h',(base+15000)*1000);
 assert.equal(r.candles.length,2);assert.equal(r.quality.notClosed,1);
});
