import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validate,permits,instruments} from './controller.mjs';
import {select} from '../portfolio.js';
import {signal} from './signals.mjs';
const now=Date.parse('2026-12-30T16:00Z'),id='a'.repeat(32);
const rows=Array.from({length:121},(_,i)=>[now-300000*(120-i),100,101,99,100,5]);
const plan={bar:now,side:'BUY',route:'NP',stop:300,target:600};
const ai={id,source:"TimesFM 3.0 + live TradingAgents ChatGPT",reviewed:now-120000,generated:now-60000,bar:now-300000,contract:instruments.mnq,forecast:101,vote:'UP',context:rows.slice(0,-1).map(r=>r[4])};
const ok=a=>permits(plan,{...ai,...a},instruments.mnq,id,rows);
test('AI bound to prior closed context and exact March contract',()=>{
 assert.ok(ok({}));for(const a of [{source:'cached'},{generated:now},{reviewed:now-400000},{id:'old'},{bar:now},{contract:'MNQ 09-27'},{context:[]},{forecast:99,vote:'DOWN'}])assert.ok(!ok(a));
});
test('separate quotes, stale and wrong contract rejected',()=>{
 const check=(k,t,c)=>validate(k,id+'|'+now+'|Flat',[id,c,100,t,100.25,t,100,t,now].join('|'),{id,rows:[rows]},now);
 assert.throws(()=>check('mgc',now-6000,instruments.mgc));
 assert.throws(()=>check('mnq',now,instruments.mgc));
 assert.equal(check('mnq',now,instruments.mnq).pos,'Flat');
});
test('one slot and shared budget',()=>{
 const pick=(b={},p='Flat')=>select([plan,{...plan,route:'GM',stop:80,target:160}],{daily:{net:0},lastBar:0,...b},p);
 assert.equal(pick().route,'NP');assert.equal(pick({daily:{net:-175}}).route,'GM');
 for(const b of [{active:{}},{blocked:'losses'},{daily:{net:-260}}])assert.ok(!pick(b));
 assert.ok(!pick({},'Long'));
});
test('gap and stale history cannot trigger',()=>{
 assert.ok(!signal(rows.slice(0,-1),'N',now));assert.ok(!signal(rows.filter((_,i)=>i!==115),'G',now));
});
test('repair uses only exact completed provider candles',async()=>{
 const {repair}=await import('./controller.mjs'),h={rows:[rows.filter((_,i)=>i!==110)]};
 assert.equal(repair('mnq',h,{contract:instruments.mgc,rows},now),0);
 assert.equal(repair('mnq',h,{contract:instruments.mnq,rows},now),1);
 assert.deepEqual(h.rows[0],rows);
});

test('trade aggregates need two matching anchors, continuous bars and a matching final close',async()=>{
 const {recoverStartup}=await import('./controller.mjs');
 const original=rows.filter((_,i)=>i!==110);
 const source={contract:instruments.mnq,rows:rows.slice(100,115)};
 const h={rows:[original]};
 assert.equal(recoverStartup('mnq',h,{...source,contract:'MNQ 06-27'},now),0);
 assert.equal(recoverStartup('mnq',h,{...source,rows:source.rows.filter((_,i)=>i!==11)},now),0);
 assert.equal(recoverStartup('mnq',h,source,now),1);
 assert.deepEqual(h.rows[0],rows);
});
import {consecutive,ready,goldMarket} from './continuity.mjs';
test('only skip the regular Chicago break on weekdays',()=>{
 for(const t of ['2026-12-30T22:00Z','2026-07-14T21:00Z']){
 const close=Date.parse(t),B=300000;
 assert.ok(consecutive(close,close+13*B));
 assert.ok(!consecutive(close-B,close+13*B));
 assert.ok(!consecutive(close,close+14*B));
 assert.ok(!consecutive(close-B,close+12*B));
 const r=Array.from({length:20},(_,i)=>[close-(19-i)*B]);
 assert.ok(ready([...r,[close+13*B]],close+13*B));
 assert.ok(!ready([...r,[close+14*B]],close+14*B));
 }
});
test('GC fallback checks source, freshness, volume and valid ticks',()=>{
 const m={comex:{updatedAt:new Date(now-2000000).toISOString()}};
 const q='GC 02-27|'+now+'|3534.2|2';
 assert.equal(goldMarket(m,q,now).comex.price,3534.2);
 for(const x of [q.replace('GC','MGC'),q.replace('3534.2','3534.25'),q.slice(0,-1)+'0',''])assert.equal(goldMarket(m,x,now),m);
 assert.equal(goldMarket(m,q,now+90001),m);
 assert.equal(goldMarket(m,q,now-1),m);
});
import {fromYieldBars} from './yield.mjs';
test('yield fallback requires a matching traded interval, fresh source and previous close',()=>{
 const t=now/1000-1800;
 const a={meta:{symbol:'10Y=F',exchangeName:'CBT',instrumentType:'FUTURE',shortName:'10-Year Yield Futures',dataGranularity:'15m',previousClose:5,regularMarketTime:t,regularMarketPrice:5.1},timestamp:[t],indicators:{quote:[{volume:[2],close:[5.1]}]}};
 assert.ok(Math.abs(fromYieldBars(a,now).changePct-2)<1e-8);
 for(const meta of [{symbol:'ZN=F'},{previousClose:0},{regularMarketPrice:5.2},{regularMarketTime:t+901}])assert.equal(fromYieldBars({...a,meta:{...a.meta,...meta}},now),null);
 assert.equal(fromYieldBars(a,now+14400000),null);
 assert.equal(fromYieldBars(a,now-1799000),null);
 a.indicators.quote[0].volume[0]=0;assert.equal(fromYieldBars(a,now),null);
});
import {retrySharing} from './sharing.mjs';
test('temporary publisher collisions retry without ignoring a persistent failure',async()=>{
 let n=0;
 const err=Object.assign(new Error('locked'),{code:'EPERM'});
 assert.equal(await retrySharing(()=>{if(++n<3)throw err;return 5}),5);
 n=0;await assert.rejects(retrySharing(()=>{n++;throw err}),/locked/);assert.equal(n,4);
});
