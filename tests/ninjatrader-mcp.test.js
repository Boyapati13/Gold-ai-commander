import test from 'node:test';
import assert from 'node:assert/strict';
import {marketDataConnector} from '../research/ninjatrader-mcp.js';
test('discovery and calls exclude execution tools',async()=>{
 const calls=[];
 const c=marketDataConnector({listTools:async()=>({tools:[{name:'market_history'},{name:'place_order'}]}),callTool:async x=>{calls.push(x);return {content:[]}}});
 assert.deepEqual((await c.discover()).map(x=>x.name),['market_history']);
 await assert.rejects(c.read('place_order'),/Only market-data/);
 await c.read('market_history',{});
 assert.equal(calls.length,1);
});
test('provider errors are not returned as market data',async()=>{
 const c=marketDataConnector({listTools:async()=>({tools:[]}),callTool:async()=>({isError:true})});
 await assert.rejects(c.read('market_snapshot'),/failed/);
});
