"""Audit previously published public forecasts against subsequently completed bars.

A Git commit's timestamp is a publication proxy, not verified market-data latency.
This is a forecast accuracy study, never an execution or P&L simulation.
"""
from __future__ import annotations
import argparse
import json
import math
import re
import time
from datetime import datetime
from pathlib import Path
from statistics import mean

from comex_history import fetch_comex_bars
from forecast_policy import INTERVAL_CONFIG, POLICY_VERSION, interval_score
from run_forecast import MODEL_ID, iso

SCHEMA = 'forward-audit-v1'
MAX_RECORDS = 300
STATUS = {'PENDING', 'RESOLVED', 'EXCLUDED'}
REASONS = {'late-publication', 'origin-missing', 'anchor-revised'}


def timestamp(value):
    dt = datetime.fromisoformat(value.replace('Z', '+00:00'))
    if dt.tzinfo is None:
        raise ValueError('Timestamp must include timezone')
    return int(dt.timestamp() * 1000)


def positive(value):
    return type(value) in (float, int) and math.isfinite(value) and value > 0


def validate_record(r, key):
    horizon = INTERVAL_CONFIG[key]['horizon']
    if (r['horizonBars'] != horizon or not re.fullmatch(r'[0-9a-f]{40}', r['forecastCommit'])
            or r['status'] not in STATUS or not all(positive(r[k]) for k in ('anchor', 'q10', 'q50', 'q90'))
            or not r['q10'] <= r['q50'] <= r['q90']
            or not timestamp(r['origin']) <= timestamp(r['publishedAt'])
            or r['id'] != f"{key}:{timestamp(r['origin'])}"):
        raise ValueError('Invalid audit record')
    if r['status'] == 'RESOLVED':
        if not positive(r['actual']) or not timestamp(r['publishedAt']) < timestamp(r['firstFutureClose']) <= timestamp(r['targetTime']):
            raise ValueError('Invalid resolved record')
    if r['status'] == 'EXCLUDED' and r['reason'] not in REASONS:
        raise ValueError('Invalid exclusion')


def load_ledger(previous):
    if previous is None:
        return {key: [] for key in INTERVAL_CONFIG}
    if (previous['schemaVersion'] != SCHEMA or previous['model'] != MODEL_ID
            or previous['policyVersion'] != POLICY_VERSION or previous['asset'] != 'GC=F'
            or previous['marketSource'] != 'COMEX_PUBLIC' or previous['executionEligible'] is not False
            or set(previous['records']) != set(INTERVAL_CONFIG)):
        raise ValueError('Different audit schema, source or policy; do not silently reset history')
    records = previous['records']
    for key, rows in records.items():
        if len(rows) > MAX_RECORDS or len({r['id'] for r in rows}) != len(rows):
            raise ValueError('Duplicate or oversized audit records')
        for r in rows:
            validate_record(r, key)
    # Copy so the caller's prior immutable snapshot isn't changed.
    return {key: [dict(r) for r in rows] for key, rows in records.items()}


def capture(records, forecast, commit, published_ms, now_ms):
    if forecast is None:
        return
    if (forecast.get('marketSource') != 'COMEX_PUBLIC' or forecast.get('asset') != 'GC=F'
            or forecast.get('model') != MODEL_ID or forecast.get('policyVersion') != POLICY_VERSION
            or forecast.get('executionEligible') is not False or forecast.get('horizonMode') != 'trading-bars'
            or not re.fullmatch(r'[0-9a-f]{40}', commit or '')):
        raise ValueError('Only the current public, research-only forecast can enter this audit')
    generated = timestamp(forecast['updatedAt'])
    # Git timestamps are second-resolution; use the end of the commit second conservatively.
    if not generated <= published_ms <= now_ms:
        raise ValueError('Invalid archived forecast publication timestamp')
    for key, f in forecast['timeframes'].items():
        if key not in INTERVAL_CONFIG or f['intervalKey'] != key:
            raise ValueError('Invalid audited timeframe')
        origin = timestamp(f['lastCandleTime'])
        r = {'id': f'{key}:{origin}', 'origin': iso(origin), 'publishedAt': iso(published_ms),
             'forecastCommit': commit, 'horizonBars': f['horizonBars'], 'anchor': f['lastClose'],
             'q10': f['targetQ10'], 'q50': f['targetPrice'], 'q90': f['targetQ90'], 'status': 'PENDING'}
        if origin > generated:
            raise ValueError('Forecast origin appears after generation')
        validate_record(r, key)
        # Keep the first published prediction for each origin, even if a later run revises it.
        if not any(old['id'] == r['id'] for old in records[key]):
            records[key].append(r)


def settle(rows, bars):
    if not bars:
        return
    if any(a['end'] > b['start'] for a, b in zip(bars, bars[1:])) or any(b['start'] >= b['end'] or not positive(b['close']) for b in bars):
        raise ValueError('Unordered audit bars')
    by_end = {b['end']: i for i, b in enumerate(bars)}
    for r in rows:
        if r['status'] != 'PENDING':
            continue
        origin = timestamp(r['origin'])
        if origin not in by_end:
            if origin <= bars[-1]['end']:
                r.update(status='EXCLUDED', reason='origin-missing')
            continue
        i = by_end[origin]
        if abs(bars[i]['close'] - r['anchor']) > .011:
            r.update(status='EXCLUDED', reason='anchor-revised')
            continue
        if i + 1 >= len(bars):
            continue
        first = bars[i + 1]['end']
        # The whole first future candle must not have been known at publication.
        # Its opening price may already be known, so never infer executable returns.
        if first <= timestamp(r['publishedAt']):
            r.update(status='EXCLUDED', reason='late-publication')
            continue
        target = i + r['horizonBars']
        if target >= len(bars):
            continue
        r.update(status='RESOLVED', firstFutureClose=iso(first), targetTime=iso(bars[target]['end']),
                 actual=round(bars[target]['close'], 2))


def summarize(rows):
    # Choose chronologically, independent of forecast accuracy; avoid overlapping target windows.
    selected = []
    end = -1
    for r in sorted(rows, key=lambda x: timestamp(x['origin'])):
        if r['status'] == 'RESOLVED' and timestamp(r['origin']) >= end:
            selected.append(r)
            end = timestamp(r['targetTime'])
    n = len(selected)
    resolved = sum(r['status'] == 'RESOLVED' for r in rows)
    out = {'records': len(rows), 'pending': sum(r['status'] == 'PENDING' for r in rows),
           'excluded': sum(r['status'] == 'EXCLUDED' for r in rows), 'resolved': resolved,
           'scored': n, 'overlapping': resolved-n, 'directionalSamples': 0,
           'maeUsd': None, 'naiveMaeUsd': None, 'maeSkillVsLastClosePct': None,
           'coveragePct': None, 'meanIntervalScore': None, 'directionalHitRatePct': None}
    if n:
        mae = mean(abs(r['q50']-r['actual']) for r in selected)
        naive = mean(abs(r['anchor']-r['actual']) for r in selected)
        dir_rows = [r for r in selected if r['actual'] != r['anchor'] and r['q50'] != r['anchor']]
        out.update(maeUsd=round(mae, 3), naiveMaeUsd=round(naive, 3),
                   maeSkillVsLastClosePct=round(100*(1-mae/naive), 2) if naive else None,
                   coveragePct=round(100*mean(r['q10'] <= r['actual'] <= r['q90'] for r in selected), 1),
                   meanIntervalScore=round(mean(interval_score(r['actual'], r['q10'], r['q90']) for r in selected), 3),
                   directionalSamples=len(dir_rows),
                   directionalHitRatePct=round(100*mean((r['q50']>r['anchor'])==(r['actual']>r['anchor']) for r in dir_rows), 1) if dir_rows else None)
    return out


def update(previous, forecast, commit, published_ms, bars_by_key, now_ms):
    records = load_ledger(previous)
    capture(records, forecast, commit, published_ms, now_ms)
    for key, rows in records.items():
        if bars_by_key[key] and bars_by_key[key][-1]['end'] > now_ms:
            raise ValueError('Audit cannot score an incomplete future bar')
        settle(rows, bars_by_key[key])
        records[key] = sorted(rows, key=lambda x: timestamp(x['origin']))[-MAX_RECORDS:]
        for r in records[key]:
            validate_record(r, key)
    return {'schemaVersion': SCHEMA, 'asset': 'GC=F', 'marketSource': 'COMEX_PUBLIC',
            'model': MODEL_ID, 'policyVersion': POLICY_VERSION, 'executionEligible': False,
            'updatedAt': iso(now_ms), 'retentionPerTimeframe': MAX_RECORDS,
            'timeframes': {key: summarize(rows) for key, rows in records.items()}, 'records': records}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--previous', type=Path, required=True)
    parser.add_argument('--published-forecast', type=Path, required=True)
    parser.add_argument('--commit')
    parser.add_argument('--published-seconds', type=int)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    previous = json.loads(args.previous.read_text()) if args.previous.exists() else None
    forecast = json.loads(args.published_forecast.read_text()) if args.published_forecast.exists() else None
    if forecast is not None and (not args.commit or args.published_seconds is None):
        parser.error('Archived forecast requires its Git commit and timestamp')
    bars = {}
    unavailable = []
    for key in INTERVAL_CONFIG:
        try:
            bars[key] = fetch_comex_bars(key, 512) if previous or forecast else []
        except (RuntimeError, ValueError):
            # Preserve the logged prediction during an upstream outage; settle on a later run.
            bars[key] = []
            unavailable.append(key)
    now = int(time.time()*1000)
    payload = update(previous, forecast, args.commit, args.published_seconds*1000+999 if args.published_seconds is not None else None, bars, now)
    payload['unavailableIntervals'] = unavailable
    temp = args.output.with_suffix('.tmp')
    temp.write_text(json.dumps(payload, allow_nan=False, indent=2), encoding='utf-8')
    temp.replace(args.output)
    print('Updated public prospective accuracy audit')


if __name__ == '__main__':
    main()
