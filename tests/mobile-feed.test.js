import assert from 'node:assert/strict';
import test from 'node:test';
import { currentDesktopFeedId, deleteNinjaTraderSession, rememberDesktopFeed, saveNinjaTraderSession } from '../research/ninjatrader-oauth.js';

test('a desktop sign-in is the feed the phone can read', () => {
  saveNinjaTraderSession('desk-session', { accessToken: 'token', environment: 'live' });
  rememberDesktopFeed('desk-session');
  assert.equal(currentDesktopFeedId(), 'desk-session');
  deleteNinjaTraderSession('desk-session');
  assert.equal(currentDesktopFeedId(), null);
  rememberDesktopFeed('missing');
  assert.equal(currentDesktopFeedId(), null);
});
