import test from 'node:test';
import assert from 'node:assert/strict';
import {select,extra,yieldProxy} from '../desktop/portfolio.js';
import {ledger} from '../desktop/ledger.js';
const t=Date.UTC(2026,11,29,17);
const book=ledger('',t);
const plans=['GB','GM','NP'].map(route=>({route,stop:80,target:165,bar:t}));
test('one slot, priority and shared caps',()=>{
 assert.equal(select(plans,book,'Flat').route,'GB');
 assert.equal(select(plans.slice(1),book,'Flat').route,'GM');
 assert.equal(select(plans,book,'Short'),null);
 for(const attempts of [3,4,50])assert.equal(select(plans,{...book,attempts},'Flat').route,'GB');
 for(const x of [{lastBar:t},{active:{}},{daily:{net:-255}}])assert.equal(select(plans,{...book,...x},'Flat'),null);
});
test('mixed ledger uses two dollars per Nasdaq point and ten per gold point',()=>{
 let raw='';
 for(const [j,route] of ['NP','GM'].entries())for(const [i,k] of ['REQUEST','ENTRY','EXIT'].entries())raw+=[k,t-100+j*10+i,t-500+j,'BUY',[0,100,95][i],i?1:0,'id'+j+i,route].join('|')+'\n';
 const b=ledger(raw,t);assert.equal(b.daily.net,-64);assert.equal(b.blocked,'Two consecutive losses');
});
test('macro fallback rejects stale and invalid feeds',()=>{
 const m={symbol:'10Y=F',exchangeName:'CBT',instrumentType:'FUTURE',shortName:'10-Year Yield Futures',regularMarketVolume:10,regularMarketPrice:5,regularMarketTime:t/1000,regularMarketChangePercent:1};
 assert.ok(yieldProxy(m,t));assert.equal(yieldProxy(m,t+14400001),null);assert.equal(yieldProxy({...m,symbol:'ZN=F'},t),null);
});
test('completed gold momentum and Nasdaq pullback, missing and stale bars',()=>{
 const a=Array.from({length:48},(_,j)=>[t-(47-j)*300000,100+j,101+j,99+j,100.5+j,100]);
 a.at(-1)[2]=152;a.at(-1)[4]=151;
 assert.equal(extra(a,false,t).route,'GM');
 a.at(-2)[3]=139;assert.equal(extra(a,true,t).route,'NP');
 assert.equal(extra(a,true,t+31000),null);assert.equal(extra(a.slice(1),true,t),null)
});
import {freshGold,macroStatus} from '../desktop/portfolio.js';
test('exact GC snapshot and real session boundaries',()=>{
 const m={symbol:'GC=F',exchangeName:'CMX',instrumentType:'FUTURE',regularMarketTime:t/1000,regularMarketPrice:3540,regularMarketVolume:1,chartPreviousClose:3530};
 assert.ok(freshGold(m,t));
 for(const bad of [{symbol:'MGC'},{exchangeName:'NYM'},{regularMarketTime:t/1000+60},{regularMarketVolume:0},{regularMarketPrice:0}])assert.equal(freshGold({...m,...bad},t),null);
 assert.equal(freshGold(m,t+1800001),null);
 assert.equal(macroStatus({isSpotOpen:false}),'GC=F quote missing or stale');
 assert.equal(macroStatus({isSpotOpen:true,isMacroStale:true}),'Stale or unavailable');
 assert.equal(macroStatus({sessionBreak:true}),'Closed');
});
