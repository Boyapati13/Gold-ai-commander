import test from 'node:test';
import assert from 'node:assert/strict';
import {daytime,eligible,policy} from './daytime.mjs';
const date=(v,off='-06:00',day='2026-12-30')=>Date.parse(day+'T'+v+':00'+off);
const p={start:525,cutoff:870,flatten:895,max:100,daily:200};
test('no overnight, 25 minute exit-only period, Chicago summer and winter',()=>{
 for(const [off,d] of [['-06:00','2026-12-30'],['-05:00','2026-07-14']]){
 for(const [t,allow,flat] of [['00:00',false,true],['08:44',false,true],['08:45',true,false],['14:29',true,false],['14:30',false,false],['14:55',false,true],['17:00',false,true],['23:59',false,true]]){
 const x=daytime(date(t,off,d),p);assert.equal(x.allowEntry,allow,t);assert.equal(x.flatten,flat,t);
 }
 }
});
test('both weekend days blocked',()=>{for(const day of ['2026-12-26','2026-12-27'])assert.equal(daytime(date('10:00','-06:00',day)).allowEntry,false)});
test('shared dollar limits, buffer and two-loss pause',()=>{
 const bar=date('09:30');
 const ok=(route,stop,net=0,blocked=null)=>eligible([{bar,route,stop,target:2*stop}],{lastBar:0,daily:{net},blocked},bar,p);
 assert.ok(ok('NP',200));assert.ok(ok('GB',100));assert.ok(!ok('NP',201));assert.ok(!ok('GM',101));assert.ok(!ok('GM',100,-91));assert.ok(!ok('GB',40,0,'Two consecutive losses'));
});

test('all sessions and daily break with daylight saving',()=>{
 for(const [off,d] of [['-06:00','2026-12-30'],['-05:00','2026-07-14']]){
 for(const [time,entry,flat] of [['00:00',true,false],['08:00',true,false],['14:29',true,false],['15:33',true,false],['15:34',false,false],['15:58',false,false],['15:59',false,true],['16:00',false,true],['16:59',false,true],['17:00',true,false],['23:59',true,false]]){
 const x=daytime(date(time,off,d));assert.equal(x.allowEntry,entry,time);assert.equal(x.flatten,flat,time);
 }
 }
});
test('Friday close, Sunday reopen and shared trading date',()=>{
 for(const day of ['2026-12-25','2026-12-26'])assert.equal(daytime(date('17:00','-06:00',day)).flatten,true);
 assert.equal(daytime(date('16:59','-06:00','2026-12-27')).allowEntry,false);
 const sun=daytime(date('17:00','-06:00','2026-12-27'));assert.ok(sun.allowEntry&&!sun.flatten);assert.equal(sun.day,'2026-12-28');
 assert.equal(daytime(date('17:00')).day,'2026-12-31');
});
test('shared pause rejects an evening signal',()=>{
 const bar=date('18:15'),plan={bar,route:'GM',stop:40,target:80},book={lastBar:0,daily:{net:0}};
 assert.ok(eligible([plan],book,bar));assert.equal(eligible([plan],{...book,blocked:'Two consecutive losses'},bar),null);
});
