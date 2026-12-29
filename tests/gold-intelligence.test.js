import test from 'node:test';
import assert from 'node:assert/strict';
import {buildGoldIntelligence,researchGauges} from '../research/gold-intelligence.js';
import {makeEvidenceSnapshot,startTauricCapture} from '../research/tauric-capture.js';
import {validateTradingAgentsReport} from '../research/tradingagents-report.js';

const now=Date.parse('2026-12-29T06:30:00Z'),step=900000;
const q=(key,name,price,changePct,observedAt=now-60000)=>({key,name,price,changePct,observedAt,stale:false});
function fixture(){
 return {source:'TAURIC_RESEARCH',executionEligible:false,interval:'15m',retrievedAt:now,quote:q('future:XCEC:GC/continuous','Gold',4000,0.2),
  context:[q('series:usd-index','US Dollar Index',99,-.2),q('series:us.treasury.yield_index.10y','US 10Y Yield',4.2,-.1),q('series:vix','CBOE Volatility Index',18,.5)],
  bars:Array.from({length:25},(_,i)=>({time:now-(26-i)*step,closeTime:now-(25-i)*step,contract:'GCG7',close:4000+i,high:4004+i,low:3997+i})),
  news:[{id:'one',availableAt:now-60000},{id:'one',availableAt:now-60000},{id:'future',availableAt:now+60000}],positioning:{net:-500,observedAt:now-86400000},unavailable:[]};
}
test('specialist checks observe evidence, flag imminent news, and cannot authorize trades',()=>{
 const r=fixture();
 const calendar={updatedAt:new Date(now).toISOString(),sources:[{ok:true}],events:[{title:'CPI',time:new Date(now+10*60000).toISOString()}]};
 const result=buildGoldIntelligence(r,null,calendar,now);
 assert.equal(result.executionEligible,false);assert.equal(result.verdict,'RESEARCH_ONLY');assert.equal(result.cards.length,5);
 assert.equal(result.cards[0].status,'observed');assert.equal(result.cards[1].status,'caution');assert.equal(result.cards[2].status,'observed');
 assert.equal(result.cards[3].status,'limited');assert.equal(result.cards[4].status,'caution');
 r.context[0].stale=true;assert.equal(buildGoldIntelligence(r,null,null,now).cards[0].status,'limited');
 assert.equal(buildGoldIntelligence(r,null,null,now).cards[1].summary.includes('unavailable'),true);
});
test('ambiguous cross-asset identities and unavailable news are never invented',()=>{
 const r=fixture();r.context.push(q('series:second-dollar','US Dollar Index',100,.1));assert.equal(researchGauges(r.context).has('usd_index'),false);
 r.unavailable=['news'];const snap=makeEvidenceSnapshot(r,now);
 assert.equal('news_matches' in snap.features,false);assert.equal('usd_index' in snap.features,false);
 assert.equal(snap.features.cot_net.value,-500);assert.equal(snap.executionEligible,false);
 assert.throws(()=>makeEvidenceSnapshot({...r,source:'COMEX_PUBLIC'},now));
});
test('capture logs only numeric point-in-time features and excludes future articles',()=>{
 const snap=makeEvidenceSnapshot(fixture(),now);
 assert.equal(snap.features.news_matches.value,1);assert.equal(snap.features.vix.value,18);
 assert.ok(snap.features.us10y_yield.observedAt<=snap.capturedAt);assert.equal(snap.goldBar.contract,'GCG7');assert.ok(!JSON.stringify(snap).includes('future article'));
});
test('private capture runs without polling in UI, reports success and isolates failures',async()=>{
 let written;const handle=startTauricCapture(async()=>fixture(),'/private/evidence',{clock:()=>now,writer:async(_,x)=>{written=x;}});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(handle.getStatus().status,'collecting');assert.equal(written.capturedAt,now);handle.stop();
 const fail=startTauricCapture(async()=>{throw Error('missing');},'/private/evidence',{writer:async()=>{}});
 await new Promise(resolve=>setImmediate(resolve));assert.equal(fail.getStatus().status,'unavailable');fail.stop();
});
test('external report does not imply execution; old or invalid brief withheld',()=>{
 const r={schemaVersion:'tradingagents-gold-v1',source:'TRADINGAGENTS',executionEligible:false,createdAt:new Date(now).toISOString(),report:'Fixture research'};
 assert.ok(validateTradingAgentsReport(r,now));assert.equal(validateTradingAgentsReport({...r,executionEligible:true},now),null);assert.equal(validateTradingAgentsReport(r,now+3*3600000),null);
});
