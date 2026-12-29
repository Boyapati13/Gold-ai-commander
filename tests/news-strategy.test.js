import test from 'node:test';
import assert from 'node:assert/strict';
import {buildNewsStrategyStudy,NEWS_POLICY} from '../research/news-strategy.js';
const STEP=300000, t=Date.UTC(2026,11,10,13,30);
const source=[{source:'BLS',ok:true},{source:'BEA',ok:true},{source:'Federal Reserve',ok:true}];
const event=(time=t,id='e',category='CPI inflation',s='BLS')=>({time,id,title:category,category,source:s});
const bar=(time,open,high,low,close)=>({time,closeTime:time+STEP-1,open,high,low,close,volume:300});
function fixture(time=t){
  const b=[];for(let i=-6;i<12;i++)b.push(bar(time+i*STEP,3000,3002,2998,3000));
  b[6]=bar(time,3000,3004,2999,3003);
  b[7]=bar(time+STEP,3003,3006,3002,3005);
  b[8]=bar(time+2*STEP,3005,3007,3004,3005);
  b[9]=bar(time+3*STEP,3005,3018,3004,3010);
  return b;
}
const study=(candles=fixture(),events=[event()],now=t+3600000,calendarSources=source)=>buildNewsStrategyStudy({candles,events,now,calendarSources});
test('confirmed release enters after 10m confirmation AND 5m latency, costs stress same fill, never promotes',()=>{
  const x=study();const a=x.rows[0].baseCase.confirmation,b=x.rows[0].stressCase.confirmation;
  assert.equal(a.status,'trade');assert.equal(a.direction,'LONG');assert.equal(a.entryAt,t+15*60000);assert.equal(a.entry,3005);assert.equal(a.exitReason,'target');assert.equal(b.entry,a.entry);assert.ok(b.netR<a.netR);assert.equal(x.executionEligible,false);assert.equal(x.validationStatus,'INSUFFICIENT_HOLDOUT_TRADES');assert.equal(NEWS_POLICY.rewardR,2);
});
test('no range break, no direction or opposite follow-through abstains without fabricated win rate',()=>{
  const bars=fixture();bars[7]=bar(t+STEP,3003,3004,2999,3001);
  const x=study(bars);assert.equal(x.rows[0].baseCase.confirmation.reason,'no-range-break');assert.equal(x.summary.confirmation.full.winRatePct,null);assert.equal(x.summary.confirmation.full.profitFactor,null);assert.equal(x.summary.momentum.full.trades,1);
});
test('late gap, volatile impulse and range invalidation rejected, short side symmetric',()=>{
  const b=fixture();b[9]=bar(t+3*STEP,3010,3018,3009,3015);assert.equal(study(b).rows[0].baseCase.confirmation.reason,'late-or-invalidated-entry');
  const v=fixture();v[6]=bar(t,3000,3020,2999,3003);assert.equal(study(v).rows[0].baseCase.confirmation.reason,'extended-or-volatile');
  const inverted=fixture().map(b=>({...b,open:6000-b.open,high:6000-b.low,low:6000-b.high,close:6000-b.close}));assert.equal(study(inverted).rows[0].baseCase.confirmation.direction,'SHORT');
});
test('ambiguous bar stop first and gap-stop retains realized loss larger than one R',()=>{
  const b=fixture();b[9]=bar(t+3*STEP,3005,3020,2998,3000);assert.equal(study(b).rows[0].baseCase.confirmation.exitReason,'ambiguous-stop');
  b[9]=bar(t+3*STEP,3005,3006,3004,3005);b[10]=bar(t+4*STEP,2990,2992,2988,2990);
  const x=study(b).rows[0].baseCase.confirmation;assert.equal(x.exitReason,'gap-stop');assert.equal(x.exit,2990);assert.ok(x.netR< -2);
});
test('missing, duplicate, malformed, incomplete or overlapping observations excluded',()=>{
  const b=fixture();assert.equal(study(b.slice(1)).rows[0].excluded,'missing-or-duplicate-bars');
  assert.equal(study([...b,b[0]]).rows[0].excluded,'missing-or-duplicate-bars');
  assert.equal(study(b,[event()],t+10*60000).rows[0].excluded,'event-horizon-incomplete');
  assert.equal(study(b,[event(),event(t+30*60000,'other','FOMC','Federal Reserve')],t+120*60000).rows[0].excluded,'overlapping-release');
  assert.equal(study(b,[event(t+60000)]).rows[0].excluded,'not-aligned-to-5m');
});
test('chronological split retains no-trades, missing calendar blocks promotion',()=>{
  const times=[t,t+86400000,t+2*86400000,t+3*86400000,t+4*86400000];const x=study(times.flatMap(fixture),times.map((time,i)=>event(time,'e'+i)),times.at(-1)+3600000,source.slice(0,1));
  assert.equal(x.developmentEvents,3);assert.equal(x.holdoutEvents,2);assert.equal(x.summary.confirmation.holdout.trades,2);assert.equal(x.validationStatus,'INCOMPLETE_CALENDAR');
});

import {assessCalendarRisk} from '../utils/newsTradeGuard.js';
test('general technical alerts require fresh complete calendar and avoid ±15m news',()=>{
  const cal={updatedAt:new Date(t).toISOString(),sources:source,events:[]};
  assert.equal(assessCalendarRisk(cal,t).allowed,true);
  assert.equal(assessCalendarRisk({...cal,events:[{time:new Date(t+15*60000).toISOString()}]},t).reason,'scheduled-news-window');
  assert.equal(assessCalendarRisk({...cal,events:[{time:new Date(t-15*60000).toISOString()}]},t).allowed,false);
  assert.equal(assessCalendarRisk({...cal,events:[{time:'invalid'}]},t).allowed,false);
  assert.equal(assessCalendarRisk({...cal,sources:source.slice(0,2)},t).allowed,false);
  assert.equal(assessCalendarRisk(cal,t+21*60000).reason,'calendar-stale');
  assert.equal(assessCalendarRisk(null,t).allowed,false);
});
