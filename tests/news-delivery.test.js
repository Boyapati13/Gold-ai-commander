import test from 'node:test';
import assert from 'node:assert/strict';
import { fetchGoldNewsAlerts, fetchGoldNewsAlertsClient } from '../newsEngine.js';
test('gateway fallback does not reuse an empty direct failure cache; valid empty RSS is distinguishable',async()=>{
 const original=globalThis.fetch;
 try {
  globalThis.fetch=async()=>({ok:false,status:503});
  const direct=await fetchGoldNewsAlerts(true);
  assert.equal(direct.sourcesUsed.length,0);
  let called=0;
  globalThis.fetch=async url=>{
   assert.match(String(url),/rss2json/);called++;
   return {ok:true,json:async()=>({status:'ok',items:[{title:'Gold surges as yields drop',link:'https://example.com/gold',author:'Fixture',pubDate:new Date(Date.now()-120000).toISOString()}]})};
  };
  const gateway=await fetchGoldNewsAlertsClient(false);
  assert.ok(called);assert.ok(gateway.sourcesUsed.length);assert.ok(gateway.alerts.length);
  globalThis.fetch=async()=>({ok:true,text:async()=>'<rss><channel></channel></rss>'});
  const empty=await fetchGoldNewsAlerts(true);
  assert.ok(empty.sourcesUsed.length);assert.equal(empty.alerts.length,0);
 }finally{globalThis.fetch=original;}
});
