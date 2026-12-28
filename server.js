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
  createNinjaTraderOAuthState,
  deleteNinjaTraderSession,
  fetchNinjaTraderGoldFeed,
  getNinjaTraderConfig,
  getNinjaTraderSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  refreshNinjaTraderSessionIfNeeded,
  renderNinjaTraderCallbackHtml,
  saveNinjaTraderSession,
} from './research/ninjatrader-oauth.js';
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
  secure: true,
  sameSite: 'none',
  path: '/',
};

const NT_STATE_COOKIE_OPTS = {
  httpOnly: true,
  secure: true,
  sameSite: 'none',
  path: '/auth/ninjatrader/callback',
};

// Public readiness + active OAuth session status (never expose tokens or secrets).
app.get('/api/broker/ninjatrader/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = req.cookies?.[NT_SESSION_COOKIE];
  const session = getNinjaTraderSession(sid);
  const cfg = getNinjaTraderConfig(session?.environment || req.query.env);
  const oauthConfigured = Boolean(process.env['NINJATRADER_CLIENT_ID']);
  const connected = Boolean(session);
  const status = connected
    ? 'connected'
    : oauthConfigured
      ? 'ready-to-connect'
      : 'credentials-required';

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

app.get('/api/broker/ninjatrader/auth/url', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const clientId = process.env['NINJATRADER_CLIENT_ID'];
  const cfg = getNinjaTraderConfig(typeof req.query.env === 'string' ? req.query.env : undefined);
  const callbackUrl = getRedirectUri();
  if (!clientId) {
    return res.status(400).json({
      error: 'NINJATRADER_CLIENT_ID is not configured in Settings > Secrets.',
      callbackUrl,
    });
  }

  const { state, nonce, codeChallenge } = createNinjaTraderOAuthState(cfg.environment);
  res.cookie(NT_STATE_COOKIE, nonce, {
    ...NT_STATE_COOKIE_OPTS,
    maxAge: 10 * 60 * 1000,
  });

  const authUrl = new URL(cfg.authorizeEndpoint);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', callbackUrl);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('scope', 'openid');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');

  return res.json({
    url: authUrl.toString(),
    environment: cfg.environment,
    callbackUrl,
  });
});

app.get(['/auth/ninjatrader/callback', '/auth/ninjatrader/callback/'], async (req, res) => {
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
      .send(renderNinjaTraderCallbackHtml(false, errParam || 'Invalid or expired NinjaTrader OAuth state'));
  }

  try {
    const clientId = process.env['NINJATRADER_CLIENT_ID'] || '';
    const clientSecret = process.env['NINJATRADER_CLIENT_SECRET'] || '';
    const cfg = getNinjaTraderConfig(pending.environment);
    const body = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: getRedirectUri(),
      code_verifier: pending.codeVerifier,
    });
    const headers = {
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    };
    if (clientSecret) {
      headers['Authorization'] = `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
    }

    const tokenResp = await fetch(cfg.tokenEndpoint, { method: 'POST', headers, body });
    const tokenData = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenData?.access_token) {
      throw new Error(tokenData?.error_description || tokenData?.error || 'NinjaTrader token exchange failed');
    }

    const sessionId = crypto.randomBytes(32).toString('hex');
    const expiresSec = Number(tokenData.expires_in) || 3600;
    saveNinjaTraderSession(sessionId, {
      accessToken: tokenData.access_token,
      refreshToken: tokenData.refresh_token || null,
      tokenExpiresAt: Date.now() + expiresSec * 1000,
      environment: pending.environment,
    });

    res.cookie(NT_SESSION_COOKIE, sessionId, {
      ...NT_SESSION_COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return res.type('html').send(renderNinjaTraderCallbackHtml(true));
  } catch (error) {
    console.error('NinjaTrader OAuth callback error:', error);
    return res
      .status(500)
      .type('html')
      .send(renderNinjaTraderCallbackHtml(false, error?.message || 'NinjaTrader token exchange failed'));
  }
});

app.post('/api/broker/ninjatrader/logout', (req, res) => {
  if (!isAllowedRequestOrigin(req.headers.origin)) {
    return res.status(403).json({ error: 'Forbidden origin' });
  }
  const sid = req.cookies?.[NT_SESSION_COOKIE];
  deleteNinjaTraderSession(sid);
  res.clearCookie(NT_SESSION_COOKIE, NT_SESSION_COOKIE_OPTS);
  return res.json({ ok: true });
});

app.get('/api/broker/ninjatrader/gold', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = req.cookies?.[NT_SESSION_COOKIE];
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
      error: error?.message || 'Unable to query NinjaTrader MCP market data.',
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
  if (req.query.asset !== undefined && req.query.asset !== 'GC=F') return res.status(400).json({error:'Primary signals use COMEX GC=F only'});
  const interval = typeof req.query.interval === 'string' ? req.query.interval : '15m';
  if (!['5m', '15m', '1h', '4h', '1d'].includes(interval)) return res.status(400).json({ error: 'Unsupported interval' });
  try {
    const signal = await analyzeAssetSignal('GC=F', interval);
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
    if (!['GC_FUTURES', 'PAXG_PROXY'].includes(market)) return res.status(400).json({ error: 'Unsupported market' });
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

app.listen(port, '0.0.0.0', () => {
  const stopMonitor = startAlertMonitor();
  if (stopMonitor) console.log('Optional Telegram signal/news monitor enabled');
  console.log(`Aurum Gold Desk server running on port ${port}`);
});

