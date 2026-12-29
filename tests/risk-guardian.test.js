import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assessRisk,estimateManualRisk} from '../research/risk-guardian.js';

const fixture = () => ({now:100000,account:{accountId:'fixture',verified:true,asOf:99000,tradingAllowed:true,openOrders:0,openPositions:0,dailyRemaining:300,totalRemaining:500},rules:{accountId:'fixture',verified:true,symbol:'MGC',maxContracts:2,reserveUsd:50},trade:{symbol:'MGC',contracts:2,stopDistance:5,roundTripCostUsd:3}});
test('valid advisory assessment',()=>assert.deepEqual(assessRisk(fixture()),{allowed:true,estimatedLossUsd:106,availableUsd:250,advisoryOnly:true}));
test('stale account blocks',()=>{const f=fixture();f.account.asOf=0;assert.equal(assessRisk(f).reason,'stale-account');});
test('loss budget blocks',()=>{const f=fixture();f.trade.stopDistance=15;assert.equal(assessRisk(f).reason,'loss-budget');});
test('missing verified rules blocks',()=>{const f=fixture();f.rules.verified=false;assert.equal(assessRisk(f).allowed,false);});
test('existing exposure blocks',()=>{const f=fixture();f.account.openOrders=1;assert.equal(assessRisk(f).allowed,false);});


test('manual estimator respects per-trade risk and remaining loss allowance, not verified account status',()=>{
const input={symbol:'MGC',accountBalance:10000,riskPct:1,contracts:2,stopDistance:5,maxContracts:3,dailyRemaining:500,reserveUsd:50,roundTripFee:3};
const result=estimateManualRisk(input);assert.equal(result.recommendedContracts,1);assert.equal(result.withinBudget,false);assert.equal(result.perContractCost,53);assert.equal('allowed' in result,false);assert.equal(estimateManualRisk({...input,contracts:1}).withinBudget,true);assert.equal(estimateManualRisk({...input,dailyRemaining:50}).recommendedContracts,0);assert.equal(estimateManualRisk({...input,stopDistance:NaN}).withinBudget,false);
});
