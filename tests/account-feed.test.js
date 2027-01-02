import assert from 'node:assert/strict';
import test from 'node:test';
import {
  accessTokenBody, applyQuote, classifyAuth, createAccountFeed, encodeSocketRequest,
  parseSocketFrame, pickFront, readAccountBooks, stopAccountFeed,
} from '../services/accountFeed.js';

test('the access request keeps the secret out of the error text', () => {
  assert.throws(() => accessTokenBody({ name: '', password: 'secret-pass' }), /user id/);
  const body = accessTokenBody({ name: 'trader', password: 'secret-pass', deviceId: 'device-1' });
  assert.equal(body.name, 'trader');
  assert.equal(body.cid, undefined);
  assert.equal(body.sec, undefined);
  assert.equal(body.appId, 'Parallel Desk');
  assert.equal(classifyAuth({ errorText: 'Access is denied' }).message.includes('secret-pass'), false);
  const code = classifyAuth({ 'p-ticket': 'ticket-1', errorText: 'Second factor' });
  assert.equal(code.code, true);
  assert.equal(code.ticket, 'ticket-1');
  assert.equal(classifyAuth({ accessToken: 'a', mdAccessToken: 'm', expirationTime: '2027-01-02T18:00:00Z', name: 'trader', hasMarketData: true }).session.hasMarketData, true);
});

test('front contract and quote frames stay on the requested market', () => {
  const now = Date.UTC(2027, 0, 2);
  assert.equal(pickFront([{ id: 1, name: 'GCG6' }, { id: 2, name: 'MGCJ7' }, { id: 3, name: 'GCG7' }], 'GC', now).symbol, 'GCG7');
  assert.equal(pickFront([{ id: 9, name: 'MNQH7' }], 'NQ', now), null);
  assert.deepEqual(parseSocketFrame('h'), { type: 'h', data: [] });
  assert.equal(encodeSocketRequest('authorize', 1, 'md-token'), 'authorize\n1\n\nmd-token');
  const quote = applyQuote({ symbol: 'GCG7', bid: null, ask: null, last: null }, {
    Bid: { price: 4380.1 }, Offer: { price: 4380.3 }, Trade: { price: 4380.2 },
  });
  assert.equal(quote.last, 4380.2);
  assert.equal(quote.bid, 4380.1);
  assert.equal(applyQuote(quote, { Bid: { price: 1 }, Offer: { price: 0.5 } }).bid, 4380.1);
});

test('a market-data socket fills gold and nasdaq without sending an order', async () => {
  let socket = null;
  class Socket {
    constructor(url) { this.url = url; this.sent = []; socket = this; }
    send(data) { this.sent.push(data); }
    close() { this.closed = true; }
  }
  const contracts = {
    GC: [{ id: 10, name: 'GCG7' }],
    MGC: [{ id: 11, name: 'MGCG7' }],
    NQ: [{ id: 20, name: 'NQH7' }],
    MNQ: [{ id: 21, name: 'MNQH7' }],
  };
  const fetchImpl = async (url) => ({
    status: 200,
    json: async () => contracts[new URL(url).searchParams.get('t')],
  });
  const feed = createAccountFeed({
    accessToken: 'access', mdAccessToken: 'md-token', environment: 'live', name: 'trader', hasMarketData: true,
  }, { fetchImpl, socketFactory: Socket });
  await feed.start();
  assert.equal(socket.url, 'wss://md.tradovateapi.com/v1/websocket');
  socket.onmessage({ data: 'o' });
  socket.onmessage({ data: 'h' });
  assert.equal(socket.sent[0], 'authorize\n1\n\nmd-token');
  assert.equal(socket.sent[1], '[]');
  socket.onmessage({ data: 'a[{"s":200,"i":1}]' });
  const subscribed = socket.sent.filter((line) => line.startsWith('md/subscribeQuote')).join('\n');
  assert.match(subscribed, /GCG7/);
  assert.match(subscribed, /NQH7/);
  assert.equal(/place_order|order\/place/i.test(socket.sent.join('\n')), false);
  socket.onmessage({ data: 'a[{"e":"md","d":{"quotes":[{"contractId":10,"entries":{"Bid":{"price":4380.1},"Offer":{"price":4380.3},"Trade":{"price":4380.2}}},{"contractId":20,"entries":{"Trade":{"price":21440}}}]}}]' });
  const books = readAccountBooks();
  assert.equal(books.linked, true);
  assert.equal(books.books.gold.symbol, 'GCG7');
  assert.equal(books.books.gold.last, 4380.2);
  assert.equal(books.books.gold.bid, 4380.1);
  assert.equal(books.books.gold.ask, 4380.3);
  assert.equal(books.books.nasdaq.last, 21440);
  assert.equal(books.books.gold.delayed, false);
  feed.stop();
  stopAccountFeed();
});
