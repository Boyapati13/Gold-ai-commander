import test from 'node:test';
import assert from 'node:assert/strict';
import {eventReaction} from '../research/event-reactions.js';

const event={time:120000,source:'fixture',contract:'GC-test'};
const quote=(time,price,extra={})=>({time,availableAt:time,price,source:'fixture',contract:event.contract,...extra});

test('computes observed return without using future data',()=>{
  const r=eventReaction({event,quotes:[quote(119000,100),quote(180000,101),quote(181000,200)],horizons:[1]});
  assert.ok(Math.abs(r.reactions[0].returnPct-1)<1e-9);
});
test('rejects stale, late and wrong-contract observations',()=>{
  const r=eventReaction({event,quotes:[quote(119000,100),quote(180000,101,{availableAt:181000}),quote(180000,200,{contract:'other'})],horizons:[1,60]});
  assert.deepEqual(r.reactions.map(x=>x.returnPct),[null,null]);
});
test('missing baseline yields null',()=>{
  assert.equal(eventReaction({event,quotes:[quote(180000,101)],horizons:[1]}).reactions[0].returnPct,null);
});
