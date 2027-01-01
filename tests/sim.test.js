import test from 'node:test';
import assert from 'node:assert/strict';
import {ledger} from '../desktop/ledger.js';
import {scan,riskCheck} from '../desktop/sim.js';
const now=Date.UTC(2026,11,29,14,30,3);
function fixture(dir=1){
 const q=price=>({price,receivedAt:now-100});
 const feed={ticker:'MGC 02-27',mode:'desktop',generatedAt:now,stale:false,lastBarEnd:now-3000,quote:{last:q(3600),bid:q(3599.9),ask:q(3600.1)}};
 const calendar={updatedAt:new Date(now-3000).toISOString(),events:[],sources:['BLS','BEA','Federal Reserve'].map(source=>({source,ok:true}))};
 const history=[5,15,60,240,1440].map(m=>Array.from({length:220},(_,j)=>{
   const p=3600+dir*((j-219)*0.45+2*Math.sin((j-219)*1.25));
   return [now-3000-(219-j)*60000*m,p,p+1.6,p-1.6,p,500];
 }));
 return [feed,history,{isSpotOpen:true,isMacroStale:false},calendar,now];
}
test('real confluence and seven gates support both directions',()=>{
 for(const d of [1,-1]){
   const p=scan(...fixture(d)); assert.equal(p.gates.length,7);
   assert.equal(p.side,d===1?'BUY':'SELL');assert.ok(p.ready,JSON.stringify(p));
   assert.ok(p.target>=2*p.stop);
 }
});
test('news, incomplete history, stale quote, different instrument and macro are blocked',()=>{
 for(const edit of [f=>f[0].quote.bid.receivedAt-=6000,f=>f[0].ticker='GC=F',f=>f[1][4]=[],
   f=>f[2].isMacroStale=true,f=>f[3].events.push({time:new Date(now).toISOString()}),f=>f[3].sources.pop()]){
   const f=fixture();edit(f);assert.throws(()=>scan(...f));
 }
});
test('spread and higher timeframe freshness are hard gates',()=>{
 let f=fixture();f[0].quote.bid.price-=1;assert.equal(scan(...f).ready,false);
 f=fixture();f[1][4].forEach(r=>r[0]-=86400000*2);assert.equal(scan(...f).ready,false);
});
function trade(n,px,side='BUY'){
 const t=now-10000+n;
 return ['REQUEST','ENTRY','EXIT'].map((k,i)=>[k,t,n,side,[0,3600,px][i],i?1:0,n+'-'+i].join('|')).join('\n')+'\n';
}
test('net, drawdown, fees, sessions, direction and uncapped attempts',()=>{
 const b=ledger(trade(1,3605)+trade(2,3602,'SELL')+trade(3,3599,'SELL'),now);
 assert.equal(b.total.net,34);assert.equal(b.total.drawdown,22);
 assert.equal(b.total.profitFactor,56/22);assert.equal(b.sessions['13–21'].trades,3);
 assert.equal(b.attempts,3);assert.equal(b.blocked,null);
});
test('restart, duplicate, loss budget, consecutive losses and rollover',()=>{
 const a=trade(1,3586);
 assert.ok(ledger(a.split('\n')[0],now).blocked);
 assert.throws(()=>ledger(a+a,now));
 assert.equal(ledger(a+trade(2,3599),now).blocked,'Two consecutive losses');
 assert.equal(ledger(a+trade(2,3584),now).blocked,'Daily loss limit');
 assert.equal(ledger(a+trade(2,3584),now+86400000).blocked,null);
 assert.ok(riskCheck(ledger(a,now),{bar:2,stop:150}));
 assert.ok(riskCheck(ledger(a,now),{bar:1,stop:50}));
});
