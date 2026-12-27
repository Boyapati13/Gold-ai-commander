"""Zero-leakage walk-forward backtester for Boyapati13/timesfm (TimesFM 2.5 200M) on Gold (PAXGUSDT).

At each rolling window step t, feeds strictly past closed candles [t-context:t] into TimesFM 2.5,
evaluates predicted q50 direction & q10..q90 band coverage against realized price at t+horizon,
and simulates a simple directional trade (after round-trip fees) vs Buy & Hold.
"""

from __future__ import annotations

import argparse
import json
import sys
import urllib.request
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

import numpy as np

from run_forecast import load_timesfm_model

BINANCE_KLINES_URLS = [
    "https://data-api.binance.vision/api/v3/klines",
    "https://api.binance.com/api/v3/klines",
]

BACKTEST_CONFIGS: dict[str, dict[str, Any]] = {
    "1h": {
        "label": "1H",
        "context_bars": 256,
        "horizon": 8,
        "windows": 24,  # ~192 hours (~8 days) of non-overlapping out-of-sample steps
        "threshold_pct": 0.20,
    },
    "4h": {
        "label": "4H",
        "context_bars": 256,
        "horizon": 6,
        "windows": 24,  # ~144 4H bars (~24 days) of non-overlapping out-of-sample steps
        "threshold_pct": 0.35,
    },
}


def fetch_paxg_history(interval: str, limit: int) -> tuple[list[float], list[int]]:
    capped = min(1000, max(128, limit))
    last_err: Exception | None = None
    rows = None
    for base in BINANCE_KLINES_URLS:
        url = f"{base}?symbol=PAXGUSDT&interval={interval}&limit={capped}"
        req = urllib.request.Request(url, headers={"User-Agent": "AurumGoldDesk-TimesFM-Backtest/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=25) as resp:
                rows = json.loads(resp.read().decode("utf-8"))
            if isinstance(rows, list) and len(rows) >= 280:
                break
        except Exception as exc:
            last_err = exc
            print(f"Warn: failed fetching {base} ({interval}): {exc}", file=sys.stderr)
            rows = None
    if not isinstance(rows, list) or len(rows) < 280:
        raise RuntimeError(f"Insufficient history for {interval}: {last_err or 'no data'}")
    closed_rows = rows[:-1]
    closes = [float(r[4]) for r in closed_rows]
    timestamps_ms = [int(r[0]) for r in closed_rows]
    return closes, timestamps_ms


def backtest_interval(
    interval_key: str,
    model: Any,
    fee_pct_round_trip: float = 0.08,
    batch_size: int = 1,
) -> dict[str, Any]:
    cfg = BACKTEST_CONFIGS[interval_key]
    context = int(cfg["context_bars"])
    horizon = int(cfg["horizon"])
    requested_windows = int(cfg["windows"])
    threshold_pct = float(cfg["threshold_pct"])

    needed = context + requested_windows * horizon + 10
    closes, timestamps_ms = fetch_paxg_history(interval_key, limit=needed)

    # Build non-overlapping out-of-sample cut indices ending strictly before the final candle
    max_windows = (len(closes) - context) // horizon
    num_windows = min(requested_windows, max_windows)
    if num_windows < 5:
        raise RuntimeError(f"Not enough windows to backtest {interval_key} (got {num_windows}).")

    start_cut = len(closes) - num_windows * horizon
    cut_indices = [start_cut + i * horizon for i in range(num_windows)]

    inputs = [np.asarray(closes[cut - context : cut], dtype=np.float32) for cut in cut_indices]

    # Run TimesFM 2.5 matching per_core_batch_size=1 for maximum CPU compatibility
    point_all: list[np.ndarray] = []
    quant_all: list[np.ndarray] = []
    for b in range(0, len(inputs), batch_size):
        batch = inputs[b : b + batch_size]
        p_fc, q_fc = model.forecast(horizon=horizon, inputs=batch)
        point_all.extend(p_fc)
        quant_all.extend(q_fc)

    equity = 10000.0
    peak_equity = equity
    max_drawdown_pct = 0.0
    gross_profit = 0.0
    gross_loss = 0.0

    dir_correct = 0
    dir_total = 0
    band_hits = 0
    abs_errors: list[float] = []
    pct_errors: list[float] = []

    trades_taken = 0
    wins = 0
    losses = 0

    samples: list[dict[str, Any]] = []
    equity_curve: list[dict[str, Any]] = [
        {
            "time": datetime.fromtimestamp(timestamps_ms[cut_indices[0] - 1] / 1000.0, tz=timezone.utc).isoformat(),
            "equity": round(equity, 2),
        }
    ]

    for idx, cut in enumerate(cut_indices):
        entry_price = float(closes[cut - 1])
        actual_exit = float(closes[cut + horizon - 1])
        entry_time = datetime.fromtimestamp(timestamps_ms[cut - 1] / 1000.0, tz=timezone.utc).isoformat()
        exit_time = datetime.fromtimestamp(timestamps_ms[cut + horizon - 1] / 1000.0, tz=timezone.utc).isoformat()

        q_row = quant_all[idx][horizon - 1]
        pred_q50 = float(q_row[5]) if len(q_row) >= 10 else float(point_all[idx][horizon - 1])
        pred_q10 = float(q_row[1]) if len(q_row) >= 10 else pred_q50
        pred_q90 = float(q_row[9]) if len(q_row) >= 10 else pred_q50

        pred_move_pct = ((pred_q50 - entry_price) / entry_price) * 100.0
        actual_move_pct = ((actual_exit - entry_price) / entry_price) * 100.0

        err_usd = abs(pred_q50 - actual_exit)
        abs_errors.append(err_usd)
        pct_errors.append((err_usd / actual_exit) * 100.0)

        in_band = pred_q10 <= actual_exit <= pred_q90
        if in_band:
            band_hits += 1

        if pred_move_pct != 0 and actual_move_pct != 0:
            dir_total += 1
            if (pred_move_pct > 0 and actual_move_pct > 0) or (pred_move_pct < 0 and actual_move_pct < 0):
                dir_correct += 1

        signal = "SKIP"
        trade_ret_pct = 0.0
        trade_pnl = 0.0

        if pred_move_pct >= threshold_pct:
            signal = "LONG"
            trade_ret_pct = actual_move_pct - fee_pct_round_trip
        elif pred_move_pct <= -threshold_pct:
            signal = "SHORT"
            trade_ret_pct = (-actual_move_pct) - fee_pct_round_trip

        if signal != "SKIP":
            trades_taken += 1
            trade_pnl = equity * (trade_ret_pct / 100.0)
            equity += trade_pnl
            if trade_pnl > 0:
                wins += 1
                gross_profit += trade_pnl
            else:
                losses += 1
                gross_loss += abs(trade_pnl)

        if equity > peak_equity:
            peak_equity = equity
        dd_pct = ((peak_equity - equity) / peak_equity) * 100.0
        if dd_pct > max_drawdown_pct:
            max_drawdown_pct = dd_pct

        equity_curve.append({"time": exit_time, "equity": round(equity, 2)})

        samples.append(
            {
                "entryTime": entry_time,
                "exitTime": exit_time,
                "entryPrice": round(entry_price, 2),
                "predQ50": round(pred_q50, 2),
                "predQ10": round(pred_q10, 2),
                "predQ90": round(pred_q90, 2),
                "actualExit": round(actual_exit, 2),
                "predMovePct": round(pred_move_pct, 3),
                "actualMovePct": round(actual_move_pct, 3),
                "signal": signal,
                "tradeRetPct": round(trade_ret_pct, 3),
                "inBand": in_band,
            }
        )

    first_price = float(closes[cut_indices[0] - 1])
    last_price = float(closes[cut_indices[-1] + horizon - 1])
    buy_hold_pct = ((last_price - first_price) / first_price) * 100.0
    net_return_pct = ((equity - 10000.0) / 10000.0) * 100.0
    profit_factor = (gross_profit / gross_loss) if gross_loss > 0 else (99.0 if gross_profit > 0 else 0.0)

    return {
        "intervalKey": interval_key,
        "interval": cfg["label"],
        "contextBars": context,
        "horizonBars": horizon,
        "windows": num_windows,
        "thresholdPct": threshold_pct,
        "feePctRoundTrip": fee_pct_round_trip,
        "directionalHitRatePct": round((dir_correct / dir_total) * 100.0, 1) if dir_total else 0.0,
        "bandCoveragePct": round((band_hits / num_windows) * 100.0, 1),
        "maeUsd": round(float(np.mean(abs_errors)), 2),
        "mapePct": round(float(np.mean(pct_errors)), 3),
        "tradesTaken": trades_taken,
        "wins": wins,
        "losses": losses,
        "winRatePct": round((wins / trades_taken) * 100.0, 1) if trades_taken else 0.0,
        "profitFactor": round(profit_factor, 2),
        "netReturnPct": round(net_return_pct, 2),
        "buyHoldReturnPct": round(buy_hold_pct, 2),
        "maxDrawdownPct": round(max_drawdown_pct, 2),
        "startTime": samples[0]["entryTime"],
        "endTime": samples[-1]["exitTime"],
        "equityCurve": equity_curve,
        "windowsDetail": samples,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Walk-forward backtest TimesFM 2.5 on Gold (PAXGUSDT).")
    parser.add_argument("--output", default="backtest.json", help="Output JSON path.")
    parser.add_argument("--intervals", default="1h,4h", help="Comma-separated intervals (1h,4h).")
    parser.add_argument("--fee", type=float, default=0.08, help="Round-trip fee percent.")
    args = parser.parse_args()

    keys = [s.strip() for s in args.intervals.split(",") if s.strip() in BACKTEST_CONFIGS]
    if not keys:
        raise ValueError("No valid intervals provided (supported: 1h, 4h).")

    model = load_timesfm_model(max_context=512, max_horizon=32)
    results = {k: backtest_interval(k, model, fee_pct_round_trip=args.fee) for k in keys}

    payload = {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "asset": "XAUUSD",
        "symbolLabel": "XAU/USD (PAXGUSDT proxy)",
        "model": "google/timesfm-2.5-200m-pytorch",
        "sourceRepo": "https://github.com/Boyapati13/timesfm",
        "methodology": "Zero-leakage non-overlapping walk-forward evaluation on closed candles (fees deducted).",
        "timeframes": results,
    }
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote TimesFM 2.5 backtest JSON to {out_path} ({', '.join(results.keys())})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
