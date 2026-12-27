import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { analyzeAssetSignal, runMultiTimeframeScanner } from './signalEngine.js';
import { runBacktestComparison } from './backtestEngine.js';
import { fetchGoldNewsAlerts } from './newsEngine.js';
import { fetchEconomicCalendar } from './economicCalendar.js';
import { startAlertMonitor } from './alertMonitor.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '2mb' }));
const port = process.env.PORT || 3000;

// Public readiness metadata only: never expose credentials or account data.
app.get('/api/broker/ninjatrader/status', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const environment = process.env.NINJATRADER_ENV === 'live' ? 'live' : 'demo';
  res.json({
    provider: 'NinjaTrader',
    environment,
    endpoint: environment === 'live' ? 'https://mcp-live.tradovateapi.com/mcp' : 'https://mcp-demo.tradovateapi.com/mcp',
    connected: false,
    oauthImplemented: false,
    executionEnabled: false,
    status: 'authorization-not-implemented'
  });
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true });
});

app.get('/api/signals/live', async (req, res) => {
  const interval = typeof req.query.interval === 'string' ? req.query.interval : '15m';
  if (!['5m', '15m', '1h', '4h', '1d'].includes(interval)) return res.status(400).json({ error: 'Unsupported interval' });
  try {
    const signal = await analyzeAssetSignal('XAUUSD', interval);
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
    const interval = typeof req.query.interval === 'string' ? req.query.interval : '4h';
    const bars = Number(req.query.bars) || 1500;
    const rrTarget = Number(req.query.rrTarget) || 2.5;
    const feeRaw = req.query.feePct;
    const feePctRoundTrip = feeRaw !== undefined ? Number(feeRaw) : undefined;
    const allowShorts = req.query.allowShorts !== 'false';
    const riskPerTradePct = Math.max(0.25, Math.min(3.0, Number(req.query.riskPct) || 1.0));

    const data = await runBacktestComparison({
      asset: 'XAUUSD',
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
