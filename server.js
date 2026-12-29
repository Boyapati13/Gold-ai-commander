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
  getNinjaTraderConfig,
  getRedirectUri,
  isAllowedRequestOrigin,
  refreshNinjaTraderSessionIfNeeded,
  renderNinjaTraderCallbackHtml,
  saveNinjaTraderSession,
} from './research/ninjatrader-oauth.js';
import { readMassiveConfig, authorizedMassiveFeed, createMassiveFeed } from './research/massive-futures.js';
import { readTauricConfig, authorizedTauric, createTauricResearch } from './research/tauric-research.js';
import { buildGoldIntelligence } from './research/gold-intelligence.js';
import { readTradingAgentsReport } from './research/tradingagents-report.js';
import { startTauricCapture } from './research/tauric-capture.js';
import { validForecast, forecastFresh } from './utils/timesfmValidation.js';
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
const massiveConfig = readMassiveConfig();
const massiveFeed = massiveConfig ? createMassiveFeed(massiveConfig) : null;
const massiveOrigin = process.env.MASSIVE_APP_ORIGIN || '';
function allowMarketFeedOrigin(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Origin');
  const origin = req.headers.origin;
  if (origin && origin !== `${req.protocol}://${req.get('host')}`) {
    if (!massiveOrigin || origin !== massiveOrigin) return res.sendStatus(403);
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization');
  }
  next();
}
app.options('/api/market-feed', allowMarketFeedOrigin, (_req, res) => res.sendStatus(204));
app.get('/api/market-feed', allowMarketFeedOrigin, async (req, res) => {
  if (!massiveFeed) return res.status(503).json({status:'not-configured'});
  if (!authorizedMassiveFeed(req.headers.authorization, massiveConfig)) return res.status(401).json({status:'not-authorized'});
  try {
    return res.json(await massiveFeed());
  } catch {
    return res.status(502).json({status:'unavailable'});
  }
});

// Private research only; neither Tauric nor its forecasts are broker quotes.
const tauricConfig = readTauricConfig();
const tauricResearch = tauricConfig ? createTauricResearch(tauricConfig) : null;
let tauricCapture=null;
if(tauricResearch && process.env.TAURIC_CAPTURE_DIRECTORY) {
  try { tauricCapture=startTauricCapture(tauricResearch,process.env.TAURIC_CAPTURE_DIRECTORY); }
  catch { /* Invalid private storage is not exposed as backend details. */ }
}
function tauricOrigin(req, res, next) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Vary', 'Origin');
  const origin=req.headers.origin;
  if(origin && origin !== `${req.protocol}://${req.get('host')}`) {
    if(!tauricConfig?.origin || origin!==tauricConfig.origin) return res.sendStatus(403);
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Methods','GET, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Authorization');
  }
  next();
}
app.options('/api/research/tauric',tauricOrigin,(_req,res)=>res.sendStatus(204));
app.get('/api/research/tauric',tauricOrigin,async(req,res)=>{
  if(!tauricResearch)return res.status(503).json({status:'not-configured'});
  if(!authorizedTauric(req.headers.authorization,tauricConfig))return res.status(401).json({status:'not-authorized'});
  const interval=req.query.interval||'15m';
  if(!['15m','1h'].includes(interval))return res.status(400).json({status:'invalid-interval'});
  try {
    const [research,calendar]=await Promise.all([tauricResearch(interval),fetchEconomicCalendar().catch(()=>null)]);
    // Optional private Python worker output, never a public feed and never trade-eligible.
    let forecast=null;
    if(process.env.TAURIC_FORECAST_FILE && research.bars.length) {
      try {
        const filename=process.env.TAURIC_FORECAST_FILE;
        const stat=await fs.promises.stat(filename);
        if(!stat.isFile()||stat.size>1_000_000)throw new Error('Invalid forecast file');
        const result=JSON.parse(await fs.promises.readFile(filename,'utf8'));
        const frame=result.timeframes?.[interval],last=research.bars.at(-1);
        if(validForecast(result,'TAURIC_RESEARCH')&&frame&&forecastFresh(result,frame)&&!research.quote.stale&&frame.contract===last.contract&&Date.parse(frame.lastCandleTime)===last.closeTime&&Math.abs(frame.lastClose-last.close)<0.02) {
          forecast={model:'TimesFM 2.5',updatedAt:result.updatedAt,lastCandleTime:frame.lastCandleTime,horizonBars:frame.horizonBars,bias:frame.bias,targetPrice:frame.targetPrice,targetQ10:frame.targetQ10,targetQ90:frame.targetQ90};
        }
      } catch { /* Missing, old, mismatched or invalid research output is withheld. */ }
    }
    const intelligence=buildGoldIntelligence(research,forecast,calendar);
    const agentReport=await readTradingAgentsReport(process.env.TAURIC_AGENT_REPORT_FILE);
    return res.json({...research,forecast,intelligence,agentReport,capture:tauricCapture?.getStatus()??{status:'not-activated',lastCapture:null,features:0}});
  } catch {return res.status(502).json({status:'unavailable'});}
});

// Public readiness + active OAuth session status (never expose tokens or secrets).
app.get('/api/broker/ninjatrader/status', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const sid = req.cookies?.[NT_SESSION_COOKIE];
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
  if (!isAllowedRequestOrigin(req.headers.origin)) return res.status(403).json({error:'Forbidden origin'});
  const environment = req.body?.environment;
  if (!['demo','live'].includes(environment)) return res.status(400).json({error:'Choose Demo or Live explicitly'});
  const now=Date.now();
  for(const [key,value] of ntAuthAttempts)if(value.until<=now)ntAuthAttempts.delete(key);
  const ip=req.ip||'unknown';
  const recent=ntAuthAttempts.get(ip)||{count:0,until:now+60000};
  if(recent.count>=5||ntAuthAttempts.size>=10000)return res.status(429).json({error:'Too many authorization requests; retry in one minute.'});
  ntAuthAttempts.set(ip,{count:recent.count+1,until:recent.until});
  try {
    const result = await beginNinjaTraderOAuth(environment);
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
    res.cookie(NT_SESSION_COOKIE, sessionId, {
      ...NT_SESSION_COOKIE_OPTS,
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
    return res.type('html').send(renderNinjaTraderCallbackHtml(true));
  } catch (error) {
    console.warn('NinjaTrader OAuth callback or read-only verification failed.');
    return res
      .status(500)
      .type('html')
      .send(renderNinjaTraderCallbackHtml(false, 'NinjaTrader authorization or market-data verification failed. Approve Market Data and View Contracts read access and retry.'));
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

app.listen(port, process.env.HOST || (massiveConfig || tauricConfig ? '127.0.0.1' : '0.0.0.0'), () => {
  const stopMonitor = startAlertMonitor();
  if (stopMonitor) console.log('Optional Telegram signal/news monitor enabled');
  console.log(`Aurum Gold Desk server running on port ${port}`);
});

