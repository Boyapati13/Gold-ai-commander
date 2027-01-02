// Phone sign-in through the NinjaTrader account API. MCP approval is desktop-only.
const SESSION_KEY = 'aurum_tv_session';
const DEVICE_KEY = 'aurum_tv_device';
const MONTHS = 'FGHJKMNQUVXZ';

export function tradeUrl(environment) {
  return environment === 'live' ? 'https://live.tradovateapi.com/v1' : 'https://demo.tradovateapi.com/v1';
}

export function marketDataUrl(environment) {
  return environment === 'live' ? 'wss://md.tradovateapi.com/v1/websocket' : 'wss://md-demo.tradovateapi.com/v1/websocket';
}

function storage() {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

export function deviceId(store = storage()) {
  const existing = store?.getItem(DEVICE_KEY) || '';
  if (/^[0-9a-f-]{16,64}$/i.test(existing)) return existing;
  const id = globalThis.crypto?.randomUUID?.() || `desk-${Date.now()}`;
  store?.setItem(DEVICE_KEY, id);
  return id;
}

export function accessTokenBody({ name, password, cid, sec, deviceId: id, ticket, code }) {
  const user = String(name || '').trim();
  if (!user || !password) throw new Error('Enter the NinjaTrader user id and password.');
  const body = {
    name: user,
    password: String(password),
    appId: 'Parallel Desk',
    appVersion: '1.0',
    deviceId: id || deviceId(),
  };
  const key = String(cid || '').trim();
  const secret = String(sec || '').trim();
  if (key || secret) {
    if (!/^\d{1,12}$/.test(key) || secret.length < 8) throw new Error('The API key is incomplete.');
    body.cid = Number(key);
    body.sec = secret;
  }
  if (ticket) body['p-ticket'] = ticket;
  if (code) body['p-code'] = String(code).trim();
  return body;
}

export function classifyAuth(data) {
  if (data?.accessToken && data?.mdAccessToken) {
    const environment = data.environment === 'demo' ? 'demo' : 'live';
    return {
      ok: true,
      session: {
        accessToken: data.accessToken,
        mdAccessToken: data.mdAccessToken,
        expirationTime: data.expirationTime || new Date(Date.now() + 80 * 60_000).toISOString(),
        environment,
        name: typeof data.name === 'string' ? data.name : '',
        hasMarketData: data.hasMarketData === true,
      },
    };
  }
  const text = String(data?.errorText || data?.error_description || '').trim();
  const wait = Number(data?.['p-time']);
  if (/too many|rate|locked|try again later/i.test(text) && wait > 0) {
    return { ok: false, message: `NinjaTrader asked you to wait ${Math.ceil(wait / 60)} minutes.` };
  }
  if (data?.['p-ticket']) {
    return { ok: false, code: true, ticket: String(data['p-ticket']), message: 'Enter the code from your NinjaTrader account.' };
  }
  if (/app is not registered/i.test(text)) {
    return {
      ok: false,
      register: true,
      message: 'Your user id and password were accepted. NinjaTrader will not send quotes until you create an API key under Application Settings, then API Access.',
    };
  }
  return { ok: false, message: text || 'NinjaTrader refused that user id or password.' };
}

export function saveAccountSession(session, store = storage()) {
  store?.setItem(SESSION_KEY, JSON.stringify(session));
}

export function readAccountSession(store = storage(), now = Date.now()) {
  try {
    const value = JSON.parse(store?.getItem(SESSION_KEY) || '');
    if (!value || typeof value.accessToken !== 'string' || typeof value.mdAccessToken !== 'string') return null;
    if (value.environment !== 'live' && value.environment !== 'demo') return null;
    if (Date.parse(value.expirationTime) + 6 * 60 * 60_000 <= now) return null;
    return value;
  } catch {
    return null;
  }
}

export function clearAccountSession(store = storage()) {
  store?.removeItem(SESSION_KEY);
  stopAccountFeed();
}

function capacitorHttp() {
  const cap = globalThis.window?.Capacitor || globalThis.Capacitor;
  return cap?.isNativePlatform?.() ? cap.Plugins?.CapacitorHttp : null;
}

async function request(url, { method, headers, body, fetchImpl }) {
  const http = capacitorHttp();
  if (http?.request) {
    const response = await http.request({ url, method, headers, data: body });
    const data = typeof response.data === 'string' ? JSON.parse(response.data || '{}') : (response.data ?? {});
    return { status: response.status, data };
  }
  const response = await (fetchImpl || fetch)(url, {
    method,
    headers,
    body: body == null ? undefined : JSON.stringify(body),
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

export async function requestAccessToken(input, fetchImpl) {
  const environment = input.environment === 'demo' ? 'demo' : 'live';
  const body = accessTokenBody(input);
  const { data } = await request(`${tradeUrl(environment)}/auth/accesstokenrequest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body,
    fetchImpl,
  });
  const result = classifyAuth({ ...data, environment });
  if (result.ok) saveAccountSession(result.session);
  return result;
}

export async function renewAccountSession(session, fetchImpl) {
  const expires = Date.parse(session?.expirationTime);
  if (!session?.accessToken || !Number.isFinite(expires) || expires - Date.now() > 15 * 60_000) return null;
  const { status, data } = await request(`${tradeUrl(session.environment)}/auth/renewaccesstoken`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${session.accessToken}`,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: {},
    fetchImpl,
  });
  if (status >= 400) return null;
  const result = classifyAuth({ ...data, environment: session.environment, name: data?.name || session.name });
  if (!result.ok) return null;
  saveAccountSession(result.session);
  return result.session;
}

function deviceSocket(url) {
  const cap = globalThis.window?.Capacitor || globalThis.Capacitor;
  const plugin = cap?.registerPlugin?.('DeskSocket');
  if (!plugin?.connect || !plugin?.addListener) return null;
  const socket = {
    onmessage: null,
    onopen: null,
    onerror: null,
    onclose: null,
    send(data) { void plugin.send({ data }); },
    close() { void plugin.close(); },
  };
  void plugin.addListener('message', (event) => socket.onmessage?.({ data: event?.data || '' }));
  void plugin.addListener('open', () => socket.onopen?.());
  void plugin.addListener('failure', () => socket.onerror?.());
  void plugin.addListener('close', () => socket.onclose?.());
  void plugin.connect({ url });
  return socket;
}

function openFeedSocket(url, socketFactory) {
  if (socketFactory) return new socketFactory(url);
  return deviceSocket(url) || new globalThis.WebSocket(url);
}

export function encodeSocketRequest(url, id, body) {
  const payload = typeof body === 'string' ? body : (body == null ? '' : JSON.stringify(body));
  return `${url}\n${id}\n\n${payload}`;
}

export function parseSocketFrame(raw) {
  const text = String(raw || '');
  if (text === 'o' || text === 'h') return { type: text, data: [] };
  if (text.startsWith('a')) {
    try {
      const data = JSON.parse(text.slice(1));
      return { type: 'data', data: Array.isArray(data) ? data : [] };
    } catch {
      return { type: 'data', data: [] };
    }
  }
  if (text.startsWith('c')) return { type: 'close', data: [] };
  return { type: 'unknown', data: [] };
}

export function contractRows(payload) {
  if (Array.isArray(payload)) return payload;
  const value = payload?.contracts || payload?.d || payload?.data || [];
  return Array.isArray(value) ? value : [];
}

export function pickFront(payload, root, now = Date.now()) {
  const yearNow = new Date(now).getUTCFullYear();
  const found = [];
  for (const row of contractRows(payload)) {
    const symbol = String(row?.name || row?.symbol || '').toUpperCase();
    const rest = symbol.startsWith(root) ? symbol.slice(root.length) : '';
    if (!/^[FGHJKMNQUVXZ]\d{1,4}$/.test(rest)) continue;
    const month = MONTHS.indexOf(rest[0]);
    const suffix = rest.slice(1);
    let year = Number(suffix);
    if (suffix.length < 4) {
      const cycle = 10 ** suffix.length;
      year = Math.floor(yearNow / cycle) * cycle + year;
      if (year < yearNow) year += cycle;
    }
    const expiry = Date.UTC(year, month + 1, 1);
    if (expiry <= now) continue;
    if (year > yearNow + 2) continue;
    found.push({ symbol, id: Number(row?.id) || null, expiry });
  }
  found.sort((a, b) => a.expiry - b.expiry);
  return found[0] ?? null;
}

function priceOf(entry) {
  const value = Number(entry?.price);
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function applyQuote(book, entries) {
  const next = { ...book };
  const bid = priceOf(entries?.Bid);
  const ask = priceOf(entries?.Offer);
  const last = priceOf(entries?.Trade);
  if (bid != null && ask != null && ask >= bid) {
    next.bid = bid;
    next.ask = ask;
  }
  if (last != null) next.last = last;
  next.observedAt = new Date().toISOString();
  return next;
}

const emptyBooks = () => ({ gold: null, nasdaq: null });
let current = { linked: false, books: emptyBooks() };
let active = null;

export function readAccountBooks() {
  return current;
}

export function stopAccountFeed() {
  active?.stop();
  active = null;
  current = { linked: false, books: emptyBooks() };
}

async function suggest(session, root, fetchImpl) {
  const { data } = await request(`${tradeUrl(session.environment)}/contract/suggest?t=${encodeURIComponent(root)}&l=30`, {
    method: 'GET',
    headers: { Accept: 'application/json', Authorization: `Bearer ${session.accessToken}` },
    fetchImpl,
  });
  return pickFront(data, root);
}

export function createAccountFeed(session, { fetchImpl, socketFactory, onUpdate } = {}) {
  let stopped = false;
  let socket = null;
  const books = emptyBooks();
  let error = '';
  const publish = () => {
    current = {
      linked: true,
      environment: session.environment,
      account: session.name || '',
      updatedAt: new Date().toISOString(),
      error: error || undefined,
      books: {
        gold: books.gold ? { ...books.gold } : null,
        nasdaq: books.nasdaq ? { ...books.nasdaq } : null,
      },
    };
    onUpdate?.(current);
  };
  const stop = () => {
    stopped = true;
    try { socket?.close(); } catch { /* already closed */ }
  };
  const start = async () => {
    const auth = (await renewAccountSession(session, fetchImpl)) || session;
    const gold = await suggest(auth, 'GC', fetchImpl);
    const microGold = await suggest(auth, 'MGC', fetchImpl);
    const nasdaq = await suggest(auth, 'NQ', fetchImpl);
    const microNasdaq = await suggest(auth, 'MNQ', fetchImpl);
    if (stopped) return;
    const blank = (contract, micro) => contract ? {
      symbol: contract.symbol, micro: micro?.symbol ?? null, last: null, bid: null, ask: null,
      observedAt: null, delayed: auth.hasMarketData ? false : null, microLast: null,
    } : null;
    books.gold = blank(gold, microGold);
    books.nasdaq = blank(nasdaq, microNasdaq);
    if (!gold && !nasdaq) error = 'NinjaTrader did not return a gold or Nasdaq contract.';
    publish();
    const byContract = new Map();
    for (const [book, contract, role] of [
      ['gold', gold, 'full'], ['gold', microGold, 'micro'], ['nasdaq', nasdaq, 'full'], ['nasdaq', microNasdaq, 'micro'],
    ]) {
      if (contract?.id) byContract.set(contract.id, { book, role });
    }
    socket = openFeedSocket(marketDataUrl(auth.environment), socketFactory);
    let requestId = 1;
    let authorized = false;
    let opened = false;
    const send = (url, body) => socket.send(encodeSocketRequest(url, requestId++, body));
    socket.onmessage = (event) => {
      const frame = parseSocketFrame(event.data);
      if (frame.type === 'h') {
        socket.send('[]');
        return;
      }
      if (frame.type === 'o') {
        if (opened) return;
        opened = true;
        send('authorize', auth.mdAccessToken);
        return;
      }
      for (const message of frame.data) {
        if (!authorized && message?.i === 1) {
          authorized = message.s === 200;
          if (!authorized) {
            error = 'NinjaTrader refused the market-data login.';
            publish();
            return;
          }
          for (const contract of [gold, microGold, nasdaq, microNasdaq]) {
            if (contract?.symbol) send('md/subscribeQuote', { symbol: contract.symbol });
          }
        }
        const quotes = Array.isArray(message?.d?.quotes) ? message.d.quotes : [];
        let changed = false;
        for (const quote of quotes) {
          const meta = byContract.get(Number(quote?.contractId));
          const target = meta ? books[meta.book] : null;
          if (!target || !quote?.entries) continue;
          if (meta.role === 'micro') {
            const last = priceOf(quote.entries.Trade);
            if (last != null) target.microLast = last;
          } else {
            const next = applyQuote(target, quote.entries);
            Object.assign(target, next);
          }
          changed = true;
        }
        if (changed) publish();
      }
    };
    socket.onerror = () => {
      error = 'The live book connection failed.';
      publish();
    };
    socket.onclose = () => {
      if (!stopped) {
        error = 'The live book disconnected.';
        publish();
      }
    };
  };
  return { start, stop };
}

export function ensureAccountFeed(session, options) {
  if (!session) return;
  if (active?.token === session.accessToken) return;
  active?.stop();
  const feed = createAccountFeed(session, options);
  active = { token: session.accessToken, stop: feed.stop };
  current = { linked: true, environment: session.environment, account: session.name || '', books: emptyBooks() };
  void feed.start().catch((err) => {
    current = { ...current, error: err instanceof Error ? err.message : 'Live quotes unavailable.' };
  });
}
