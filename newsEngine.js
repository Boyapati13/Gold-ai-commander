// Real-time, AI-free Gold (XAU/USD) News Alert & BUY/SELL Catalyst Engine
// Uses live public RSS feeds (Google News, Yahoo Finance GC=F/DXY, Investing.com Geopolitics)

const NEWS_CACHE_TTL_MS = 90 * 1000; // 90 seconds
let newsCache = { ts: 0, data: null };
let gatewayCache = { ts: 0, data: null };

const FEEDS = [
  {
    id: 'gnews_gold',
    defaultSource: 'Google News',
    url: 'https://news.google.com/rss/search?q=(%22XAU/USD%22+OR+%22gold+price%22+OR+%22COMEX+gold%22+OR+%22spot+gold%22)+when:2d&hl=en-US&gl=US&ceid=US:en',
    kind: 'gold',
  },
  {
    id: 'gnews_macro',
    defaultSource: 'Google News',
    url: 'https://news.google.com/rss/search?q=(%22Federal+Reserve%22+OR+FOMC+OR+%22US+dollar%22+OR+%22Treasury+yields%22)+gold+when:2d&hl=en-US&gl=US&ceid=US:en',
    kind: 'macro',
  },
  {
    id: 'yahoo_gc',
    defaultSource: 'Yahoo Finance',
    url: 'https://feeds.finance.yahoo.com/rss/2.0/headline?s=GC=F,DX-Y.NYB&region=US&lang=en-US',
    kind: 'gold',
  },
  {
    id: 'investing_geo',
    defaultSource: 'Investing.com',
    url: 'https://www.investing.com/rss/news_11.rss',
    kind: 'geo',
  },
];

// Bullish (BUY XAU/USD) catalyst patterns
const BULLISH_RULES = [
  { term: 'rate cut', regex: /\brate cut(s)?\b|\bfed cut(s|ting)?\b|\bcuts? rates?\b/i, weight: 3, cat: 'Fed & Rates', high: true },
  { term: 'dovish', regex: /\bdovish\b/i, weight: 3, cat: 'Fed & Rates', high: true },
  { term: 'lower yields', regex: /\byields? (fall|falls|drop|drops|slide|slides|ease|eases|decline|declines|retreat|lower)\b|\blower (treasury )?yields?\b/i, weight: 2, cat: 'Fed & Rates', high: true },
  { term: 'weak dollar', regex: /\b(dollar|usd|greenback|dxy).{0,24}(falls?|slides?|drops?|weakens?|slips?|retreats?|winning streak.{0,12}ended|loses? steam)\b|\bweak(er|ening)? (us )?dollar\b/i, weight: 2, cat: 'USD / DXY', high: true },
  { term: 'cooling inflation', regex: /\binflation (cools?|slows?|eases?|drops?|falls?|softens?)\b|\b(cpi|pce).{0,18}(cools?|below|miss(es)?|soft)\b/i, weight: 3, cat: 'Fed & Rates', high: true },
  { term: 'geopolitical escalation', regex: /\b(airstrikes?|wave of strikes|strikes? on|missile(s)?|escalation|military threat|highest alert|war\b|attack(s|ed)? on|kills? .{0,20}commander|drone strike)\b/i, weight: 2, cat: 'Geopolitics', high: true },
  { term: 'sanctions / tariffs', regex: /\b(tariff(s)?|sanctions?|embargo|trade war|ban\b)\b/i, weight: 1, cat: 'Geopolitics', high: false },
  { term: 'safe-haven demand', regex: /\bsafe[- ]haven\b|\bcentral bank(s)? (buy|buying|adds?|demand|accumulat)\b|\betf inflow(s)?\b|\bpour\b.{0,18}\binto gold etf/i, weight: 2, cat: 'Macro / Flows', high: true },
  { term: 'bullish gold action', regex: /\bgold.{0,20}(rally|rallies|rebound(s|ing)?|surges?|jumps?|climbs?|soars?|record high|all-time high|breakout|bullish|may rebound)\b/i, weight: 2, cat: 'Price Action', high: false },
  { term: 'wall street bullish target', regex: /\b(goldman|ubs|jpmorgan|bofa|deutsche bank).{0,40}(rebound|rally|target|bullish|higher|record)\b/i, weight: 1, cat: 'Macro / Flows', high: false },
];

// Bearish (SELL XAU/USD) catalyst patterns
const BEARISH_RULES = [
  { term: 'rate hike', regex: /\brate hike(s)?\b|\bhikes? rates?\b|\bhawkish\b|\bhigher for longer\b/i, weight: 3, cat: 'Fed & Rates', high: true },
  { term: 'higher yields', regex: /\byields? (surge|surges|climb|climbs|jump|jumps|rise|rises|soar|soars|spike|spikes|higher)\b|\brising (treasury )?yields?\b/i, weight: 2, cat: 'Fed & Rates', high: true },
  { term: 'strong dollar', regex: /\b(dollar|usd|greenback|dxy)\b.{0,26}\b(surge(s)?|rally|rallies|extends?.{0,18}streak|strengthen(s|ing)?|gains?|climbs?|jumps?|firm(s)?|best year|winning streak)\b|\bstrong(er)? (us )?dollar\b/i, weight: 2, cat: 'USD / DXY', high: true },
  { term: 'hot inflation / jobs', regex: /\bhot(ter)? inflation\b|\b(cpi|pce|nfp|payrolls?).{0,18}(beats?|hot|above|surge|surprise|strong)\b/i, weight: 3, cat: 'Fed & Rates', high: true },
  { term: 'gold selloff', regex: /\b(xau\/?usd|gold).{0,32}(sell-?off|under pressure|plunge(s|d)?|tumble(s|d)?|slump(s|ed)?|slide(s|d)?|drop(s|ped)?|fall(s|ing)?|retreat(s|ed)?|pullback|weakens?|bearish|recovery at risk|loses? ground)\b/i, weight: 2, cat: 'Price Action', high: true },
  { term: 'etf outflows', regex: /\betf outflow(s)?\b|\bliquidation(s)?\b|\bprofit[- ]taking\b/i, weight: 2, cat: 'Macro / Flows', high: false },
  { term: 'de-escalation', regex: /\bceasefire\b|\bpeace deal\b|\bde-escalat(e|ion)\b|\btruce\b/i, weight: 2, cat: 'Geopolitics', high: true },
];

// Exclude personal finance / clickbait / retail city rate spam / crypto bleed-over
const NOISE_REGEX = /\b(late wife|retirees|safe deposit box|home safe|jewelry|jewellery|wedding|coin collector|inheritance|pawn shop|ira rollover|christmas gift|gold rate today in|gold price today in|bhari|tola|bangladesh|gold royalty|baba vanga|astrolog|bitcoin|btc\b|crypto|ethereum|solana|chip stocks|nvidia|spacex|musk|tesla)\b/i;

function decodeEntities(str) {
  if (!str) return '';
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;|&#x27;/g, "'")
    .replace(/&rsquo;|&lsquo;/g, "'")
    .replace(/&rdquo;|&ldquo;/g, '"')
    .replace(/&ndash;/g, '–')
    .replace(/&mdash;/g, '—')
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function safeUrl(raw) {
  const cleaned = String(raw || '').trim();
  if (/^https?:\/\//i.test(cleaned)) return cleaned;
  return '';
}

function parseRssItems(xml, feedMeta) {
  const blocks = xml.match(/<item[\s\S]*?<\/item>/gi) || [];
  const items = [];

  for (const block of blocks) {
    const rawTitle = (block.match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '';
    const rawLink = (block.match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '';
    const rawDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
    const rawSource = (block.match(/<source[^>]*>([\s\S]*?)<\/source>/i) || [])[1] || '';

    let title = decodeEntities(rawTitle);
    const source = decodeEntities(rawSource) || feedMeta.defaultSource;
    const url = safeUrl(decodeEntities(rawLink));

    // Google News appends " - Publisher" to titles
    if (feedMeta.id.startsWith('gnews_') && source) {
      const suffix = ` - ${source}`;
      if (title.endsWith(suffix)) {
        title = title.slice(0, -suffix.length).trim();
      }
    }

    if (!title || !url) continue;

    // Parse published timestamp (handles RFC 2822 & Investing.com "YYYY-MM-DD HH:mm:ss" UTC)
    let ts = Date.parse(rawDate);
    if (!Number.isFinite(ts) && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(rawDate.trim())) {
      ts = Date.parse(`${rawDate.trim().replace(' ', 'T')}Z`);
    }
    if (!Number.isFinite(ts) || ts > Date.now() + 60_000) continue;

    items.push({
      title,
      source,
      url,
      publishedAt: new Date(ts).toISOString(),
      ts,
      feedKind: feedMeta.kind,
    });
  }
  return items;
}

function scoreHeadline(item, nowMs) {
  const title = item.title;
  const ageMinutes = Math.max(0, Math.round((nowMs - item.ts) / 60000));

  if (NOISE_REGEX.test(title)) {
    return { skip: true };
  }

  // Require Investing.com geo feed headlines to have clear safe-haven/energy/macro relevance
  if (item.feedKind === 'geo') {
    const geoRelevant = /\b(israel|iran|lebanon|hezbollah|ukraine|russia|china|taiwan|yemen|iraq|gaza|middle east|strike|war|missile|sanction|ban|lng|oil|tariff|trump|fed|central bank|military)\b/i.test(title);
    if (!geoRelevant) return { skip: true };
  }

  // Require clear Gold/macro relevance for non-geo feeds so unrelated headlines don't bleed in
  if (item.feedKind !== 'geo') {
    const relevant = /\b(gold|xau|comex|bullion|precious metal|fed\b|fomc|federal reserve|powell|dollar|usd\b|dxy|greenback|yields?|treasury|cpi|pce|nfp|nonfarm|payrolls|inflation|central bank)\b/i.test(title);
    if (!relevant) return { skip: true };
  }

  let rawScore = 0;
  let highFlag = false;
  let category = item.feedKind === 'geo' ? 'Geopolitics' : item.feedKind === 'macro' ? 'Fed & Rates' : 'Price Action';
  const matchedTerms = [];

  for (const r of BULLISH_RULES) {
    if (r.regex.test(title)) {
      rawScore += r.weight;
      if (r.high) highFlag = true;
      category = r.cat;
      matchedTerms.push(`+${r.term}`);
    }
  }
  for (const r of BEARISH_RULES) {
    if (r.regex.test(title)) {
      rawScore -= r.weight;
      if (r.high) highFlag = true;
      category = r.cat;
      matchedTerms.push(`-${r.term}`);
    }
  }

  // Explicit Fed/CPI/NFP/FOMC always elevate awareness
  if (/\b(fomc|federal reserve|fed minutes|powell|cpi|pce|nfp|nonfarm|payrolls)\b/i.test(title)) {
    highFlag = true;
    if (category === 'Price Action') category = 'Fed & Rates';
  }

  const bias = rawScore >= 1 ? 'BULLISH' : rawScore <= -1 ? 'BEARISH' : 'NEUTRAL';
  const abs = Math.abs(rawScore);
  const impact = abs >= 3 || (highFlag && abs >= 2) ? 'HIGH' : abs >= 1 || highFlag ? 'MEDIUM' : 'LOW';

  return {
    skip: false,
    id: `news-${item.ts}-${title.toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 20)}`,
    title: item.title,
    source: item.source,
    url: item.url,
    publishedAt: item.publishedAt,
    ts: item.ts,
    ageMinutes,
    category,
    impact,
    bias,
    score: Math.max(-5, Math.min(5, rawScore)),
    matchedTerms: matchedTerms.slice(0, 4),
  };
}

function titleFingerprint(title) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 6)
    .join(' ');
}

function buildNewsPayload(rawItems, activeSources, nowMs) {
  // Deduplicate by URL and normalized title prefix, keep newest
  const seenUrls = new Set();
  const seenTitles = new Set();
  const scored = [];

  rawItems.sort((a, b) => b.ts - a.ts);

  for (const item of rawItems) {
    if (seenUrls.has(item.url)) continue;
    const fp = titleFingerprint(item.title);
    if (fp && seenTitles.has(fp)) continue;

    // Ignore items older than 72 hours
    if (nowMs - item.ts > 72 * 3600 * 1000) continue;

    const evaluated = scoreHeadline(item, nowMs);
    if (evaluated.skip) continue;

    seenUrls.add(item.url);
    if (fp) seenTitles.add(fp);
    scored.push(evaluated);
  }

  // Keep up to 20 most useful alerts: prioritize directional/high-impact catalysts within last 48h, then fresh macro context
  const impactRank = { HIGH: 3, MEDIUM: 2, LOW: 1 };
  const ranked = [...scored].sort((a, b) => {
    const aUrgent = a.impact==='HIGH' && a.ageMinutes<=15 ? 1:0;
    const bUrgent = b.impact==='HIGH' && b.ageMinutes<=15 ? 1:0;
    if(aUrgent!==bUrgent)return bUrgent-aUrgent;
    const aActive = a.bias !== 'NEUTRAL' || a.impact !== 'LOW' ? 1 : 0;
    const bActive = b.bias !== 'NEUTRAL' || b.impact !== 'LOW' ? 1 : 0;
    if (aActive !== bActive) return bActive - aActive;
    if (impactRank[a.impact] !== impactRank[b.impact] && Math.abs(a.ageMinutes - b.ageMinutes) < 1440) {
      return impactRank[b.impact] - impactRank[a.impact];
    }
    return b.ts - a.ts;
  });

  const alerts = ranked.slice(0, 20).map(({ ts, ...rest }) => rest);

  // Recency-weighted aggregate news sentiment score (-100 to +100)
  let weightedSum = 0;
  let weightTotal = 0;
  let bullishCount = 0;
  let bearishCount = 0;
  let neutralCount = 0;
  let highImpactCount = 0;

  for (const a of alerts) {
    if (a.bias === 'BULLISH') bullishCount++;
    else if (a.bias === 'BEARISH') bearishCount++;
    else neutralCount++;
    if (a.impact === 'HIGH') highImpactCount++;

    if (a.bias !== 'NEUTRAL') {
      const recencyWeight = a.ageMinutes <= 360 ? 1.0 : a.ageMinutes <= 1440 ? 0.7 : 0.4;
      const impactWeight = a.impact === 'HIGH' ? 1.5 : a.impact === 'MEDIUM' ? 1.0 : 0.6;
      const w = recencyWeight * impactWeight;
      weightedSum += a.score * w;
      weightTotal += 3 * w;
    }
  }

  const netScore =
    weightTotal > 0 ? Math.max(-100, Math.min(100, Math.round((weightedSum / weightTotal) * 100))) : 0;

  const bias = netScore >= 20 ? 'BULLISH' : netScore <= -20 ? 'BEARISH' : 'NEUTRAL';
  const actionLabel =
    netScore >= 25
      ? 'BULLISH HEADLINE BIAS'
      : netScore <= -25
        ? 'BEARISH HEADLINE BIAS'
        : 'MIXED / NEUTRAL';

  const summaryNote =
    alerts.length === 0
      ? 'No live Gold/macro headlines returned right now.'
      : bias === 'BULLISH'
        ? `Recent catalysts lean bullish for Gold (${bullishCount} bullish vs ${bearishCount} bearish headlines). Confirm with chart structure before entering.`
        : bias === 'BEARISH'
          ? `Recent catalysts lean bearish for Gold (${bearishCount} bearish vs ${bullishCount} bullish headlines). Watch USD/yield strength before buying dips.`
          : `Conflicting headlines (${bullishCount} bullish vs ${bearishCount} bearish) — wait for technical confirmation or high-impact breakout.`;

  return {
    updatedAt: new Date().toISOString(),
    sourcesUsed: Array.from(new Set(activeSources)),
    summary: {
      netScore,
      bias,
      actionLabel,
      totalHeadlines: alerts.length,
      bullishCount,
      bearishCount,
      neutralCount,
      highImpactCount,
      summaryNote,
    },
    alerts,
  };
}

export async function fetchGoldNewsAlerts(force = false) {
  const nowMs = Date.now();
  if (!force && newsCache.data && nowMs - newsCache.ts < NEWS_CACHE_TTL_MS) {
    return newsCache.data;
  }

  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => {
      const res = await fetch(feed.url, {
        headers: { 'User-Agent': 'Mozilla/5.0' },
        signal: AbortSignal.timeout(7000),
      });
      if (!res.ok) throw new Error(`${feed.id}: HTTP ${res.status}`);
      const xml = await res.text();
      if(!/<rss[\s>]/i.test(xml)||!/<channel[\s>]/i.test(xml)) throw new Error('invalid RSS response');
      return parseRssItems(xml, feed);
    })
  );

  const rawItems = [];
  const activeSources = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'fulfilled') {
      activeSources.push(FEEDS[i].defaultSource);
      rawItems.push(...r.value);
    }
  }

  const payload = buildNewsPayload(rawItems, activeSources, nowMs);
  newsCache = { ts: nowMs, data: payload };
  return payload;
}

// Standalone browser/APK fallback using CORS-enabled rss2json gateway (no Node server needed)
export async function fetchGoldNewsAlertsClient(force = false) {
  const nowMs = Date.now();
  if (!force && gatewayCache.data && nowMs - gatewayCache.ts < NEWS_CACHE_TTL_MS) {
    return gatewayCache.data;
  }

  const results = await Promise.allSettled(
    FEEDS.map(async (feed) => {
      const gatewayUrl = `https://api.rss2json.com/v1/api.json?rss_url=${encodeURIComponent(feed.url)}`;
      const res = await fetch(gatewayUrl, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) throw new Error(`${feed.id}: HTTP ${res.status}`);
      const json = await res.json();
      if (json?.status !== 'ok' || !Array.isArray(json.items)) {
        throw new Error(`${feed.id}: bad rss2json payload`);
      }
      return json.items
        .map((it) => {
          const title = decodeEntities(it.title || '');
          const source = decodeEntities(it.author || '') || feed.defaultSource;
          const url = safeUrl(it.link || '');
          const rawDate = String(it.pubDate || '');
          let ts = Date.parse(rawDate.includes(' ') && !rawDate.includes('T') ? `${rawDate.replace(' ', 'T')}Z` : rawDate);
          if (!Number.isFinite(ts) || ts > nowMs + 60_000) return null;
          let cleanTitle = title;
          if (feed.id.startsWith('gnews_') && source && cleanTitle.endsWith(` - ${source}`)) {
            cleanTitle = cleanTitle.slice(0, -(source.length + 3)).trim();
          }
          if (!cleanTitle || !url) return null;
          return {
            title: cleanTitle,
            source,
            url,
            publishedAt: new Date(ts).toISOString(),
            ts,
            feedKind: feed.kind,
          };
        })
        .filter(Boolean);
    })
  );

  const rawItems = [];
  const activeSources = [];
  for (let i = 0; i < results.length; i++) {
    const r = results[i];
    if (r.status === 'fulfilled') {
      activeSources.push(FEEDS[i].defaultSource);
      rawItems.push(...r.value);
    }
  }

  const payload = buildNewsPayload(rawItems, activeSources, nowMs);
  gatewayCache = { ts: nowMs, data: payload };
  return payload;
}

