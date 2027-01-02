import test from 'node:test';
import assert from 'node:assert/strict';
import {marketDataConnector} from '../research/ninjatrader-mcp.js';
import {
  consumeMobileHandoff,
  consumeNinjaTraderOAuthState,
  createNinjaTraderOAuthState,
  deleteNinjaTraderSession,
  getNinjaTraderSession,
  issueMobileHandoff,
  queryLiveBooks,
  saveNinjaTraderSession,
} from '../research/ninjatrader-oauth.js';
import { computeTechnicalConfluence } from '../signalEngine.js';

test('mobile sign-in handoff can be redeemed once', () => {
  const code = issueMobileHandoff('ab'.repeat(32));
  assert.equal(consumeMobileHandoff(code), 'ab'.repeat(32));
  assert.equal(consumeMobileHandoff(code), null);
});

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

test('NinjaTrader OAuth enforces single-use browser-bound CSRF state', () => {
  const { state, nonce, codeChallenge } = createNinjaTraderOAuthState('demo');
  assert.ok(codeChallenge.length > 20);
  assert.equal(consumeNinjaTraderOAuthState(state, 'wrong-nonce'), null);
  assert.equal(consumeNinjaTraderOAuthState(state, nonce), null); // single-use consumed above

  const fresh = createNinjaTraderOAuthState('live');
  const consumed = consumeNinjaTraderOAuthState(fresh.state, fresh.nonce);
  assert.ok(consumed);
  assert.equal(consumed.environment, 'live');
  assert.equal(consumeNinjaTraderOAuthState(fresh.state, fresh.nonce), null);

  saveNinjaTraderSession('sid-1', { accessToken: 'tok-123', environment: 'demo' });
  assert.equal(getNinjaTraderSession('sid-1')?.accessToken, 'tok-123');
  deleteNinjaTraderSession('sid-1');
  assert.equal(getNinjaTraderSession('sid-1'), null);
});

test('computeTechnicalConfluence generates futures levels and factors without lookahead', () => {
  const start = Date.UTC(2026, 10, 1, 0, 0, 0);
  const candles = Array.from({ length: 80 }, (_, i) => {
    const base = 3600 + i * 0.6;
    return {
      time: start + i * 15 * 60_000,
      closeTime: start + (i + 1) * 15 * 60_000 - 1,
      open: base - 0.5,
      high: base + 1.5,
      low: base - 1.5,
      close: base + 0.5,
      volume: 1200 + i * 10,
    };
  });
  const res = computeTechnicalConfluence(candles, '15m');
  assert.equal(res.score, 0);
  assert.equal(res.verdict, 'NEUTRAL');
  assert.equal(res.matchedStrategy, 'Flat — wait for a daily close through the 20-day high or low');
  assert.ok(res.levels.stopLoss < res.levels.entry);
  assert.ok(res.levels.tp2 > res.levels.entry);
  assert.ok(res.factors.length >= 6);
});



import {
  beginNinjaTraderOAuth,finishNinjaTraderOAuth,refreshNinjaTraderSessionIfNeeded,
  normalizeMcpBars,normalizeMcpSnapshot,queryGoldMarketData,selectGoldContract
} from '../research/ninjatrader-oauth.js';

const resource='https://mcp-demo.tradovateapi.com/mcp';
const issuer='https://demo.tradovateapi.com';
const oauthMeta={issuer,authorization_endpoint:'https://web.ninjatrader.com/oauth?env=demo',token_endpoint:issuer+'/auth/oauthtoken',registration_endpoint:issuer+'/auth/register',response_types_supported:['code'],grant_types_supported:['authorization_code','refresh_token'],token_endpoint_auth_methods_supported:['none'],code_challenge_methods_supported:['S256']};
function mockOAuth(calls,patch={}) {
  return async(input,init)=>{
    const u=new URL(input);
    calls.push({url:u.href,method:init.method,body:init.body?JSON.parse(init.body):null});
    if(u.pathname.includes('oauth-protected-resource'))return Response.json({resource,authorization_servers:[issuer],scopes_supported:['mcp:connect'],...patch});
    if(u.pathname.includes('oauth-authorization-server'))return Response.json(oauthMeta);
    if(u.pathname==='/auth/register')return Response.json({client_id:'test-client',...JSON.parse(init.body)});
    if(u.pathname==='/auth/oauthtoken'){
      const data=JSON.parse(init.body);
      assert.equal(data.resource,resource);
      assert.equal(data.client_id,'test-client');
      if(data.grant_type==='authorization_code'){
        assert.equal(data.code,'mock-code');
        assert.ok(data.code_verifier.length>=43);
        return Response.json({access_token:'access-a',refresh_token:'refresh-a',token_type:'Bearer',expires_in:4800});
      }
      assert.equal(data.grant_type,'refresh_token');assert.equal(data.refresh_token,'refresh-a');
      return Response.json({access_token:'access-b',refresh_token:'refresh-b',token_type:'Bearer',expires_in:4800});
    }
    throw new Error('Unexpected mocked endpoint');
  };
}

test('official SDK discovers Demo, registers public client, uses S256 and resource on exchange and refresh',async()=>{
  const calls=[],fetcher=mockOAuth(calls);
  const a=await beginNinjaTraderOAuth('demo',fetcher),url=new URL(a.url);
  assert.equal(url.origin,'https://web.ninjatrader.com');
  assert.equal(url.searchParams.get('env'),'demo');
  assert.equal(url.searchParams.get('scope'),'mcp:connect');
  assert.equal(url.searchParams.get('resource'),resource);
  assert.equal(url.searchParams.get('state'),a.state);
  assert.equal(url.searchParams.get('code_challenge_method'),'S256');
  const pending=consumeNinjaTraderOAuthState(a.state,a.nonce);
  assert.ok(pending);
  const payload=await finishNinjaTraderOAuth(pending,'mock-code',fetcher);
  assert.equal(payload.accessToken,'access-a');
  saveNinjaTraderSession('demo-refresh',{...payload,tokenExpiresAt:Date.now()-1});
  const [first,second]=await Promise.all([refreshNinjaTraderSessionIfNeeded('demo-refresh',fetcher),refreshNinjaTraderSessionIfNeeded('demo-refresh',fetcher)]);
  assert.equal(first.accessToken,'access-b');assert.equal(second.refreshToken,'refresh-b');
  assert.equal(calls.filter(c=>c.body?.grant_type==='refresh_token').length,1);
  assert.equal(calls.filter(c=>c.url.includes('/auth/register')).length,1);
  deleteNinjaTraderSession('demo-refresh');
});

test('rejects mismatched protected resource and never sends registration or token to it',async()=>{
  const calls=[];
  await assert.rejects(beginNinjaTraderOAuth('demo',mockOAuth(calls,{resource:'https://mcp-live.tradovateapi.com/mcp'})),/metadata|resource/i);
  assert.ok(!calls.some(c=>c.url.includes('/auth/register')||c.url.includes('/auth/oauthtoken')));
});

test('contract selection never accepts MGC as GC or ambiguous root and skips expired symbols',()=>{
  const now=Date.UTC(2026,11,28),rows=[{symbol:'MGCZ6'},{symbol:'GC'},{symbol:'GCZ5'},{symbol:'GCZ6'},{symbol:'GCJ7'},{symbol:'GCG7'}];
  assert.equal(selectGoldContract({contracts:rows},'GC',now),'GCG7');
  assert.equal(selectGoldContract({contracts:rows},'GC',now,'GCJ7'),'GCJ7');
  assert.throws(()=>selectGoldContract({contracts:rows},'GC',now,'GCM7'),/not found/);
});

test('broker data normalization rejects incomplete, wrong-contract, malformed and future data',()=>{
  const now=Date.UTC(2026,11,28,12,30),symbol='GCG7';
  const base={open:3500,high:3505,low:3498,close:3501,volume:50};
  const rows=[{...base,time:new Date(now-1800000).toISOString()},
    {...base,time:new Date(now-900000).toISOString(),isComplete:false},
    {...base,time:new Date(now-300000).toISOString()},
    {...base,time:new Date(now-2700000).toISOString(),open:null},
    {...base,time:new Date(now-3600000).toISOString(),symbol:'MGCZ6'}];
  assert.equal(normalizeMcpBars({symbol,bars:rows},'15m',now,symbol).length,1);
  assert.throws(()=>normalizeMcpBars({symbol:'GCJ7',bars:rows},'15m',now,symbol),/mismatch/);
  const snap=normalizeMcpSnapshot({quotes:[{symbol,quote:{last:3501,bid:3500,ask:3502}}]},symbol);
  assert.equal(snap.observedAt,null);assert.equal(snap.bid,3500);
  assert.equal(normalizeMcpSnapshot({symbol:'MGCZ6',last:3500},symbol),null);
});

test('broker uses documented read-only tool argument names and analyzes same completed candles shown in chart',async()=>{
  const now=Date.now(),calls=[],symbol='GCG7';
  const quoteTime=new Date(now-1000).toISOString();
  const barBase=Math.floor((now-1000)/900000)*900000;
  const bars=Array.from({length:220},(_,i)=>({time:new Date(barBase-(220-i)*900000).toISOString(),open:3500+i*.1,high:3502+i*.1,low:3498+i*.1,close:3501+i*.1,volume:500}));
  const dailyBars=Array.from({length:220},(_,i)=>({time:new Date(now-(221-i)*86400000).toISOString(),open:3500,high:3600,low:3490,close:3501+i*.1,volume:500}));
  const connector={discover:async()=>['search_contracts','market_snapshot','market_history','dom_snapshot'].map(name=>({name})),read:async(name,args)=>{
    calls.push({name,args});
    const result=name==='search_contracts'?{contracts:[{symbol:args.text==='GC'?'GCG7':'MGCG7',expirationTime:new Date(now+60*86400000).toISOString()}]}:name==='market_snapshot'?{quotes:[{symbol,quote:{last:3525,bid:3524.9,ask:3525.1,timestamp:quoteTime,delayed:false}}]}:name==='market_history'?{symbol,bars:args.barType==='Daily'?dailyBars:bars}:{bids:[],asks:[]};
    return {result:{structuredContent:result}};
  }};
  const feed=await queryGoldMarketData(connector,'demo','15m',now);
  assert.deepEqual(calls.find(x=>x.name==='market_snapshot').args,{symbols:['GCG7','MGCG7']});
  const historyCalls=calls.filter(x=>x.name==='market_history');
  assert.deepEqual(historyCalls[0].args,{symbol,barType:'Minute',barSize:15,count:240});
  assert.deepEqual(historyCalls[1].args,{symbol,barType:'Daily',barSize:1,count:240});
  assert.equal(feed.historyBars,220);assert.equal(feed.candles.length,220);
  assert.ok(feed.analysis);assert.ok(feed.dailyDecision);assert.equal(feed.executionEnabled,false);assert.equal(feed.dom,null);
});

test('live books read gold and nasdaq from the same signed-in session', async () => {
  const now = Date.UTC(2027, 0, 2, 12);
  const expiry = new Date(now + 60 * 86400000).toISOString();
  const quoteTime = new Date(now - 1000).toISOString();
  const symbols = { GC: 'GCG7', MGC: 'MGCG7', NQ: 'NQH7', MNQ: 'MNQH7' };
  const calls = [];
  const connector = {
    discover: async () => ['search_contracts', 'market_snapshot', 'market_history'].map((name) => ({ name })),
    read: async (name, args) => {
      calls.push({ name, args });
      const result = name === 'search_contracts'
        ? { contracts: [{ symbol: symbols[args.text], expirationTime: expiry, exchange: args.text === 'GC' || args.text === 'MGC' ? 'COMEX' : 'CME' }] }
        : { quotes: Object.values(symbols).map((symbol) => ({ symbol, quote: { last: symbol.startsWith('N') ? 21000 : 4400, bid: 1, ask: 2, timestamp: quoteTime, delayed: false } })) };
      return { result: { structuredContent: result } };
    },
  };
  const feed = await queryLiveBooks(connector, 'live', now);
  assert.equal(feed.executionEnabled, false);
  assert.equal(feed.books.gold.symbol, 'GCG7');
  assert.equal(feed.books.nasdaq.symbol, 'NQH7');
  assert.equal(feed.books.nasdaq.delayed, false);
  assert.deepEqual(calls.find((call) => call.name === 'market_snapshot').args.symbols.sort(), ['GCG7', 'MGCG7', 'MNQH7', 'NQH7']);
});
