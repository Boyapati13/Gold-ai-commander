// Phone sign-in. NinjaTrader only returns the login to this device, so no desk address is entered.
export function signInFailure(code) {
  if (code === 'access_denied') {
    return 'NinjaTrader refused the connection before the login page. Their approval screen is switched off, so this app cannot connect yet. Your password was not used.';
  }
  return 'NinjaTrader did not finish sign-in. Tap Sign in once.';
}

export const DEVICE_REDIRECT = 'http://127.0.0.1:3000/auth/ninjatrader/callback';
const PENDING_KEY = 'aurum_nt_device_pending';
const SESSION_KEY = 'aurum_nt_device_session';
const MONTHS = 'FGHJKMNQUVXZ';

function base64Url(bytes) {
  let text = '';
  for (const value of bytes) text += String.fromCharCode(value);
  return btoa(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

export function environmentConfig(environment) {
  const live = environment === 'live';
  return {
    environment: live ? 'live' : 'demo',
    issuer: live ? 'https://live.tradovateapi.com' : 'https://demo.tradovateapi.com',
    resource: live ? 'https://mcp-live.tradovateapi.com/mcp' : 'https://mcp-demo.tradovateapi.com/mcp',
  };
}

export async function createDeviceLogin(environment, clientId) {
  if (!/^\d{1,12}$/.test(String(clientId || ''))) throw new Error('Sign-in client was not accepted.');
  const cfg = environmentConfig(environment);
  const verifier = base64Url(crypto.getRandomValues(new Uint8Array(48)));
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const challenge = base64Url(digest);
  const state = base64Url(crypto.getRandomValues(new Uint8Array(32)));
  const url = new URL('https://web.ninjatrader.com/oauth');
  url.searchParams.set('env', cfg.environment);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', String(clientId));
  url.searchParams.set('code_challenge', challenge);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('redirect_uri', DEVICE_REDIRECT);
  url.searchParams.set('state', state);
  url.searchParams.set('scope', 'mcp:connect');
  url.searchParams.set('resource', cfg.resource);
  return {
    url: url.href,
    pending: { state, verifier, clientId: String(clientId), redirect: DEVICE_REDIRECT, ...cfg },
  };
}

export async function registerDeviceClient(environment, fetchImpl = fetch) {
  const cfg = environmentConfig(environment);
  const response = await fetchImpl(`${cfg.issuer}/auth/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      client_name: 'Parallel Desk',
      redirect_uris: [DEVICE_REDIRECT, 'http://localhost:3000/auth/ninjatrader/callback'],
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
      scope: 'mcp:connect',
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || !/^\d{1,12}$/.test(String(data.client_id || ''))) {
    throw new Error(data.error_description || 'NinjaTrader did not accept this app.');
  }
  return String(data.client_id);
}

export function saveDevicePending(pending) {
  localStorage.setItem(PENDING_KEY, JSON.stringify(pending));
}

export function readDeviceSession() {
  try {
    const value = JSON.parse(localStorage.getItem(SESSION_KEY) || '');
    if (!value || typeof value.accessToken !== 'string' || !value.accessToken) return null;
    if (value.environment !== 'live' && value.environment !== 'demo') return null;
    return value;
  } catch {
    return null;
  }
}

export function clearDeviceSession() {
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem(PENDING_KEY);
}

export async function beginDeviceSignIn(environment, fetchImpl = fetch) {
  const clientId = await registerDeviceClient(environment, fetchImpl);
  const login = await createDeviceLogin(environment, clientId);
  saveDevicePending(login.pending);
  return login.url;
}

let finishing = null;
export function finishDeviceSignIn(code, state, fetchImpl = fetch) {
  if (!finishing) finishing = completeDeviceSignIn(code, state, fetchImpl).finally(() => { finishing = null; });
  return finishing;
}

async function completeDeviceSignIn(code, state, fetchImpl) {
  const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
  localStorage.removeItem(PENDING_KEY);
  if (!pending || pending.state !== state || typeof code !== 'string' || !/^[A-Za-z0-9._~-]{8,512}$/.test(code)) {
    throw new Error('Sign-in did not match this device. Try again.');
  }
  const session = await exchangeCode(pending, code, fetchImpl);
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
}

export async function exchangeCode(pending, code, fetchImpl = fetch) {
  const response = await fetchImpl(`${pending.issuer}/auth/oauthtoken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'authorization_code',
      code,
      redirect_uri: pending.redirect,
      client_id: pending.clientId,
      code_verifier: pending.verifier,
      resource: pending.resource,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.access_token !== 'string') throw new Error(data.error_description || 'Sign-in was not completed.');
  return sessionFromToken(pending, data);
}

function sessionFromToken(pending, data) {
  const expiresIn = Number(data.expires_in);
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : pending.refreshToken || null,
    clientId: pending.clientId,
    environment: pending.environment,
    issuer: pending.issuer,
    resource: pending.resource,
    expiresAt: Date.now() + (Number.isFinite(expiresIn) ? expiresIn : 4800) * 1000,
  };
}

export async function refreshDeviceSession(session, fetchImpl = fetch) {
  if (!session?.refreshToken) return session;
  if (session.expiresAt - Date.now() > 60_000) return session;
  const response = await fetchImpl(`${session.issuer}/auth/oauthtoken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      grant_type: 'refresh_token',
      refresh_token: session.refreshToken,
      client_id: session.clientId,
      resource: session.resource,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || typeof data.access_token !== 'string') throw new Error('Sign-in expired. Sign in again.');
  const next = sessionFromToken(session, data);
  localStorage.setItem(SESSION_KEY, JSON.stringify(next));
  return next;
}

function parseMcpMessage(text) {
  const trimmed = String(text || '').trim();
  if (!trimmed) return {};
  if (trimmed.startsWith('{')) return JSON.parse(trimmed);
  const data = trimmed.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).filter(Boolean).pop();
  return data ? JSON.parse(data) : {};
}

async function mcpCall(session, sessionId, method, params, id) {
  const headers = {
    Authorization: `Bearer ${session.accessToken}`,
    'Content-Type': 'application/json',
    Accept: 'application/json, text/event-stream',
  };
  if (sessionId) headers['Mcp-Session-Id'] = sessionId;
  const body = { jsonrpc: '2.0', method, params };
  if (id !== undefined) body.id = id;
  const response = await fetch(session.resource, { method: 'POST', headers, body: JSON.stringify(body) });
  const text = await response.text();
  if (!response.ok && !method.startsWith('notifications/')) throw new Error('Live quotes were refused.');
  if (!response.ok) return { sessionId: response.headers.get('mcp-session-id') || sessionId, result: null };
  const message = parseMcpMessage(text);
  if (message.error) throw new Error('Live quotes failed.');
  return { sessionId: response.headers.get('mcp-session-id') || sessionId, result: message.result || null };
}

function toolPayload(result) {
  if (result?.structuredContent !== undefined) return result.structuredContent;
  for (const item of result?.content || []) {
    if (item?.type === 'json' && item.json !== undefined) return item.json;
    if (item?.type === 'text' && typeof item.text === 'string') {
      try { return JSON.parse(item.text); } catch { /* ignore non-json text */ }
    }
  }
  return null;
}

function rowsOf(payload) {
  const value = payload?.data ?? payload?.result ?? payload;
  if (Array.isArray(value)) return value;
  for (const key of ['contracts', 'results', 'items']) if (Array.isArray(value?.[key])) return value[key];
  return [];
}

export function pickContract(payload, root, now = Date.now()) {
  const current = new Date(now);
  const yearNow = current.getUTCFullYear();
  const monthNow = current.getUTCMonth();
  const found = [];
  for (const row of rowsOf(payload)) {
    const symbol = String(row?.symbol ?? row?.name ?? '');
    if (!new RegExp(`^${root}[FGHJKMNQUVXZ][0-9]{1,4}$`, 'i').test(symbol)) continue;
    if (row?.isExpired === true || row?.active === false || row?.isActive === false) continue;
    const exchange = row?.exchange?.name ?? row?.exchange;
    if (typeof exchange === 'string' && !['COMEX', 'CMX', 'CME', 'CME GROUP'].includes(exchange.toUpperCase())) continue;
    const month = MONTHS.indexOf(symbol[root.length].toUpperCase());
    const suffix = symbol.slice(root.length + 1);
    let year = Number(suffix);
    if (suffix.length < 4) {
      const cycle = 10 ** suffix.length;
      year = Math.floor(yearNow / cycle) * cycle + year;
      if (year < yearNow) year += cycle;
    }
    const expiry = Date.parse(row?.expirationDate || '') || Date.parse(row?.expiration || '');
    if (Number.isFinite(expiry) && expiry <= now) continue;
    if (!Number.isFinite(expiry) && (year < yearNow || (year === yearNow && month <= monthNow) || year > yearNow + 2)) continue;
    found.push({ symbol: symbol.toUpperCase(), expiry: Number.isFinite(expiry) ? expiry : Date.UTC(year, month, 1), front: row?.isFrontMonth === true });
  }
  return found.sort((a, b) => Number(b.front) - Number(a.front) || a.expiry - b.expiry)[0]?.symbol ?? null;
}

function quoteFor(payload, symbol) {
  const value = payload?.data ?? payload?.result ?? payload;
  const list = Array.isArray(value) ? value : rowsOf(payload).concat(value?.quotes || value?.snapshots || []);
  const row = list.find((item) => String(item?.symbol ?? item?.contract?.symbol ?? item?.name ?? '').toUpperCase() === symbol);
  if (!row) return null;
  const quote = row.quote ?? row.marketData ?? row;
  const num = (item) => typeof item === 'number' ? item : (typeof item === 'string' && item.trim() ? Number(item) : NaN);
  const bid = num(quote.bid ?? quote.bidPrice);
  const ask = num(quote.ask ?? quote.askPrice);
  const last = num(quote.last ?? quote.lastPrice ?? quote.price);
  const spread = Number.isFinite(bid) && bid > 0 && Number.isFinite(ask) && ask >= bid;
  return {
    symbol,
    last: Number.isFinite(last) && last > 0 ? last : null,
    bid: spread ? bid : null,
    ask: spread ? ask : null,
    observedAt: null,
    delayed: typeof quote.delayed === 'boolean' ? quote.delayed : null,
  };
}

export function booksFromPayloads(searches, snapshot) {
  const books = { gold: null, nasdaq: null };
  for (const book of searches) {
    const quote = book.symbol ? quoteFor(snapshot, book.symbol) : null;
    const micro = book.microSymbol ? quoteFor(snapshot, book.microSymbol) : null;
    if (!quote) continue;
    books[book.id] = { ...quote, micro: micro?.symbol ?? book.microSymbol ?? null, microLast: micro?.last ?? null };
  }
  return books;
}

export async function fetchDeviceBooks(session, fetchImpl) {
  const previous = globalThis.fetch;
  if (fetchImpl) globalThis.fetch = fetchImpl;
  try {
    const fresh = await refreshDeviceSession(session, fetchImpl || fetch);
    const opened = await mcpCall(fresh, null, 'initialize', {
      protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'parallel-desk', version: '1.0.0' },
    }, 1);
    await mcpCall(fresh, opened.sessionId, 'notifications/initialized', {}, undefined);
    const call = async (name, args, id) => toolPayload((await mcpCall(fresh, opened.sessionId, 'tools/call', { name, arguments: args }, id)).result);
    const roots = [{ id: 'gold', root: 'GC', micro: 'MGC' }, { id: 'nasdaq', root: 'NQ', micro: 'MNQ' }];
    const searches = [];
    let callId = 2;
    for (const book of roots) {
      const full = await call('search_contracts', { text: book.root }, callId++);
      const micro = await call('search_contracts', { text: book.micro }, callId++).catch(() => null);
      searches.push({ ...book, symbol: pickContract(full, book.root), microSymbol: pickContract(micro, book.micro) });
    }
    const symbols = searches.flatMap((book) => [book.symbol, book.microSymbol].filter(Boolean));
    const snapshot = symbols.length ? await call('market_snapshot', { symbols }, callId) : null;
    const books = booksFromPayloads(searches, snapshot);
    return {
      linked: Boolean(books.gold || books.nasdaq),
      environment: fresh.environment,
      updatedAt: new Date().toISOString(),
      books,
    };
  } finally {
    if (fetchImpl) globalThis.fetch = previous;
  }
}
