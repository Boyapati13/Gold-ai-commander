"""Public rolling GC=F research candles; no crypto or broker fallback."""
import json
import math
import time
import urllib.request

SPECS = {"15m": ("15m", "60d", 900), "1h": ("1h", "2y", 3600), "4h": ("1h", "2y", 3600)}
BASES = ("https://query1.finance.yahoo.com", "https://query2.finance.yahoo.com")


def positive(value):
    return type(value) in (int, float) and math.isfinite(value) and value > 0


def parse_comex_history(payload, interval, now):
    _, _, step = SPECS[interval]
    result = payload["chart"]["result"][0]
    meta = result["meta"]
    if meta.get("symbol") != "GC=F":
        raise ValueError("Unexpected market; GC=F required")
    times = result["timestamp"]
    quote = result["indicators"]["quote"][0]
    if not positive(meta.get("regularMarketTime")):
        raise ValueError("No genuine provider quote timestamp")
    cutoff = min(now, meta["regularMarketTime"])
    last = max((t for t in times if type(t) is int and t > 0), default=0)
    bars = {}
    for i, t in enumerate(times):
        if type(t) is not int or t <= 0 or t+step > cutoff or (t == last and t % step):
            continue
        prices = [quote.get(k, [])[i] if i < len(quote.get(k, [])) else None for k in ("open", "high", "low", "close")]
        if not all(positive(v) for v in prices):
            continue
        o, h, l, c = prices
        if not l <= min(o, c) <= max(o, c) <= h:
            continue
        bars.setdefault(t, (c, t+step))
    ordered = sorted(bars.items())
    if interval == "4h":
        groups = {}
        for t, (c, close_time) in ordered:
            bucket = t // 14400 * 14400
            if bucket + 14400 <= cutoff:
                groups[bucket] = (c, max(bucket+14400, close_time))
        ordered = sorted(groups.items())
    return [v[0] for _, v in ordered], [v[1]*1000 for _, v in ordered]


def fetch_comex_closes(interval, limit):
    upstream, range_, _ = SPECS[interval]
    error = None
    for base in BASES:
        try:
            url = f"{base}/v8/finance/chart/GC%3DF?interval={upstream}&range={range_}"
            request = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(request, timeout=25) as response:
                payload = json.load(response)
            closes, timestamps = parse_comex_history(payload, interval, time.time())
            if len(closes) < limit:
                raise ValueError(f"Only {len(closes)} completed bars; need {limit}")
            return closes[-limit:], timestamps[-limit:]
        except Exception as exc:
            error = exc
    raise RuntimeError(f"COMEX GC=F unavailable ({error}); no proxy substituted")
