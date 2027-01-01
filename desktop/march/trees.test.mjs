import {test} from 'node:test';
import assert from 'node:assert/strict';
import {safeguards,permitted,score} from './trees.mjs';
import {eligible,policy} from './daytime.mjs';
const now=Date.parse('2026-12-31T14:00:00Z');
const book=(age,net=-64)=>({recent:[{closed:now-age,net}],daily:{net},lastBar:0});
test('post-loss cooldown, expiry, cap and reset',()=>{
 assert.deepEqual(safeguards(book(1799999),now),{riskCap:100,cooldownUntil:now+1});
 assert.deepEqual(safeguards(book(1800000),now),{riskCap:100,cooldownUntil:null});
 assert.equal(safeguards(book(100,50),now).riskCap,150);
 assert.equal(safeguards(book(86400000),now).riskCap,150);
 assert.equal(safeguards({recent:[]},now).riskCap,150);
});
test('cap both routes in dollars without moving protective orders',()=>{
 const b=book(1800000),p={...policy,max:safeguards(b,now).riskCap};
 for(const [route,ticks] of [['NP',200],['GB',100]]){
 const check=stop=>eligible([{route,bar:now,stop,target:2*stop}],b,now,p);
 assert.ok(check(ticks));assert.equal(check(ticks+1),null);
 }
});
test('only Commander and current passing MNQ scores can enter',()=>{
 const g=safeguards(book(1800000),now),model={pass:true,bar:now};
 assert.equal(permitted('mgc','GM',g,null,now),false);
 assert.ok(permitted('mgc','GB',g,null,now));
 assert.ok(permitted('mnq','NP',g,model,now));
 for(const m of [null,{pass:false,bar:now},{pass:true,bar:now-300000}])assert.ok(!permitted('mnq','NP',g,m,now));
 for(const [k,r] of [['mgc','GB'],['mnq','NP']])assert.ok(!permitted(k,r,safeguards(book(1),now),model,now));
 assert.throws(()=>score([],{route:'NP',bar:now,stop:80,target:160,side:'BUY'}));
});
import {ledger} from '../ledger.js';
test('combined real ledger and safeguards use newest exit for both routes',()=>{
 const tape=[1,-1].map((dir,j)=>{
 const t=now-120000+j*60000;
 return ['REQUEST','ENTRY','EXIT'].map((type,i)=>[type,t+i,t,'BUY',[0,200,200+dir][i],0,'ref'+j+i,j?'NP':'GB'].join('|')).join('\n');
 }).join('\n');
 const b=ledger(tape,now);
 assert.equal(b.blocked,null);assert.equal(b.recent[0].net,-2);
 assert.deepEqual(safeguards(b,now),{riskCap:100,cooldownUntil:now-60000+2+1800000});
});
