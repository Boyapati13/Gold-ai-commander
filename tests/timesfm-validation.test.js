import test from 'node:test';
import assert from 'node:assert/strict';
import {validForecast,forecastFresh,validBacktest,validForecastAudit} from '../utils/timesfmValidation.js';
const now=Date.parse('2026-12-28T15:20:00Z');const last='2026-12-28T15:15:00Z';
function fixture(){return {asset:'GC=F',marketSource:'COMEX_PUBLIC',executionEligible:false,horizonMode:'trading-bars',model:'google/timesfm-2.5-200m-pytorch',updatedAt:'2026-12-28T15:16:00Z',timeframes:{'15m':{intervalKey:'15m',contextBars:512,horizonBars:1,lastClose:4000,lastCandleTime:last,targetPrice:4002,targetQ10:3990,targetQ90:4010,expectedMoveUsd:2,expectedMovePct:.05,bandWidthPct:.5,bias:'NEUTRAL',history:[{time:last,close:4000}],forecast:[{step:1,time:null,mean:4001,q10:3990,q50:4002,q90:4010}]}}};}
test('valid nested forecast; old candle is never fresh despite new publication',()=>{const f=fixture();assert.equal(validForecast(f,'COMEX_PUBLIC',now),true);assert.equal(forecastFresh(f,f.timeframes['15m'],now),true);assert.equal(forecastFresh(f,f.timeframes['15m'],now+3*3600000),false);});
test('malformed forecasts, crossed ranges, and wrong sources rejected',()=>{let f=fixture();f.timeframes['15m'].forecast[0].q10=4050;assert.equal(validForecast(f,'COMEX_PUBLIC',now),false);f=fixture();f.marketSource='TAURIC_RESEARCH';assert.equal(validForecast(f,'COMEX_PUBLIC',now),false);assert.equal(validForecast(f,'TAURIC_RESEARCH',now),false);f.timeframes['15m'].contract='GCG7';assert.equal(validForecast(f,'TAURIC_RESEARCH',now),true);f.executionEligible=true;assert.equal(validForecast(f,'TAURIC_RESEARCH',now),false);});
test('no accidental acceptance of partial backtest result',()=>assert.equal(validBacktest({asset:'GC=F',marketSource:'COMEX_PUBLIC',model:'google/timesfm-2.5-200m-pytorch',updatedAt:last,timeframes:{'15m':{}}},now),false));

test('fresh publication cannot revive a completed or stale forecast horizon',()=>{
  const f=fixture();f.updatedAt='2026-12-28T15:40:00Z';
  assert.equal(forecastFresh(f,f.timeframes['15m'],Date.parse('2026-12-28T15:40:01Z')),false);
});

function auditFixture() {
  const empty={records:1,pending:1,excluded:0,resolved:0,scored:0,overlapping:0,directionalSamples:0,maeUsd:null,naiveMaeUsd:null,maeSkillVsLastClosePct:null,coveragePct:null,meanIntervalScore:null,directionalHitRatePct:null};
  return {schemaVersion:'forward-audit-v1',asset:'GC=F',marketSource:'COMEX_PUBLIC',executionEligible:false,model:'google/timesfm-2.5-200m-pytorch',policyVersion:'volatility-band-v1',updatedAt:last,retentionPerTimeframe:300,timeframes:{'15m':{...empty},'1h':{...empty},'4h':{...empty}}};
}
test('prospective audit preserves unmeasured values, rejects wrong sources and impossible counts',()=>{
  let a=auditFixture(); assert.equal(validForecastAudit(a,now),true);
  a.timeframes['15m'].coveragePct=0;assert.equal(validForecastAudit(a,now),false);
  a=auditFixture();a.timeframes['15m'].scored=1;assert.equal(validForecastAudit(a,now),false);
  a=auditFixture();a.marketSource='TAURIC_RESEARCH';assert.equal(validForecastAudit(a,now),false);
  a=auditFixture();a.executionEligible=true;assert.equal(validForecastAudit(a,now),false);
  a=auditFixture();a.timeframes['15m']={records:3,pending:1,excluded:0,resolved:2,scored:1,overlapping:1,directionalSamples:1,maeUsd:2,naiveMaeUsd:1,maeSkillVsLastClosePct:-100,coveragePct:100,meanIntervalScore:10,directionalHitRatePct:100};assert.equal(validForecastAudit(a,now),true);
});
