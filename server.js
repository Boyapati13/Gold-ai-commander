import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  analyzeAssetSignal,
  analyzeGoldFuturesSignal,
  runFuturesScanner,
  runMultiTimeframeScanner,
} from './signalEngine.js';
import { runBacktestComparison } from './backtestEngine.js';
import { fetchGoldNewsAlerts } from './newsEngine.js';
import { fetchEconomicCalendar } from './economicCalendar.js';
import { startAlertMonitor } from './alertMonitor.js';
import {
  NT_SESSION_COOKIE,
  NT_STATE_COOKIE,
  consumeNinjaTraderOAuthState,
  beginNinjaTraderOAuth,
  finishNinjaTraderOAuth,
  verifyNinjaTraderConnection,
  deleteNinjaTraderSession,
  fetchNinjaTraderGoldFeed,
  fetchNinjaTraderLiveBooks,
  consumeMobileHandoff,
  issueMobileHandoff,
  getNinjaTraderConfig,
  getNinjaTraderSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  refreshNinjaTraderSessionIfNeeded,
  rememberDesktopFeed,
  currentDesktopFeedId,
  renderNinjaTraderCallbackHtml,
  saveNinjaTraderSession,
} from './research/ninjatrader-oauth.js';
import { readMassiveConfig, authorizedMassiveFeed, createMassiveFeed } from './research/massive-futures.js';
import {readDesktopConfig,createDesktopFeed} from './research/ninjatrader-desktop.js';
import { computeNewsStrategyStudy } from './research/news-strategy.js';
import { computeLiveGoldEventReactions } from './research/event-reactions.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '2mb' }));
app.use(cookieParser());
const port = process.env.PORT || 3000;

const NT_SESSION_COOKIE_OPTS = {
  httpOnly: true,
  secure: new URL(getRedirectUri()).protocol === 'https:',
  sameSite: 'lax',
  path: '/',
};

const NT_STATE_COOKIE_OPTS = {
  httpOnly: true,
  secure: NT_SESSION_COOKIE_OPTS.secure,
  sameSite: 'lax',
  path: '/auth/ninjatrader/callback',
};

// Private, read-only exchange data. Never proxy licensed market data without authentication.
const desktopConfig=readDesktopConfig();
const massiveConfig = readMassiveConfig();
if(desktopConfig&&massiveConfig)throw Error('Choose exactly one private market feed.');
const desktopFeed=desktopConfig?createDesktopFeed(desktopConfig):null;
const massiveFeed = massiveConfig ? createMassiveFeed(massiveConfig) : null;
const massiveOrigin = process.env.MASSIVE_APP_ORIGIN || '';
function allowMarketFeedOrigin(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (origin && origin !== `${req.protocol}://${req.get('host')}`) {
    if (origin!==massiveOrigin && !(desktopConfig&&origin==='https://localhost')) return res.sendStatus(403);
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
  }
  next();
}
app.options('/api/market-feed', allowMarketFeedOrigin, (_req, res) => res.sendStatus(204));
app.get('/api/market-feed', allowMarketFeedOrigin, async (req, res) => {
  if (!desktopFeed&&!massiveFeed) return res.status(503).json({status:'not-configured'});
  if (!authorizedMassiveFeed(req.headers.authorization, desktopConfig??massiveConfig)) return res.status(401).json({status:'not-authorized'});
  try {
    return res.json(await (desktopFeed??massiveFeed)());
  } catch {
    return res.status(502).json({status:'unavailable'});
  }
});

app.use('/api/broker/ninjatrader', (req, res, next) => {
  if (req.headers.origin === 'https://localhost') {
    res.setHeader('Access-Control-Allow-Origin', 'https://localhost');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

function brokerSessionId(req) {
  const header = req.headers.authorization;
  if (typeof header === 'string' && header.startsWith('Bearer ')) {
    const token = header.slice(7).trim();
    if (/^[a-f0-9]{64}$/.test(token)) return token;
  }
  return req.cookies?.[NT_SESSION_COOKIE];
}

// Public readiness + active OAuth session status (never expose tokens or secrets).
app.get('/api/broker/ninjatrader/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = brokerSessionId(req);
  const session = await refreshNinjaTraderSessionIfNeeded(sid);
  const cfg = getNinjaTraderConfig(session?.environment || req.query.env);
  const oauthConfigured = true;
  const connected = Boolean(session && (session.tokenExpiresAt>Date.now() || session.oauth?.tokens?.refresh_token));
  const status = connected ? 'connected' : 'ready-to-connect';

  res.json({
    provider: 'NinjaTrader',
    environment: cfg.environment,
    endpoint: cfg.mcpEndpoint,
    callbackUrl: getRedirectUri(),
    connected,
    oauthImplemented: true,
    oauthConfigured,
    executionEnabled: false,
    status,
  });
});

const ntAuthAttempts=new Map();
app.post('/api/broker/ninjatrader/auth/url', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!isAllowedRequestOrigin(req.headers.origin) && req.headers.origin !== 'https://localhost') return res.status(403).json({error:'Forbidden origin'});
  const environment = req.body?.environment;
  if (!['demo','live'].includes(environment)) return res.status(400).json({error:'Choose Demo or Live explicitly'});
  const now=Date.now();
  for(const [key,value] of ntAuthAttempts)if(value.until<=now)ntAuthAttempts.delete(key);
  const ip=req.ip||'unknown';
  const recent=ntAuthAttempts.get(ip)||{count:0,until:now+60000};
  if(recent.count>=5||ntAuthAttempts.size>=10000)return res.status(429).json({error:'Too many authorization requests; retry in one minute.'});
  ntAuthAttempts.set(ip,{count:recent.count+1,until:recent.until});
  try {
    const result = await beginNinjaTraderOAuth(environment, fetch, {client: req.body?.client === 'apk' ? 'apk' : 'web'});
    res.cookie(NT_STATE_COOKIE,result.nonce,{...NT_STATE_COOKIE_OPTS,maxAge:10*60*1000});
    return res.json({url:result.url,environment:result.environment,callbackUrl:result.callbackUrl});
  } catch {
    return res.status(502).json({error:'NinjaTrader MCP discovery or client registration failed. Check host APP_URL and retry.'});
  }
});

app.get(['/auth/ninjatrader/callback', '/auth/ninjatrader/callback/'], async (req, res) => {
  res.setHeader('Cache-Control','no-store');
  res.setHeader('Referrer-Policy','no-referrer');
  const errParam = typeof req.query.error === 'string' ? req.query.error : undefined;
  const code = typeof req.query.code === 'string' ? req.query.code : undefined;
  const state = typeof req.query.state === 'string' ? req.query.state : undefined;
  const stateNonce = req.cookies?.[NT_STATE_COOKIE];

  res.clearCookie(NT_STATE_COOKIE, NT_STATE_COOKIE_OPTS);

  const pending = consumeNinjaTraderOAuthState(state, stateNonce);
  if (errParam || !code || !pending) {
    return res
      .status(400)
      .type('html')
      .send(renderNinjaTraderCallbackHtml(false, errParam ? 'NinjaTrader authorization was declined or interrupted' : 'Invalid or expired NinjaTrader OAuth state'));
  }

  try {
    const issuer = typeof req.query.iss === 'string' ? req.query.iss : null;
    if(issuer && issuer !== getNinjaTraderConfig(pending.environment).issuer) throw new Error('OAuth issuer mismatch');
    const payload = await finishNinjaTraderOAuth(pending,code);
    await verifyNinjaTraderConnection(payload.accessToken,pending.environment);
    const sessionId=crypto.randomBytes(32).toString('hex');
    deleteNinjaTraderSession(req.cookies?.[NT_SESSION_COOKIE]);
    saveNinjaTraderSession(sessionId,payload);
    rememberDesktopFeed(sessionId);
    const handoff = pending.mobile ? issueMobileHandoff(sessionId) : null;
    if (!handoff) {
      res.cookie(NT_SESSION_COOKIE, sessionId, {
        ...NT_SESSION_COOKIE_OPTS,
        maxAge: 7 * 24 * 60 * 60 * 1000,
      });
    }
    return res.type('html').send(renderNinjaTraderCallbackHtml(true, undefined, handoff));
  } catch (error) {
    console.warn('NinjaTrader OAuth callback or read-only verification failed.');
    return res
      .status(500)
      .type('html')
      .send(renderNinjaTraderCallbackHtml(false, 'NinjaTrader authorization or market-data verification failed. Approve Market Data and View Contracts read access and retry.'));
  }
});

app.get('/auth/ninjatrader/start', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const environment = req.query.env === 'live' || req.query.env === 'demo' ? req.query.env : '';
  if (!environment) return res.status(400).type('text').send('Choose demo or live.');
  try {
    const result = await beginNinjaTraderOAuth(environment, fetch, {client: 'web'});
    res.cookie(NT_STATE_COOKIE, result.nonce, {...NT_STATE_COOKIE_OPTS, maxAge: 10 * 60 * 1000});
    return res.redirect(result.url);
  } catch {
    return res.status(502).type('text').send('NinjaTrader sign-in could not start. Check the desk server and retry.');
  }
});

app.post('/api/broker/ninjatrader/handoff', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = consumeMobileHandoff(req.body?.code);
  if (!sid || !getNinjaTraderSession(sid)) return res.status(401).json({error: 'Sign-in expired. Connect again.'});
  return res.json({token: sid});
});

app.post('/api/broker/ninjatrader/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin) && req.headers.origin !== 'https://localhost') {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  const sid = brokerSessionId(req);
  deleteNinjaTraderSession(sid);
  res.clearCookie(NT_SESSION_COOKIE, NT_SESSION_COOKIE_OPTS);
  return res.json({ ok: true });
});

app.options('/api/mobile/books', (_req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Accept');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.sendStatus(204);
});
app.get('/api/mobile/books', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Headers', 'Authorization, Accept');
  const expected = process.env.MOBILE_FEED_TOKEN || '';
  const header = typeof req.headers.authorization === 'string' ? req.headers.authorization : '';
  const cookieId = req.cookies?.[NT_SESSION_COOKIE];
  const bearerOk = Boolean(expected) && header === `Bearer ${expected}`;
  const sid = bearerOk ? currentDesktopFeedId() : (cookieId && getNinjaTraderSession(cookieId) ? cookieId : null);
  if (!sid) {
    const error = bearerOk ? 'The desk has no desktop sign-in yet.' : 'The desk has no desktop sign-in yet.';
    return res.status(401).json({ linked: false, books: { gold: null, nasdaq: null }, error });
  }
  const session = await refreshNinjaTraderSessionIfNeeded(sid);
  if (!session?.accessToken) return res.status(401).json({ linked: false, books: { gold: null, nasdaq: null }, error: 'The desktop sign-in expired.' });
  try {
    return res.json(await fetchNinjaTraderLiveBooks(session.accessToken, session.environment));
  } catch {
    return res.status(502).json({ linked: false, books: { gold: null, nasdaq: null }, error: 'The desk could not read the live quotes.' });
  }
});

app.get('/api/broker/ninjatrader/books', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const session = await refreshNinjaTraderSessionIfNeeded(brokerSessionId(req));
  if (!session?.accessToken) return res.status(401).json({ linked: false, books: { gold: null, nasdaq: null } });
  try {
    return res.json(await fetchNinjaTraderLiveBooks(session.accessToken, session.environment));
  } catch {
    return res.status(502).json({ linked: false, error: 'Live contract quotes are unavailable. Reconnect and allow Market Data.' });
  }
});

app.get('/api/broker/ninjatrader/gold', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = brokerSessionId(req);
  const session = await refreshNinjaTraderSessionIfNeeded(sid);
  if (!session?.accessToken) {
    return res.status(401).json({
      connected: false,
      error: 'NinjaTrader MCP session is not connected.',
    });
  }
  const interval = typeof req.query.interval === 'string' ? req.query.interval : '15m';
  if (!['5m', '15m', '1h', '4h', '1d'].includes(interval)) {
    return res.status(400).json({ error: 'Unsupported interval' });
  }
  try {
    const feed = await fetchNinjaTraderGoldFeed(session.accessToken, session.environment, interval);
    return res.json({ connected: true, ...feed });
  } catch (error) {
    return res.status(502).json({
      connected: true,
      error: 'NinjaTrader market data unavailable. Verify read permissions, market-data subscription and reconnect if needed.',
    });
  }
});

app.get('/api/futures/gold', async (req, res) => {
  const interval = typeof req.query.interval === 'string' ? req.query.interval : '15m';
  if (!['5m', '15m', '1h', '4h', '1d'].includes(interval)) {
    return res.status(400).json({ error: 'Unsupported interval' });
  }
  try {
    const signal = await analyzeGoldFuturesSignal(interval);
    return res.json(signal);
  } catch (error) {
    return res.status(502).json({ error: error?.message || 'Unable to fetch live COMEX Gold Futures data.' });
  }
});

app.get('/api/futures/scanner', async (req, res) => {
  try {
    const data = await runFuturesScanner();
    return res.json(data);
  } catch (error) {
    return res.status(502).json({ error: error?.message || 'Unable to scan COMEX Gold Futures.' });
  }
});

app.get('/api/futures/news-strategy', async (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  try { return res.json(await computeNewsStrategyStudy()); }
  catch { return res.status(502).json({error:'Gold news strategy history unavailable. No substitute data.'}); }
});

app.get('/api/futures/event-reactions', async (req, res) => {
  const daysRaw = Number(req.query.lookbackDays);
  const lookbackDays = Number.isFinite(daysRaw) ? Math.max(1, Math.min(60, Math.round(daysRaw))) : 30;
  try {
    const data = await computeLiveGoldEventReactions(lookbackDays);
    return res.json(data);
  } catch (error) {
    return res.status(502).json({ error: error?.message || 'Unable to compute gold event reaction study.' });
  }
});

app.get(['/api/app/version', '/version.json'], (req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Allow-Origin', '*');
  const versionFile = path.join(distDir, 'version.json');
  if (fs.existsSync(versionFile)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(versionFile, 'utf8'));
      return res.json(parsed);
    } catch {
      // fallback below
    }
  }
  return res.json({
    version: '1.0.0',
    versionCode: 1,
    commit: 'local',
    builtAt: null,
    apkUrl: 'https://github.com/Boyapati13/Gold-ai-commander/releases/latest/download/AurumGoldDesk.apk',
    manifestUrl: 'https://github.com/Boyapati13/Gold-ai-commander/releases/latest/download/update-manifest.json',
  });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/signals/live', async (req, res) => {
  if (req.query.asset !== undefined && req.query.asset !== 'GC=F' && req.query.asset !== 'NQ=F') return res.status(400).json({error:'Signals use COMEX GC=F and CME NQ=F only'});
  const interval = typeof req.query.interval === 'string' ? req.query.interval : '15m';
  if (!['5m', '15m', '1h', '4h', '1d'].includes(interval)) return res.status(400).json({ error: 'Unsupported interval' });
  const asset = req.query.asset === 'NQ=F' ? 'NQ=F' : 'GC=F';
  try {
    const signal = await analyzeAssetSignal(asset, interval);
    res.json(signal);
  } catch (error) {
    res.status(502).json({ error: error?.message || 'Unable to fetch live signal data.' });
  }
});

app.get('/api/signals/scanner', async (req, res) => {
  try {
    const data = await runMultiTimeframeScanner();
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: error?.message || 'Unable to run multi-timeframe scanner.' });
  }
});

app.get('/api/news/alerts', async (req, res) => {
  try {
    const force = req.query.force === '1' || req.query.force === 'true';
    const data = await fetchGoldNewsAlerts(force);
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: error?.message || 'Unable to fetch live Gold news alerts.' });
  }
});

app.get('/api/news/calendar', async (req, res) => {
  try {
    res.json(await fetchEconomicCalendar());
  } catch {
    res.status(502).json({ error: 'Economic calendar unavailable' });
  }
});

app.get('/api/signals/backtest', async (req, res) => {
  try {
    const market = req.query.market ?? 'GC_FUTURES';
    if (market !== 'GC_FUTURES') return res.status(400).json({ error: 'Unsupported market' });
    const interval = typeof req.query.interval === 'string' ? req.query.interval : '4h';
    if (!['5m', '15m', '1h', '4h', '1d'].includes(interval)) return res.status(400).json({ error: 'Unsupported interval' });
    const bars = Number(req.query.bars) || 1500;
    const rrTarget = Number(req.query.rrTarget) || 2.5;
    const feeRaw = req.query.feePct;
    const feePctRoundTrip = feeRaw !== undefined ? Number(feeRaw) : undefined;
    const allowShorts = req.query.allowShorts !== 'false';
    const riskPerTradePct = Math.max(0.25, Math.min(3.0, Number(req.query.riskPct) || 1.0));

    const data = await runBacktestComparison({
      market,
      interval,
      bars,
      rrTarget,
      feePctRoundTrip,
      allowShorts,
      riskPerTradePct,
    });
    res.json(data);
  } catch (error) {
    res.status(502).json({ error: error?.message || 'Unable to run strategy backtest.' });
  }
});

const distDir = path.join(__dirname, 'dist');
const distIndex = path.join(distDir, 'index.html');

app.get('/sw.js', (req, res, next) => {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Service-Worker-Allowed', '/');
  res.setHeader('Access-Control-Allow-Origin', '*');
  next();
});

app.get(['/manifest.json', '/manifest.webmanifest'], (req, res) => {
  const manifestJson = path.join(distDir, 'manifest.json');
  const manifestWeb = path.join(distDir, 'manifest.webmanifest');
  const target = fs.existsSync(manifestJson) ? manifestJson : manifestWeb;
  if (!fs.existsSync(target)) {
    return res.status(404).json({ error: 'Manifest not found.' });
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.type(
    req.path.endsWith('.webmanifest') ? 'application/manifest+json' : 'application/json'
  );
  return res.sendFile(target);
});

app.use(
  express.static(distDir, {
    index: false,
    setHeaders: (res, filePath) => {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      }
    },
  })
);

app.get('*', (req, res) => {
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ error: 'API route not found.' });
  }

  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');

  if (!fs.existsSync(distIndex)) {
    res.setHeader('Retry-After', '2');
    return res
      .status(503)
      .type('html')
      .send(
        `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta http-equiv="refresh" content="2" /><title>Rebuilding — Aurum Gold Desk</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0e12;color:#cbd5e1;font-family:system-ui,sans-serif;font-size:14px}</style></head><body><p>Updating build assets, refreshing automatically...</p></body></html>`
      );
  }

  return res.sendFile(distIndex, (err) => {
    if (!err || res.headersSent) return;
    res.setHeader('Retry-After', '2');
    res
      .status(503)
      .type('html')
      .send(
        `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8" /><meta http-equiv="refresh" content="2" /><title>Rebuilding — Aurum Gold Desk</title><style>body{margin:0;height:100vh;display:flex;align-items:center;justify-content:center;background:#0b0e12;color:#cbd5e1;font-family:system-ui,sans-serif;font-size:14px}</style></head><body><p>Updating build assets, refreshing automatically...</p></body></html>`
      );
  });
});

app.listen(port, desktopConfig?'127.0.0.1':process.env.HOST || (massiveConfig ? '127.0.0.1' : '0.0.0.0'), () => {
  const stopMonitor = startAlertMonitor();
  if (stopMonitor) console.log('Optional Telegram signal/news monitor enabled');
  console.log(`Aurum Gold Desk server running on port ${port}`);
});

