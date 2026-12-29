import { runMultiTimeframeScanner } from './signalEngine.js';
import { fetchEconomicCalendar, formatMaltaTime } from './economicCalendar.js';
import { collectConfirmedAlerts } from './utils/confirmedAlerts.js';

export function startAlertMonitor(env = process.env) {
  const token = env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId = env.TELEGRAM_CHAT_ID?.trim();
  if (!token || !chatId) return null;
  let stopped = false;
  let timer;
  let state = {};
  const sent = new Map();
  const interval = Math.max(30_000, Math.min(300_000, Number(env.ALERT_POLL_MS) || 60_000));

  async function send(id, text) {
    if (sent.has(id)) return;
    const response = await fetch('https://api.telegram.org/bot' + token + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok || !(await response.json()).ok) throw new Error('Telegram delivery failed');
    sent.set(id, Date.now());
  }

  async function tick() {
    try {
      const now = Date.now();
      for (const [id, at] of sent) if (now - at > 48 * 3600_000) sent.delete(id);
      // Calendar and signals fail independently; a calendar outage cannot hide feed status.
      const [scan, calendar] = await Promise.allSettled([runMultiTimeframeScanner(), fetchEconomicCalendar()]);
      if (calendar.status === 'fulfilled') {
        for (const event of calendar.value.events) {
          const until = Date.parse(event.time) - Date.now();
          if (until >= 0 && until <= 15 * 60_000) {
            try {
              await send('news:' + event.id, 'USD NEWS WATCH — ' + event.category + '\n' +
                event.title + '\n' + formatMaltaTime(event.time) + ' (Malta)\nSource: ' + event.source +
                '\nScheduled event only; no direction predicted. Check actual release and broker spread.');
            } catch { console.warn('Gold monitor: news notification failed (will retry while upcoming)'); }
          }
        }
      }
      if (scan.status === 'fulfilled') {
        const batch = collectConfirmedAlerts(scan.value, state, 70, Date.now(), calendar.status === 'fulfilled' ? calendar.value : null);
        const nextState = { ...batch.state };
        for (const alert of batch.alerts) {
          try {
            const officialCalendar = calendar.status === 'fulfilled' && calendar.value.sources.every(s => s.ok);
            const nearNews = calendar.status === 'fulfilled' && calendar.value.events.some(e => Math.abs(Date.parse(e.time) - Date.now()) <= 15 * 60_000);
            const note = (!officialCalendar ? '\nEconomic calendar incomplete; verify news manually.' : '') + (nearNews ? '\nHigh-impact USD release within 15 minutes; expect volatility and verify the release.' : '');
            await send(alert.id, alert.message + note);
          } catch {
            // Keep the previous state for this timeframe so a transient send failure can retry.
            const key = alert.signal.asset + ':' + alert.signal.intervalKey;
            nextState[key] = state[key] || 'HOLD';
            console.warn('Gold monitor: signal notification failed');
          }
        }
        state = nextState;
      } else {
        console.warn('Gold monitor: market scan unavailable; no trade alerts sent');
      }
    } catch {
      console.warn('Gold monitor: polling failed; will retry');
    } finally {
      if (!stopped) timer = setTimeout(tick, interval);
    }
  }

  void tick();
  return () => { stopped = true; clearTimeout(timer); };
}

