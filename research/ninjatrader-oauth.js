import crypto from 'node:crypto';
import { auth } from '@modelcontextprotocol/sdk/client/auth.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { marketDataConnector } from './ninjatrader-mcp.js';
import { computeTechnicalConfluence } from '../signalEngine.js';

export const NT_STATE_COOKIE = 'nt_oauth_state_nonce';
export const NT_SESSION_COOKIE = 'nt_oauth_session';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;

const pendingStates = new Map();
const sessions = new Map();
const refreshes = new Map();

export function getAppUrl() {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin() {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader) {
  return Boolean(originHeader && originHeader === getExpectedOrigin());
}

export function getNinjaTraderEnv(rawEnv) {
  const v = String(rawEnv || process.env['NINJATRADER_ENV'] || 'demo').toLowerCase();
  return v === 'live' ? 'live' : 'demo';
}

export function getNinjaTraderConfig(rawEnv) {
  const environment = getNinjaTraderEnv(rawEnv);
  return environment === 'live'
    ? {
        environment,
        mcpEndpoint: 'https://mcp-live.tradovateapi.com/mcp',
        issuer: 'https://live.tradovateapi.com',
      }
    : {
        environment,
        mcpEndpoint: 'https://mcp-demo.tradovateapi.com/mcp',
        issuer: 'https://demo.tradovateapi.com',
      };
}

export function getRedirectUri() {
  const app = new URL(getAppUrl());
  if (app.protocol !== 'https:' && !(app.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(app.hostname))) {
    throw new Error('APP_URL must be HTTPS (or local loopback for development).');
  }
  if (app.username || app.password || app.search || app.hash || app.pathname !== '/') throw new Error('APP_URL must be the app origin.');
  const url = new URL('/auth/ninjatrader/callback',app);
  const custom=process.env.NINJATRADER_REDIRECT_URI?.trim();
  if (custom && custom !== url.href) throw new Error('OAuth callback must match APP_URL and /auth/ninjatrader/callback.');
  return url.href;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

const handoffs = new Map();
let desktopFeedSessionId = null;

export function rememberDesktopFeed(sessionId) {
  desktopFeedSessionId = getNinjaTraderSession(sessionId) ? sessionId : null;
}

export function currentDesktopFeedId() {
  return getNinjaTraderSession(desktopFeedSessionId) ? desktopFeedSessionId : null;
}

export function createNinjaTraderOAuthState(environment, client) {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  const codeVerifier = base64Url(crypto.randomBytes(48));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());

  pendingStates.set(state, {
    state, nonceHash: sha256Hex(nonce),
    codeVerifier,
    redirectUrl:getRedirectUri(),
    environment: getNinjaTraderEnv(environment),
    mobile: client === 'apk',
    expiresAt: now + STATE_TTL_MS,
  });

  return { state, nonce, codeVerifier, codeChallenge };
}

export function consumeNinjaTraderOAuthState(incomingState, cookieNonce) {
  if (!incomingState || !cookieNonce) return null;
  const entry = pendingStates.get(incomingState);
  if (!entry) return null;
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return null;

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  if (expectedBuf.length !== actualBuf.length || !crypto.timingSafeEqual(expectedBuf, actualBuf)) {
    return null;
  }
  return entry;
}

export function saveNinjaTraderSession(sessionId, payload) {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, {
    accessToken: payload.accessToken,
    oauth:payload.oauth,
    refreshToken: payload.refreshToken || null,
    tokenExpiresAt: payload.tokenExpiresAt || now + 55 * 60 * 1000,
    environment: getNinjaTraderEnv(payload.environment),
    createdAt: now,
    expiresAt: now + SESSION_TTL_MS,
  });
}

export function getNinjaTraderSession(sessionId) {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteNinjaTraderSession(sessionId) {
  if (sessionId) sessions.delete(sessionId);
}

// Use the official MCP SDK, with environment-bound discovery and public-client DCR.
// NinjaTrader documents JSON token bodies; SDK supplies form fields, converted here.
function oauthFetch(cfg, fetchImpl) {
  return async (input, init={}) => {
    const url=new URL(input instanceof Request ? input.url : input);
    if (![new URL(cfg.mcpEndpoint).origin,cfg.issuer].includes(url.origin) || url.protocol!=='https:' || url.username || url.password) {
      throw new Error('OAuth discovery attempted an untrusted endpoint');
    }
    const options={...init,redirect:'error',signal:AbortSignal.timeout(15000)};
    if (url.origin===cfg.issuer && url.pathname==='/auth/oauthtoken' && init.body instanceof URLSearchParams) {
      const headers=new Headers(init.headers);
      headers.set('Content-Type','application/json');
      const body=Object.fromEntries(init.body.entries());
      if(body.resource!==cfg.mcpEndpoint) throw new Error('Missing or mismatched OAuth resource');
      options.headers=headers;options.body=JSON.stringify(body);
    }
    return fetchImpl(url,options);
  };
}
function validateDiscovery(cfg, state) {
  const meta=state.authorizationServerMetadata;
  const resource=state.resourceMetadata;
  if (state.authorizationServerUrl!==cfg.issuer || meta?.issuer!==cfg.issuer ||
      resource?.resource!==cfg.mcpEndpoint || !resource.authorization_servers?.includes(cfg.issuer) ||
      !resource.scopes_supported?.includes('mcp:connect') || !meta.code_challenge_methods_supported?.includes('S256')) {
    throw new Error('Unexpected NinjaTrader MCP authorization metadata');
  }
  const authorize=new URL(meta.authorization_endpoint);
  if(authorize.origin!=='https://web.ninjatrader.com' || authorize.searchParams.get('env')!==cfg.environment ||
      new URL(meta.token_endpoint).origin!==cfg.issuer || new URL(meta.token_endpoint).pathname!=='/auth/oauthtoken' ||
      (meta.registration_endpoint && new URL(meta.registration_endpoint).origin!==cfg.issuer)) {
    throw new Error('Unexpected NinjaTrader authorization endpoint');
  }
}
function makeOAuthProvider(record,cfg) {
  return {
    redirectUrl:record.redirectUrl,
    clientMetadata:{client_name:'Parallel Desk',redirect_uris:[record.redirectUrl],grant_types:['authorization_code','refresh_token'],response_types:['code'],token_endpoint_auth_method:'none',scope:'mcp:connect'},
    state:()=>record.state,
    clientInformation:()=>record.clientInfo,
    saveClientInformation:value=>{record.clientInfo=value;},
    tokens:()=>record.tokens,
    saveTokens:value=>{record.tokens=value;record.tokenExpiresAt=Date.now()+(Number(value.expires_in)||4800)*1000;},
    saveCodeVerifier:value=>{record.codeVerifier=value;},
    codeVerifier:()=>record.codeVerifier,
    redirectToAuthorization:url=>{record.authUrl=url.href;},
    discoveryState:()=>record.discovery,
    saveDiscoveryState:value=>{validateDiscovery(cfg,value);record.discovery=value;},
    validateResourceURL:async (_,resource)=>{
      if(resource!==cfg.mcpEndpoint) throw new Error('MCP protected resource does not match the selected environment');
      return new URL(cfg.mcpEndpoint);
    },
  };
}

async function runOAuth(record,environment,authorizationCode,fetchImpl=fetch) {
  const cfg=getNinjaTraderConfig(environment);
  if(record.discovery) validateDiscovery(cfg, record.discovery);
  return auth(makeOAuthProvider(record,cfg), {
    serverUrl:cfg.mcpEndpoint,
    resourceMetadataUrl:new URL('/.well-known/oauth-protected-resource/mcp',cfg.mcpEndpoint),
    scope:'mcp:connect',authorizationCode,fetchFn:oauthFetch(cfg,fetchImpl),
  });
}

export async function beginNinjaTraderOAuth(environment, fetchImpl = fetch, options = {}) {
  const {state,nonce}=createNinjaTraderOAuthState(environment, options.client);
  const record=pendingStates.get(state);
  try {
    const result=await runOAuth(record,record.environment,undefined,fetchImpl);
    if(result!=='REDIRECT' || !record.authUrl || !record.clientInfo) throw new Error('OAuth authorization URL unavailable');
    return {state,nonce,url:record.authUrl,environment:record.environment,callbackUrl:record.redirectUrl};
  } catch(error) {
    pendingStates.delete(state);
    throw error;
  }
}

export async function finishNinjaTraderOAuth(record,code,fetchImpl=fetch) {
  if(!record?.clientInfo || !record.discovery || !code) throw new Error('Missing OAuth authorization state');
  const result=await runOAuth(record,record.environment,code,fetchImpl);
  if(result!=='AUTHORIZED' || !record.tokens?.access_token) throw new Error('NinjaTrader authorization failed');
  const {tokens,tokenExpiresAt,clientInfo,discovery,redirectUrl}=record;
  return {accessToken:tokens.access_token,refreshToken:tokens.refresh_token,tokenExpiresAt,environment:record.environment,
    oauth:{tokens,tokenExpiresAt,clientInfo,discovery,redirectUrl}};
}

export async function refreshNinjaTraderSessionIfNeeded(sessionId,fetchImpl=fetch) {
  const session=getNinjaTraderSession(sessionId);
  if(!session) return null;
  if(Date.now()<session.tokenExpiresAt-60000) return session;
  if(!session.oauth?.tokens?.refresh_token) return Date.now()<session.tokenExpiresAt?session:null;
  if(refreshes.has(sessionId)) return refreshes.get(sessionId);
  const refresh=(async()=>{
    // Copy prior state; retain old token only while actually valid if refresh fails.
    const record={...session.oauth};
    try {
      const result=await runOAuth(record,session.environment,undefined,fetchImpl);
      if(result==='AUTHORIZED' && record.tokens?.access_token && sessions.get(sessionId)===session) {
        saveNinjaTraderSession(sessionId,{environment:session.environment,accessToken:record.tokens.access_token,
          refreshToken:record.tokens.refresh_token,tokenExpiresAt:record.tokenExpiresAt,oauth:record});
        return getNinjaTraderSession(sessionId);
      }
    } catch { /* do not expose authorization errors or tokens */ }
    if(Date.now()<session.tokenExpiresAt && sessions.get(sessionId)===session) return session;
    if(sessions.get(sessionId)===session) deleteNinjaTraderSession(sessionId);
    return null;
  })();
  refreshes.set(sessionId,refresh);
  try{return await refresh;}finally{refreshes.delete(sessionId);}
}

export function issueMobileHandoff(sessionId) {
  const now = Date.now();
  for (const [key, entry] of handoffs) if (entry.expiresAt <= now) handoffs.delete(key);
  const code = crypto.randomBytes(32).toString('hex');
  handoffs.set(code, { sessionId, expiresAt: now + 2 * 60 * 1000 });
  return code;
}

export function consumeMobileHandoff(code) {
  if (typeof code !== 'string' || !/^[a-f0-9]{64}$/.test(code)) return null;
  const entry = handoffs.get(code);
  if (!entry) return null;
  handoffs.delete(code);
  if (entry.expiresAt <= Date.now()) return null;
  return entry.sessionId;
}

export function renderNinjaTraderCallbackHtml(success, errorMessage, handoffCode) {
  const payload = success
    ? { type: 'NINJATRADER_OAUTH_SUCCESS' }
    : { type: 'NINJATRADER_OAUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const returnCode = typeof handoffCode === 'string' && /^[a-f0-9]{64}$/.test(handoffCode) ? handoffCode : '';
  const statusText = success
    ? 'NinjaTrader is connected on this desk. The phone reads the quotes over HTTPS.'
    : 'NinjaTrader authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>NinjaTrader OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0b0e12;color:#e2e8f0;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        var code = ${JSON.stringify(returnCode)};
        if (code) {
          window.location.replace('com.aurumgold.desk://ninjatrader#code=' + code);
          return;
        }
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}

// MCP results may be structuredContent, JSON text, or a provider envelope.
export function parseMcpToolPayload(readResult) {
  const result=readResult?.result;
  if (result?.structuredContent!==undefined) return result.structuredContent;
  for (const item of result?.content||[]) {
    if(item?.type==='json' && item.json!==undefined) return item.json;
    if(item?.type==='text' && typeof item.text==='string') {
      try { return JSON.parse(item.text); } catch { /* no fabricated data */ }
    }
  }
  return null;
}
function unwrap(payload) {return payload?.data ?? payload?.result ?? payload;}
function listRows(payload,keys) {
  const value=unwrap(payload);
  if(Array.isArray(value))return value;
  for(const key of keys)if(Array.isArray(value?.[key]))return value[key];
  return [];
}
const positive=v=>typeof v==='number' && Number.isFinite(v) && v>0;
const number=v=>typeof v==='number'?v:typeof v==='string' && v.trim()?Number(v):NaN;
function timestamp(v) {
  if(typeof v==='number')return v<1e12?v*1000:v;
  if(typeof v==='string' && /(?:Z|[+-]\d{2}:?\d{2})$/i.test(v))return Date.parse(v);
  return NaN;
}
const exactContract=(symbol,root)=>typeof symbol==='string' && new RegExp('^'+root+'[FGHJKMNQUVXZ][0-9]{1,4}$','i').test(symbol);
const MONTHS='FGHJKMNQUVXZ';
export function selectGoldContract(payload,root,now=Date.now(),preferred) {
  const rows=listRows(payload,['contracts','results','items']);
  const date=new Date(now), currentYear=date.getUTCFullYear(), currentMonth=date.getUTCMonth();
  const candidates=[];
  for(const row of rows) {
    const symbol=row?.symbol??row?.name;
    if (!exactContract(symbol, root) || row?.isExpired===true || row?.active===false || row?.isActive===false) continue;
    const exchange=row?.exchange?.name??row?.exchange;
    if (typeof exchange==='string' && !['COMEX','CMX','CME','CME GROUP'].includes(exchange.toUpperCase()))continue;
    const month=MONTHS.indexOf(symbol[root.length].toUpperCase());
    const suffix=symbol.slice(root.length+1);
    let year=Number(suffix);
    if(suffix.length<4) {
      const cycle=10**suffix.length;
      year=Math.floor(currentYear/cycle)*cycle+year;
      if(year<currentYear)year+=cycle;
    }
    const expiry=timestamp(row?.expirationTime??row?.expirationDate??row?.expiry??row?.expiration);
    if(Number.isFinite(expiry) && expiry<=now)continue;
    // Without an explicit expiration, do not auto-select the current delivery month.
    if(!Number.isFinite(expiry) && (year<currentYear || (year===currentYear&&month<=currentMonth) || year>currentYear+2))continue;
    candidates.push({symbol:symbol.toUpperCase(),expiry:Number.isFinite(expiry)?expiry:Date.UTC(year,month,1),front:row?.isFrontMonth===true});
  }
  if(preferred) {
    const found=candidates.find(c=>c.symbol===preferred.toUpperCase());
    if(!found)throw new Error('Configured '+root+' contract not found or expiry unverified');
    return found.symbol;
  }
  return candidates.sort((a,b)=>Number(b.front)-Number(a.front)||a.expiry-b.expiry)[0]?.symbol??null;
}
export function normalizeMcpBars(historyPayload,interval,cutoff=Date.now(),symbol) {
  const obj=unwrap(historyPayload);
  const reported=obj?.symbol??obj?.contract?.symbol;
  if(reported && symbol && reported.toUpperCase()!==symbol.toUpperCase())throw new Error('History contract mismatch');
  const rawBars=listRows(historyPayload,['bars','candles','items']);
  const step={ '5m':300000,'15m':900000,'1h':3600000,'4h':14400000,'1d':86400000 }[interval];
  if(!step||!Number.isFinite(cutoff))return [];
  const out=new Map();
  for(const b of rawBars) {
    if(b?.symbol&&symbol&&b.symbol.toUpperCase()!==symbol.toUpperCase())continue;
    if(b?.isComplete===false || b?.complete===false)continue;
    const time=timestamp(b?.timestamp??b?.time??b?.t??b?.date);
    const open=number(b?.open??b?.o),high=number(b?.high??b?.h),low=number(b?.low??b?.l),close=number(b?.close??b?.c);
    const end=timestamp(b?.endTime??b?.closeTime);
    const closeTime=Math.max(time+step-1,Number.isFinite(end)?end-1:0);
    if(!Number.isSafeInteger(time)||time<=0||closeTime>=cutoff||![open,high,low,close].every(positive)||low>Math.min(open,close)||high<Math.max(open,close)||high<low)continue;
    const volume=number(b?.volume??b?.v);
    if(!out.has(time))out.set(time,{time,closeTime,open,high,low,close,volume:Number.isFinite(volume)&&volume>=0?volume:0});
  }
  return [...out.values()].sort((a,b)=>a.time-b.time);
}
export function normalizeMcpSnapshot(payload,symbol) {
  const obj=unwrap(payload);
  const rows=listRows(payload,['snapshots','quotes','symbols','items']);
  const candidates=[...rows,obj?.[symbol]?{...obj[symbol],symbol}:null,obj];
  const row=candidates.find(r=>typeof (r?.symbol??r?.contract?.symbol??r?.name)==='string' && (r.symbol??r.contract?.symbol??r.name).toUpperCase()===symbol);
  if(!row)return null;
  const quote=row.quote??row.marketData??row;
  const observed=timestamp(quote.timestamp??quote.time??quote.updatedAt??row.timestamp);
  const last=number(quote.last??quote.lastPrice??quote.price),bid=number(quote.bid??quote.bidPrice),ask=number(quote.ask??quote.askPrice);
  const validSpread=positive(bid)&&positive(ask)&&ask>=bid;
  return {symbol,last:positive(last)?last:null,bid:validSpread?bid:null,ask:validSpread?ask:null,
    observedAt:Number.isFinite(observed)&&observed>0&&observed<=Date.now()+1000?new Date(observed).toISOString():null,
    delayed:typeof quote.delayed==='boolean'?quote.delayed:typeof quote.isDelayed==='boolean'?quote.isDelayed:null};
}
function summarizeDom(payload,symbol) {
  const obj=unwrap(payload);
  if(!obj||typeof obj!=='object'||(obj.symbol&&obj.symbol.toUpperCase()!==symbol))return null;
  const map=l=>({price:number(l?.price??l?.p),size:number(l?.size??l?.volume??l?.qty??l?.s)});
  const levels=arr=>(Array.isArray(arr)?arr:[]).map(map).filter(l=>positive(l.price)&&Number.isFinite(l.size)&&l.size>0).slice(0,5);
  const bids=levels(obj.bids),asks=levels(obj.offers??obj.asks);
  if(!bids.length||!asks.length)return null;
  const totalBidSize=bids.reduce((n,l)=>n+l.size,0),totalAskSize=asks.reduce((n,l)=>n+l.size,0);
  const bidRatioPct=Number((100*totalBidSize/(totalBidSize+totalAskSize)).toFixed(1));
  return {bids,asks,totalBidSize,totalAskSize,bidRatioPct,imbalanceLabel:bidRatioPct>=58?'Bid-Heavy Book':bidRatioPct<=42?'Ask-Heavy Book':'Balanced Book'};
}
async function withBrokerClient(accessToken,environment,operation) {
  const cfg=getNinjaTraderConfig(environment);
  const transport=new StreamableHTTPClientTransport(new URL(cfg.mcpEndpoint),{requestInit:{headers:{Authorization:`Bearer ${accessToken}`}}});
  const client=new Client({name:'aurum-gold-desk',version:'1.0.0'},{capabilities:{}});
  try {
    await client.connect(transport,{timeout:20000});
    return await operation(marketDataConnector(client),cfg);
  } finally {
    await transport.terminateSession().catch(()=>{});
    await client.close().catch(()=>{});
  }
}
const REQUIRED_TOOLS=['search_contracts','market_snapshot','market_history'];
export async function verifyNinjaTraderConnection(accessToken,environment) {
  return withBrokerClient(accessToken,environment,async connector=>{
    const names=(await connector.discover()).map(t=>t.name);
    if(!REQUIRED_TOOLS.every(n=>names.includes(n)))throw new Error('Required market-data permissions unavailable');
    return names;
  });
}
export async function queryGoldMarketData(connector,environment,interval,now=Date.now()) {
  const cfg=getNinjaTraderConfig(environment);
  const allowedTools=(await connector.discover()).map(t=>t.name);
  if(!REQUIRED_TOOLS.every(n=>allowedTools.includes(n)))throw new Error('Required market-data permissions unavailable');
  const read=async(name,args)=>parseMcpToolPayload(await connector.read(name,args));
  const [gcProducts,mgcProducts]=await Promise.all([read('search_contracts',{text:'GC'}),read('search_contracts',{text:'MGC'}).catch(()=>null)]);
  const gc=selectGoldContract(gcProducts,'GC',now,process.env.NINJATRADER_GC_SYMBOL);
  const mgc=selectGoldContract(mgcProducts,'MGC',now,process.env.NINJATRADER_MGC_SYMBOL);
  if(!gc)throw new Error('No safe fixed-expiry GC contract resolved; check contract permissions or set NINJATRADER_GC_SYMBOL.');
  const sizes={'5m':5,'15m':15,'1h':60,'4h':240,'1d':1};
  if(!sizes[interval])throw new Error('Unsupported interval');
  const [quotes,history,dom]=await Promise.all([
    read('market_snapshot',{symbols:mgc?[gc,mgc]:[gc]}),
    read('market_history',{symbol:gc,barType:interval==='1d'?'Daily':'Minute',barSize:sizes[interval],count:240}),
    allowedTools.includes('dom_snapshot')?read('dom_snapshot',{symbol:gc,depth:5}).catch(()=>null):null,
  ]);
  const gcSnapshot=normalizeMcpSnapshot(quotes,gc),mgcSnapshot=mgc?normalizeMcpSnapshot(quotes,mgc):null;
  const observed=Date.parse(gcSnapshot?.observedAt||'');
  const candles=Number.isFinite(observed)?normalizeMcpBars(history,interval,Math.min(now,observed),gc):[];
  let dailyCandles = interval === '1d' ? candles : [];
  if (interval !== '1d' && Number.isFinite(observed)) {
    try {
      const dailyHistory = await read('market_history', {symbol: gc, barType: 'Daily', barSize: 1, count: 240});
      dailyCandles = normalizeMcpBars(dailyHistory, '1d', Math.min(now, observed), gc);
    } catch {
      dailyCandles = [];
    }
  }
  const chartAnalysis=candles.length>=200?computeTechnicalConfluence(candles,interval.toUpperCase()):null;
  const dailyDecision=dailyCandles.length>=200?computeTechnicalConfluence(dailyCandles,'1D'):null;
  const live = cfg.environment === 'live';
  return {provider:'NinjaTrader MCP',environment:cfg.environment,endpoint:cfg.mcpEndpoint,
    updatedAt:new Date().toISOString(),allowedTools,contracts:{gc,mgc},snapshots:{gc:gcSnapshot,mgc:mgcSnapshot},
    dom:summarizeDom(dom,gc),historyBars:candles.length,candles:candles.slice(-240),intervalKey:interval,analysis:chartAnalysis,dailyDecision,
    quoteObservedAt:gcSnapshot?.observedAt??null,quoteAgeSeconds:Number.isFinite(observed)?Math.max(0,Math.floor((Date.now()-observed)/1000)):null,
    executionEnabled:false,warning:!gcSnapshot?.observedAt?'Provider quote timestamp missing; the daily decision is blocked.':!dailyDecision?'Need 200 completed daily bars on this GC contract before a live decision.':live?'Live fixed-expiry GC. The decision is a completed daily close through the prior 20-day high or low, with the 20/50 trend. Place the order yourself in NinjaTrader.':'Demo data. Switch the connection to Live before using this decision in the market.'};
}
export async function fetchNinjaTraderGoldFeed(accessToken,environment='demo',interval='15m') {
  return withBrokerClient(accessToken,environment,connector=>queryGoldMarketData(connector,environment,interval));
}

const LIVE_BOOKS = [
  { id: 'gold', root: 'GC', micro: 'MGC' },
  { id: 'nasdaq', root: 'NQ', micro: 'MNQ' },
];

function pickContract(payload, root, now) {
  try { return selectGoldContract(payload, root, now, process.env[`NINJATRADER_${root}_SYMBOL`]); }
  catch { return null; }
}

export async function queryLiveBooks(connector, environment, now = Date.now()) {
  const cfg = getNinjaTraderConfig(environment);
  const allowedTools = (await connector.discover()).map((tool) => tool.name);
  if (!REQUIRED_TOOLS.every((name) => allowedTools.includes(name))) throw new Error('Required market-data permissions unavailable');
  const read = async (name, args) => parseMcpToolPayload(await connector.read(name, args));
  const chosen = [];
  for (const book of LIVE_BOOKS) {
    const [full, micro] = await Promise.all([
      read('search_contracts', { text: book.root }).catch(() => null),
      read('search_contracts', { text: book.micro }).catch(() => null),
    ]);
    const symbol = pickContract(full, book.root, now);
    const microSymbol = pickContract(micro, book.micro, now);
    chosen.push({ ...book, symbol, microSymbol });
  }
  const symbols = chosen.flatMap((book) => [book.symbol, book.microSymbol].filter(Boolean));
  const quotes = symbols.length ? await read('market_snapshot', { symbols }) : null;
  const books = { gold: null, nasdaq: null };
  for (const book of chosen) {
    const quote = book.symbol ? normalizeMcpSnapshot(quotes, book.symbol) : null;
    const microQuote = book.microSymbol ? normalizeMcpSnapshot(quotes, book.microSymbol) : null;
    books[book.id] = quote ? {
      symbol: quote.symbol, micro: microQuote?.symbol ?? book.microSymbol ?? null,
      last: quote.last, bid: quote.bid, ask: quote.ask,
      observedAt: quote.observedAt, delayed: quote.delayed, microLast: microQuote?.last ?? null,
    } : null;
  }
  return {
    provider: 'NinjaTrader MCP', environment: cfg.environment, linked: Boolean(books.gold || books.nasdaq),
    executionEnabled: false, updatedAt: new Date().toISOString(), books,
  };
}

export async function fetchNinjaTraderLiveBooks(accessToken, environment = 'demo') {
  return withBrokerClient(accessToken, environment, (connector) => queryLiveBooks(connector, environment));
}
