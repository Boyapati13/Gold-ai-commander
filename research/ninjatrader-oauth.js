import crypto from 'node:crypto';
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

const globalStore = globalThis;
const pendingStates = (globalStore.__ntPendingStates ??= new Map());
const sessions = (globalStore.__ntSessions ??= new Map());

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
  const v = (rawEnv || process.env['NINJATRADER_ENV'] || 'demo').toLowerCase();
  return v === 'live' ? 'live' : 'demo';
}

export function getNinjaTraderConfig(rawEnv) {
  const environment = getNinjaTraderEnv(rawEnv);
  return environment === 'live'
    ? {
        environment,
        mcpEndpoint: 'https://mcp-live.tradovateapi.com/mcp',
        authorizeEndpoint: 'https://web.ninjatrader.com/oauth?env=live',
        tokenEndpoint: 'https://live.tradovateapi.com/auth/oauthtoken',
      }
    : {
        environment,
        mcpEndpoint: 'https://mcp-demo.tradovateapi.com/mcp',
        authorizeEndpoint: 'https://web.ninjatrader.com/oauth?env=demo',
        tokenEndpoint: 'https://demo.tradovateapi.com/auth/oauthtoken',
      };
}

export function getRedirectUri() {
  const custom = process.env['NINJATRADER_REDIRECT_URI'];
  if (custom && custom.trim()) return custom.trim().replace(/\/+$/, '');
  return `${getAppUrl()}/auth/ninjatrader/callback`;
}

function sha256Hex(value) {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function base64Url(buf) {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function createNinjaTraderOAuthState(environment) {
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
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    environment: getNinjaTraderEnv(environment),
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

export async function refreshNinjaTraderSessionIfNeeded(sessionId) {
  const session = getNinjaTraderSession(sessionId);
  if (!session) return null;
  if (Date.now() < session.tokenExpiresAt - 60_000) return session;
  if (!session.refreshToken) return session;

  const clientId = process.env['NINJATRADER_CLIENT_ID'];
  const clientSecret = process.env['NINJATRADER_CLIENT_SECRET'];
  if (!clientId) return session;

  const cfg = getNinjaTraderConfig(session.environment);
  try {
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
      client_id: clientId,
    });
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (clientSecret) {
      headers['Authorization'] = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
    }
    const resp = await fetch(cfg.tokenEndpoint, { method: 'POST', headers, body });
    if (!resp.ok) return session;
    const data = await resp.json();
    if (data?.access_token) {
      const expiresSec = Number(data.expires_in) || 3600;
      saveNinjaTraderSession(sessionId, {
        accessToken: data.access_token,
        refreshToken: data.refresh_token || session.refreshToken,
        tokenExpiresAt: Date.now() + expiresSec * 1000,
        environment: session.environment,
      });
      return getNinjaTraderSession(sessionId);
    }
  } catch {
    // Keep existing token until natural expiry
  }
  return session;
}

export function renderNinjaTraderCallbackHtml(success, errorMessage) {
  const payload = success
    ? { type: 'NINJATRADER_OAUTH_SUCCESS' }
    : { type: 'NINJATRADER_OAUTH_ERROR', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'NinjaTrader connected. This window will close automatically.'
    : 'NinjaTrader authentication failed. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>NinjaTrader OAuth Callback</title></head>
  <body style="font-family:system-ui,sans-serif;background:#0b0e12;color:#e2e8f0;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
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

// Parse JSON payloads returned in MCP tool text/content blocks
export function parseMcpToolPayload(readResult) {
  const content = readResult?.result?.content;
  if (!Array.isArray(content)) return readResult?.result ?? null;
  for (const item of content) {
    if (item?.type === 'json' && item.json !== undefined) return item.json;
    if (item?.type === 'text' && typeof item.text === 'string') {
      try {
        return JSON.parse(item.text);
      } catch {
        return { text: item.text };
      }
    }
  }
  return content[0] ?? null;
}

function extractContractName(searchPayload, fallbackPrefix) {
  const list = Array.isArray(searchPayload)
    ? searchPayload
    : Array.isArray(searchPayload?.contracts)
      ? searchPayload.contracts
      : Array.isArray(searchPayload?.results)
        ? searchPayload.results
        : [];
  const active = list.find((c) => typeof c?.name === 'string' && c.name.toUpperCase().startsWith(fallbackPrefix))
    || list[0];
  return active?.name || active?.symbol || null;
}

function normalizeMcpBars(historyPayload, interval) {
  const rawBars = Array.isArray(historyPayload)
    ? historyPayload
    : Array.isArray(historyPayload?.bars)
      ? historyPayload.bars
      : Array.isArray(historyPayload?.candles)
        ? historyPayload.candles
        : Array.isArray(historyPayload?.data)
          ? historyPayload.data
          : [];

  const stepMs =
    interval === '5m' ? 5 * 60_000
    : interval === '15m' ? 15 * 60_000
    : interval === '1h' ? 60 * 60_000
    : interval === '4h' ? 4 * 60 * 60_000
    : 24 * 60 * 60_000;

  const out = [];
  for (const b of rawBars) {
    const rawTime = b?.timestamp ?? b?.time ?? b?.t ?? b?.date;
    const tMs = typeof rawTime === 'number'
      ? (rawTime < 1e12 ? rawTime * 1000 : rawTime)
      : Date.parse(String(rawTime || ''));
    const o = Number(b?.open ?? b?.o);
    const h = Number(b?.high ?? b?.h);
    const l = Number(b?.low ?? b?.l);
    const c = Number(b?.close ?? b?.c);
    const v = Number(b?.volume ?? b?.upVolume ?? b?.v ?? 0);
    if (!Number.isFinite(tMs) || ![o, h, l, c].every(Number.isFinite) || c <= 0 || h < l) continue;
    out.push({
      time: tMs,
      closeTime: tMs + stepMs - 1,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: Number.isFinite(v) && v >= 0 ? v : 0,
    });
  }
  return out.sort((a, b) => a.time - b.time);
}

function summarizeDom(domPayload) {
  if (!domPayload || typeof domPayload !== 'object') return null;
  const bids = Array.isArray(domPayload.bids) ? domPayload.bids : [];
  const asks = Array.isArray(domPayload.offers || domPayload.asks) ? (domPayload.offers || domPayload.asks) : [];
  const mapLevel = (lvl) => ({
    price: Number(lvl?.price ?? lvl?.p ?? 0),
    size: Number(lvl?.size ?? lvl?.volume ?? lvl?.qty ?? lvl?.s ?? 0),
  });
  const topBids = bids.map(mapLevel).filter((l) => l.price > 0 && l.size >= 0).slice(0, 5);
  const topAsks = asks.map(mapLevel).filter((l) => l.price > 0 && l.size >= 0).slice(0, 5);
  const totalBidSize = topBids.reduce((s, l) => s + l.size, 0);
  const totalAskSize = topAsks.reduce((s, l) => s + l.size, 0);
  const total = totalBidSize + totalAskSize;
  const bidRatioPct = total > 0 ? Number(((totalBidSize / total) * 100).toFixed(1)) : 50;
  return {
    bids: topBids,
    asks: topAsks,
    totalBidSize,
    totalAskSize,
    bidRatioPct,
    imbalanceLabel: bidRatioPct >= 58 ? 'Bid-Heavy (Buyers)' : bidRatioPct <= 42 ? 'Ask-Heavy (Sellers)' : 'Balanced Book',
  };
}

export async function fetchNinjaTraderGoldFeed(accessToken, environment = 'demo', interval = '15m') {
  const cfg = getNinjaTraderConfig(environment);
  const transport = new StreamableHTTPClientTransport(new URL(cfg.mcpEndpoint), {
    requestInit: {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  });
  const client = new Client(
    { name: 'aurum-gold-desk', version: '1.0.0' },
    { capabilities: {} }
  );

  await client.connect(transport);
  try {
    const connector = marketDataConnector(client);
    const availableTools = await connector.discover();

    const [gcSearch, mgcSearch] = await Promise.all([
      connector.read('search_contracts', { query: 'GC' }).catch(() => null),
      connector.read('search_contracts', { query: 'MGC' }).catch(() => null),
    ]);

    const gcPayload = gcSearch ? parseMcpToolPayload(gcSearch) : null;
    const mgcPayload = mgcSearch ? parseMcpToolPayload(mgcSearch) : null;
    const gcContract = extractContractName(gcPayload, 'GC') || 'GC';
    const mgcContract = extractContractName(mgcPayload, 'MGC') || 'MGC';

    const timeframeArg =
      interval === '5m' ? '5m'
      : interval === '15m' ? '15m'
      : interval === '1h' ? '1h'
      : interval === '4h' ? '4h'
      : '1d';

    const [gcSnapRes, mgcSnapRes, domRes, historyRes] = await Promise.all([
      connector.read('market_snapshot', { symbol: gcContract }).catch(() => null),
      connector.read('market_snapshot', { symbol: mgcContract }).catch(() => null),
      connector.read('dom_snapshot', { symbol: gcContract }).catch(() => null),
      connector.read('market_history', { symbol: gcContract, timeframe: timeframeArg, count: 220 }).catch(() => null),
    ]);

    const gcSnapshot = gcSnapRes ? parseMcpToolPayload(gcSnapRes) : null;
    const mgcSnapshot = mgcSnapRes ? parseMcpToolPayload(mgcSnapRes) : null;
    const domSummary = domRes ? summarizeDom(parseMcpToolPayload(domRes)) : null;
    const historyPayload = historyRes ? parseMcpToolPayload(historyRes) : null;
    const candles = normalizeMcpBars(historyPayload, interval).filter((c) => c.closeTime < Date.now());

    const technicals = candles.length >= 35 ? computeTechnicalConfluence(candles, interval.toUpperCase()) : null;

    return {
      provider: 'NinjaTrader MCP',
      environment: cfg.environment,
      endpoint: cfg.mcpEndpoint,
      updatedAt: new Date().toISOString(),
      allowedTools: availableTools.map((t) => t.name),
      contracts: {
        gc: gcContract,
        mgc: mgcContract,
      },
      snapshots: {
        gc: gcSnapshot,
        mgc: mgcSnapshot,
      },
      dom: domSummary,
      historyBars: candles.length,
      analysis: technicals,
    };
  } finally {
    await client.close().catch(() => {});
  }
}
