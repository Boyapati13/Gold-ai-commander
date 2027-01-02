import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchPublicBooks, goldBook, goldContract, nasdaqBook } from '../services/publicBooks.js';

test('public quotes keep the contract and never claim a broker link', async () => {
  assert.equal(goldContract('2027-02'), 'GCG27');
  const gold = goldBook({
    exchange: 'COMEX', contract_month: '2027-02', price: 3589.25, bid: 3589, ask: 3589.5,
    timestamp: '2026-12-31T21:59:58Z', delayed: false, delayed_minutes: 15, state: 'closed', next_open: '2027-01-03T23:00:00Z',
  });
  assert.equal(gold.symbol, 'GCG27');
  assert.equal(gold.delayed, true);
  assert.equal(nasdaqBook({ chart: { result: [{ meta: { symbol: 'NQ=F', regularMarketPrice: 27471, regularMarketTime: 1767225597 } }] } }).last, 27471);
  const books = await fetchPublicBooks(async (url) => ({
    ok: true,
    json: async () => url.includes('goldprice')
      ? { exchange: 'COMEX', contract_month: '2027-02', price: 3589.25, bid: 3589, ask: 3589.5, timestamp: '2026-12-31T21:59:58Z', state: 'closed', next_open: '2027-01-03T23:00:00Z', delayed_minutes: 15 }
      : { chart: { result: [{ meta: { symbol: 'NQ=F', regularMarketPrice: 27471, regularMarketTime: 1767225597 } }] } },
  }));
  assert.equal(books.linked, false);
  assert.equal(books.books.gold.last, 3589.25);
  assert.equal(books.books.nasdaq.last, 27471);
  assert.match(books.note, /Not the NinjaTrader book/);
});
