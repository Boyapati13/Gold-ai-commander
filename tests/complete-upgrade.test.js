import test from 'node:test';
import assert from 'node:assert/strict';
import {estimateSpotRisk,recordJournalExit} from '../research/spot-risk.js';
import {compareBacktestHistory,rankDevelopment} from '../backtestEngine.js';
import {studyPrivateNewsHistory} from '../research/news-strategy.js';
const risk={equity:25000,riskPct:1,direction:'LONG',entry:3000,stopLoss:2980,takeProfit:3050,leverage:100,contractSizeOz:100,lotStep:.01,spread:.3,slippage:.3,commission:7,freeMargin:25000,dailyRemaining:180,totalRemaining:500,reserve:20,propFirmMode:true};
test('lot sizing respects smaller drawdown headroom and includes spread, slippage and commission',()=>{
 const r=estimateSpotRisk(risk);assert.ok(r.size>0);assert.ok(r.riskDollars<=160);assert.equal(r.riskBudget,160);assert.ok(r.estFees>0);assert.ok(r.rr<2.5);
 assert.equal(estimateSpotRisk({...risk,freeMargin:1}).size,0);
 assert.equal(estimateSpotRisk({...risk,dailyRemaining:0}).size,0);
 assert.equal(estimateSpotRisk({...risk,totalRemaining:NaN}),null);
 assert.equal(estimateSpotRisk({...risk,spread:NaN}),null);
 assert.equal(estimateSpotRisk({...risk,stopLoss:3010}),null);
 assert.equal(estimateSpotRisk({...risk,contractSizeOz:10}).riskDollars<=160,true);
});
test('journal records net actual outcomes, not target prices, including losses at unchanged entry',()=>{
 const trade={direction:'LONG',entryPrice:3000,positionSize:.2,contractSizeOz:10,sizeUnit:'lots',riskAmount:40};
 const result=recordJournalExit(trade,3000,7);assert.equal(result.pnl,-7);assert.equal(result.status,'LOSS');
 assert.equal(recordJournalExit({...trade,direction:'SHORT'},2990,2).pnl,18);
 assert.equal(recordJournalExit(trade,3010,-2),null);
 assert.equal(recordJournalExit(trade,3010,NaN),null);
});
test('ranking ignores tempting holdout and disqualifies low samples and undefined PF',()=>{
 const records=[{strategyId:'a',totalTrades:30,expectancyR:.5,profitFactor:2,oosProfitFactor:.01},{strategyId:'b',totalTrades:30,expectancyR:.1,profitFactor:1.2,oosProfitFactor:100},{strategyId:'c',totalTrades:19,expectancyR:100,profitFactor:100},{strategyId:'d',totalTrades:30,expectancyR:100,profitFactor:null}];
 assert.equal(rankDevelopment(records)[0].strategyId,'a');
});
test('changing only holdout candles cannot affect development metrics or selection',()=>{
 const candles=Array.from({length:3000},(_,i)=>{const price=3000+Math.sin(i/8)*35+Math.sin(i/110)*45+i*.02;return {time:Date.UTC(2019,0,1)+i*3600000,open:price,close:price+Math.sin(i)*3,high:price+6,low:price-6,volume:100+i%30};});
 const opts={market:'GC_FUTURES',interval:'1h',riskPerTradePct:1,feePctRoundTrip:.08,rrTarget:2.5,allowShorts:true};
 const base=compareBacktestHistory({candles},opts);const changed=compareBacktestHistory({candles:candles.map(b=>b.time>=Date.parse(base.splitDate)?{...b,open:b.open*2,close:b.close*2,high:b.high*2,low:b.low*2}:b)},opts);
 assert.equal(base.topStrategyId,changed.topStrategyId);
 assert.deepEqual(base.results.map(({oosProfitFactor,...x})=>x),changed.results.map(({oosProfitFactor,...x})=>x));
 assert.equal(base.executionAllowed,false);
 assert.equal(base.results.filter(x=>x.oosProfitFactor!==null).length<=1,true);
});
test('private surprise research rejects late consensus and release data and stays non-executable',()=>{
 const step=300000,t=Date.UTC(2026,0,1,13,30),iso=n=>new Date(n).toISOString();
 const events=[{id:'one',title:'CPI',category:'CPI inflation',source:'BLS',time:iso(t),surprise:{metric:'headline-cpi-mom',actual:.2,consensus:.3,consensusKnownAt:iso(t-1000),actualKnownAt:iso(t+1000),source:'test archive'}}];
 const candles=Array.from({length:18},(_,i)=>{const price=3000+(i>=6?i-5:0);return {time:t+(i-6)*step,closeTime:t+(i-5)*step-1,open:price,close:price,high:price+3,low:price-3,volume:100};});
 const run=()=>studyPrivateNewsHistory({events,candles,provenance:'fixture'},t+3600000);
 const a=run();assert.equal(a.surpriseComparison.holdout.matched,1);assert.equal(a.executionEligible,false);assert.equal(a.marketSource,'USER_PROVIDED_HISTORY');
 events[0].surprise.consensusKnownAt=iso(t);assert.equal(run().surpriseComparison.holdout.matched,0);
 events[0].surprise.consensusKnownAt=iso(t-1000);events[0].surprise.actualKnownAt=iso(t+600001);assert.equal(run().surpriseComparison.holdout.matched,0);
});
import {assessBrokerSnapshot} from '../research/broker-readiness.js';
test('broker data status fails closed on unknown entitlement, bad symbol, broken spread and aging snapshot',()=>{
 const now=Date.now(),feed={contracts:{gc:'GCG7'},snapshots:{gc:{symbol:'GCG7',bid:2999,ask:3000,observedAt:new Date(now-1000).toISOString(),delayed:false}}};
 assert.equal(assessBrokerSnapshot(feed,now).state,'FRESH_READ_ONLY');
 assert.equal(assessBrokerSnapshot(feed,now).executionEligible,false);
 assert.equal(assessBrokerSnapshot(feed,now+16000).state,'STALE');
 const snap=feed.snapshots.gc;for(const [patch,state] of [[{delayed:null},'UNVERIFIED'],[{delayed:true},'DELAYED'],[{symbol:'MGC'},'UNVERIFIED'],[{ask:2998},'UNVERIFIED'],[{observedAt:new Date(now+10000).toISOString()},'UNVERIFIED']])assert.equal(assessBrokerSnapshot({...feed,snapshots:{gc:{...snap,...patch}}},now).state,state);
});
