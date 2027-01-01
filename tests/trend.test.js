import test from 'node:test';
import assert from 'node:assert/strict';
import {withGoldTrend} from '../desktop/trend.js';
const day=86400000,end=Date.UTC(2026,11,28,22),now=end+20*3600000;
const rows=[[],[],[],[],[[end,1,1,1,1,1]]];
function fixture(){
 const candles=Array.from({length:502},(_,i)=>{
 const time=end-17*3600000-(501-i)*day;
 return {time,closeTime:time+day-1,open:3601,high:3605,low:3600,close:3603,volume:32};
 });
 return {ticker:{symbol:'GC=F',observedAt:new Date(now-600000).toISOString(),price:123},candles};
}
test('only daily trend replaced, no rolling price spliced into intraday',()=>{
 const input=withGoldTrend(rows,fixture(),now);
 for(let i=0;i<4;i++)assert.equal(input[i],rows[i]);
 assert.equal(input[4].length,240);
 assert.equal(rows[4].length,1);
 assert.deepEqual(input[4].at(-1),[end,3601,3605,3600,3603,32]);
});
test('reject stale, incomplete, duplicate, mismatched and wrong symbol history',()=>{
 for(const edit of [s=>s.ticker.symbol='GLD',s=>s.ticker.observedAt=new Date(now-3600000).toISOString(),
  s=>s.candles.pop(),s=>s.candles.splice(0,303),s=>s.candles.at(-1).closeTime=now,
  s=>s.candles.push(s.candles.at(-1))]){
  const s=fixture();edit(s);assert.throws(()=>withGoldTrend(rows,s,now));
 }
 assert.throws(()=>withGoldTrend(rows,null,now));
});
test('separate GC trade confirms only the current market, never a missing daily candle',()=>{
 const s=fixture(),tick={source:'NinjaTrader GC 02-27',price:3530,updatedAt:new Date(now-3000).toISOString()};
 s.ticker.observedAt=new Date(now-2400000).toISOString();
 assert.equal(withGoldTrend(rows,s,now,tick)[4].at(-1)[4],3603);
 for(const a of [{price:0},{source:'MGC'},{updatedAt:new Date(now-90001).toISOString()},{updatedAt:new Date(now+1).toISOString()}])assert.throws(()=>withGoldTrend(rows,s,now,{...tick,...a}));
 s.ticker.observedAt=new Date(now-3600001).toISOString();assert.throws(()=>withGoldTrend(rows,s,now,tick));
 s.ticker.observedAt=new Date(now-2400000).toISOString();s.candles.pop();assert.throws(()=>withGoldTrend(rows,s,now,tick));
});
