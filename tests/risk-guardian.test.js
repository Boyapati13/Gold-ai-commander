import {test} from 'node:test';
import assert from 'node:assert/strict';
import {assessRisk} from '../research/risk-guardian.js';

const fixture = () => ({now:100000,account:{accountId:'fixture',verified:true,asOf:99000,tradingAllowed:true,openOrders:0,openPositions:0,dailyRemaining:300,totalRemaining:500},rules:{accountId:'fixture',verified:true,symbol:'MGC',maxContracts:2,reserveUsd:50},trade:{symbol:'MGC',contracts:2,stopDistance:5,roundTripCostUsd:3}});
test('valid advisory assessment',()=>assert.deepEqual(assessRisk(fixture()),{allowed:true,estimatedLossUsd:106,availableUsd:250,advisoryOnly:true}));
test('stale account blocks',()=>{const f=fixture();f.account.asOf=0;assert.equal(assessRisk(f).reason,'stale-account');});
test('loss budget blocks',()=>{const f=fixture();f.trade.stopDistance=15;assert.equal(assessRisk(f).reason,'loss-budget');});
test('missing verified rules blocks',()=>{const f=fixture();f.rules.verified=false;assert.equal(assessRisk(f).allowed,false);});
test('existing exposure blocks',()=>{const f=fixture();f.account.openOrders=1;assert.equal(assessRisk(f).allowed,false);});
