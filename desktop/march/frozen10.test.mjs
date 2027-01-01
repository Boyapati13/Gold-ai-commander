import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {match,order} from './frozen10.mjs';
const open=Date.parse('2027-01-03T17:00:00-06:00');
test('M5 continuity and two complete same-session hours',()=>{
 const rows=Array.from({length:24},(_,i)=>[open+(i+1)*300000,100+i,101+i,99+i,100+i,20]);
 const t=rows.at(-1)[0];
 assert.equal(match(rows.slice(0,-1),t-300000,123),null);
 assert.equal(match(rows,t,123).aligned,true);
 assert.equal(match(rows,t,123).pass,false);
 rows[4][0]-=300000;
 assert.equal(match(rows,t,123),null);
});
test('fixed MNQ brackets use the existing Sim101 routing code',()=>{
 assert.equal(order({pass:false}),null);
 for(const side of ['BUY','SELL'])assert.deepEqual(order({pass:true,side,bar:open}),{route:'NP',side,bar:open,stop:200,target:400});
});
test('read-only monitor distinguishes holiday, warmup and regular session',()=>{
 const script=readFileSync(new URL('../monitor.html',import.meta.url),'utf8').split('<script>')[1].split('</script>')[0];
 const context={document:{querySelector:()=>({})},setInterval:()=>{}};
 vm.runInNewContext(script,context);
 assert.match(context.sessionLabel(open-1)[0],/closure/);
 assert.match(context.sessionLabel(open)[0],/warm-up/);
 assert.match(context.sessionLabel(open+7200000)[0],/Regular/);
});
