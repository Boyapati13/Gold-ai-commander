import test from 'node:test';
import assert from 'node:assert/strict';
import { booksFromPayloads, createDeviceLogin, finishDeviceSignIn, pickContract, registerDeviceClient, signInFailure } from '../services/deviceOAuth.js';

test('a refused NinjaTrader approval is explained instead of shown as a raw error', () => {
  assert.match(signInFailure('access_denied'), /approval screen is switched off/);
  assert.match(signInFailure(''), /Tap Sign in once/);
});

test('phone sign-in returns to this device, not a pasted address', async () => {
  const login = await createDeviceLogin('live', '15218');
  const url = new URL(login.url);
  assert.equal(url.origin, 'https://web.ninjatrader.com');
  assert.equal(url.searchParams.get('env'), 'live');
  assert.equal(url.searchParams.get('redirect_uri'), 'http://127.0.0.1:3000/auth/ninjatrader/callback');
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
  assert.equal(url.searchParams.get('resource'), 'https://mcp-live.tradovateapi.com/mcp');
  assert.notEqual(url.searchParams.get('state'), login.pending.verifier);
});

test('a mismatched return is rejected before any token is stored', async () => {
  globalThis.localStorage = memoryStorage({ 'aurum_nt_device_pending': JSON.stringify({ state: 'expected-state-value', verifier: 'v', clientId: '1', redirect: 'http://127.0.0.1:3000/auth/ninjatrader/callback', environment: 'live', issuer: 'https://live.tradovateapi.com', resource: 'https://mcp-live.tradovateapi.com/mcp' }) });
  await assert.rejects(finishDeviceSignIn('abcdefgh', 'wrong-state-value', async () => { throw new Error('token endpoint must not be called'); }), /did not match/);
});

test('registration and quote mapping stay read-only', async () => {
  const calls = [];
  const client = await registerDeviceClient('demo', async (url, init) => {
    calls.push(String(url));
    return { ok: true, json: async () => ({ client_id: '99' }) };
  });
  assert.equal(client, '99');
  assert.match(calls[0], /^https:\/\/demo\.tradovateapi\.com\/auth\/register$/);
  const now = Date.UTC(2027, 0, 2);
  const symbol = pickContract({ contracts: [{ symbol: 'GCG7', exchange: 'COMEX', expirationDate: '2027-02-24T00:00:00Z', isFrontMonth: true }] }, 'GC', now);
  assert.equal(symbol, 'GCG7');
  const books = booksFromPayloads(
    [{ id: 'gold', symbol: 'GCG7', microSymbol: 'MGCG7' }, { id: 'nasdaq', symbol: null, microSymbol: null }],
    { quotes: [{ symbol: 'GCG7', bid: 4380.1, ask: 4380.3, last: 4380.2 }, { symbol: 'MGCG7', last: 4380 }] },
  );
  assert.equal(books.gold.bid, 4380.1);
  assert.equal(books.gold.micro, 'MGCG7');
  assert.equal(books.nasdaq, null);
});

function memoryStorage(seed) {
  const store = new Map(Object.entries(seed));
  return { getItem: (key) => store.get(key) ?? null, setItem: (key, value) => store.set(key, String(value)), removeItem: (key) => store.delete(key) };
}
