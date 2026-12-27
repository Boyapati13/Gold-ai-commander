// Official USD release schedules. These are scheduled times, not consensus or released values.
const SOURCES = [
  { id: 'BLS', url: 'https://www.bls.gov/schedule/news_release/bls.ics', homepage: 'https://www.bls.gov/schedule/', format: 'ics' },
  { id: 'BEA', url: 'https://www.bea.gov/news/schedule/ics/online-calendar-subscription.ics', homepage: 'https://www.bea.gov/news/schedule', format: 'ics' },
  { id: 'Federal Reserve', url: 'https://www.federalreserve.gov/json/calendar.json', homepage: 'https://www.federalreserve.gov/newsevents/calendar.htm', format: 'fed' },
];
const TTL = 15 * 60_000;
let cached = null;
let cachedAll = null;
let pending = null;

const eastern = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit',
  minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

// Convert an explicitly Eastern local time to UTC using the IANA zone (including DST).
export function easternToUtc(year, month, day, hour, minute, second = 0) {
  const values = [year, month, day, hour, minute, second].map(Number);
  if (!values.every(Number.isInteger) || year < 2000 || month < 1 || month > 12 ||
      day < 1 || day > 31 || hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59) return null;
  const target = Date.UTC(year, month - 1, day, hour, minute, second);
  if (new Date(target).getUTCDate() !== day) return null;
  let candidate = target;
  for (let i = 0; i < 3; i++) {
    const parts = Object.fromEntries(eastern.formatToParts(new Date(candidate)).map(p => [p.type, p.value]));
    const shown = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
    if (shown === target) return new Date(candidate).toISOString();
    candidate += target - shown;
  }
  return null; // Reject nonexistent local times during DST changes.
}

function classify(title, source) {
  if (source === 'BLS') {
    if (/Employment Situation|Nonfarm Payroll/i.test(title)) return 'NFP / jobs';
    if (/Consumer Price Index/i.test(title)) return 'CPI inflation';
    if (/Producer Price Index/i.test(title)) return 'PPI inflation';
    if (/Job Openings and Labor Turnover/i.test(title)) return 'JOLTS';
    if (/Employment Cost Index/i.test(title)) return 'Employment costs';
  }
  if (source === 'BEA') {
    if (/Personal Income and Outlays|Personal Consumption Expenditures/i.test(title)) return 'PCE inflation';
    if (/Gross Domestic Product|\bGDP\b/i.test(title) && !/by State|by Industry|by County|by Metropolitan|Regional/i.test(title)) return 'US GDP';
  }
  if (source === 'Federal Reserve') {
    if (/FOMC.*(Meeting|Statement|Minutes|Press Conference)|Minutes.*FOMC/i.test(title)) return 'FOMC';
    if (/Beige Book/i.test(title)) return 'Beige Book';
  }
  return null;
}

function clean(s) {
  return String(s || '').replace(/\\[nN]/g, ' ').replace(/\\([,;\\])/g, '$1')
    .replace(/&amp;/g, '&').replace(/&#39;|&apos;/g, "'").replace(/&quot;/g, '"').trim();
}

function event(source, title, time) {
  const category = classify(title, source.id);
  if (!category || !time || !Number.isFinite(Date.parse(time))) return null;
  return { id: source.id + ':' + category + ':' + time + ':' + title, title, category,
    time, source: source.id, url: source.homepage };
}

export function parseIcs(text, source) {
  if (!/BEGIN:VCALENDAR/i.test(text) || !/END:VCALENDAR/i.test(text)) throw new Error('Invalid iCalendar response');
  const output = [];
  for (const block of text.replace(/\r?\n[ \t]/g, '').matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)) {
    const lines = block[1].split(/\r?\n/);
    const summary = lines.find(l => /^SUMMARY(?:;[^:]*)?:/.test(l));
    const start = lines.find(l => /^DTSTART(?:;[^:]*)?:/.test(l));
    if (!start || !summary || lines.some(l => /^STATUS:CANCELLED/i.test(l))) continue;
    const title = clean(summary.slice(summary.indexOf(':') + 1));
    const [property, value] = [start.slice(0, start.indexOf(':')), start.slice(start.indexOf(':') + 1)];
    const m = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/.exec(value.trim());
    if (!m) continue; // all-day events are not actionable countdowns
    const [year, month, day, hour, minute, second] = m.slice(1, 7).map(v => Number(v || 0));
    let time;
    if (m[7]) {
      const ms = Date.UTC(year, month - 1, day, hour, minute, second);
      if (new Date(ms).getUTCDate() !== day || hour > 23 || minute > 59 || second > 59) continue;
      time = new Date(ms).toISOString();
    } else {
      const tzid = /TZID="?([^;"]+)/i.exec(property)?.[1];
      if (tzid && !/^(?:America\/New_York|US\/Eastern|US-Eastern|Eastern(?:[- ]Standard[- ]Time)?|EST5EDT)$/i.test(tzid)) continue;
      // Agency calendars use Eastern time unless the datetime has an explicit UTC marker.
      time = easternToUtc(year, month, day, hour, minute, second);
    }
    const parsed = event(source, title, time);
    if (parsed) output.push(parsed);
  }
  return output;
}

export function parseFed(raw, source) {
  if (!Array.isArray(raw?.events)) throw new Error('Invalid Federal Reserve calendar response');
  const output = [];
  for (const row of raw.events) {
    const title = clean(row.title);
    if (!classify(title, source.id) || !/^\d{4}-\d{2}$/.test(row.month || '')) continue;
    const m = /^(\d{1,2}):(\d{2})\s*([ap])\.?m\.?$/i.exec(String(row.time || '').trim());
    if (!m || +m[1] < 1 || +m[1] > 12) continue;
    const [year, month] = row.month.split('-').map(Number);
    const hour = +m[1] % 12 + (m[3].toLowerCase() === 'p' ? 12 : 0);
    for (const day of String(row.days || '').split(',').map(d => d.trim()).filter(d => /^\d{1,2}$/.test(d))) {
      const parsed = event(source, title, easternToUtc(year, month, +day, hour, +m[2]));
      if (parsed) output.push(parsed);
    }
  }
  return output;
}

export function upcomingEvents(events, now = Date.now()) {
  const seen = new Set();
  return [...events].sort((a, b) => Date.parse(a.time) - Date.parse(b.time)).filter(e => {
    const t = Date.parse(e.time);
    if (t < now - 15 * 60_000 || t > now + 30 * 86400_000 || seen.has(e.id)) return false;
    seen.add(e.id);
    return true;
  });
}

export function recentReleasedEvents(events, lookbackDays = 30, now = Date.now()) {
  const seen = new Set();
  const minTime = now - lookbackDays * 86400_000;
  const maxTime = now - 5 * 60_000;
  return [...events]
    .sort((a, b) => Date.parse(b.time) - Date.parse(a.time))
    .filter(e => {
      const t = Date.parse(e.time);
      if (!Number.isFinite(t) || t < minTime || t > maxTime || seen.has(e.id)) return false;
      seen.add(e.id);
      return true;
    });
}

export async function fetchEconomicCalendar(force = false) {
  const now = Date.now();
  if (!force && cached && now - Date.parse(cached.updatedAt) < TTL) return cached;
  if (pending) return pending;
  pending = (async () => {
    const responses = await Promise.all(SOURCES.map(async source => {
      try {
        const response = await fetch(source.url, { signal: AbortSignal.timeout(10_000) });
        if (!response.ok) throw new Error('HTTP ' + response.status);
        const body = await response.text();
        const events = source.format === 'fed' ? parseFed(JSON.parse(body.replace(/^\uFEFF/, '')), source) : parseIcs(body, source);
        if (!events.length) throw new Error('No recognized scheduled releases in source');
        return { source: source.id, url: source.homepage, ok: true, events };
      } catch {
        return { source: source.id, url: source.homepage, ok: false, events: [] };
      }
    }));
    const updatedAt = new Date().toISOString();
    const sources = responses.map(({ source, url, ok }) => ({ source, url, ok }));
    const allEvents = responses.flatMap(r => r.events);
    cachedAll = { updatedAt, sources, allEvents };
    cached = {
      updatedAt,
      sources,
      events: upcomingEvents(allEvents),
    };
    return cached;
  })();
  try { return await pending; } finally { pending = null; }
}

export async function fetchRecentEconomicReleases(lookbackDays = 30, force = false) {
  const cal = await fetchEconomicCalendar(force);
  const allEvents = cachedAll?.allEvents || cal.events;
  return {
    updatedAt: cal.updatedAt,
    sources: cal.sources,
    events: recentReleasedEvents(allEvents, lookbackDays),
  };
}

export function formatMaltaTime(time) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Malta', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(time));
}

export function formatChicagoSession(time) {
  return new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    month: 'short',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
    timeZoneName: 'short',
  }).format(new Date(time));
}
