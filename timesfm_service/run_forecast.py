"""Generate real XAU/USD (PAXGUSDT proxy) forecasts using Boyapati13/timesfm (TimesFM 2.5 200M).

Fetches real live OHLC klines from Binance's public API and runs TimesFM 2.5
point + q10..q90 quantile forecasts for 15m, 1h, and 4h horizons.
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
import torch
import timesfm

BINANCE_KLINES_URLS = [
    "https://data-api.binance.vision/api/v3/klines",
    "https://api.binance.com/api/v3/klines",
]
INTERVAL_CONFIG: dict[str, dict[str, Any]] = {
    "15m": {"label": "15m", "context_bars": 256, "horizon": 16, "step_seconds": 900},
    "1h": {"label": "1H", "context_bars": 256, "horizon": 12, "step_seconds": 3600},
    "4h": {"label": "4H", "context_bars": 256, "horizon": 12, "step_seconds": 14400},
}


def fetch_paxg_closes(interval: str, limit: int = 256) -> tuple[list[float], list[int]]:
    last_err: Exception | None = None
    rows = None
    for base in BINANCE_KLINES_URLS:
        url = f"{base}?symbol=PAXGUSDT&interval={interval}&limit={limit}"
        req = urllib.request.Request(url, headers={"User-Agent": "AurumGoldDesk-TimesFM/1.0"})
        try:
            with urllib.request.urlopen(req, timeout=20) as resp:
                rows = json.loads(resp.read().decode("utf-8"))
            if isinstance(rows, list) and len(rows) >= 64:
                break
        except Exception as exc:
            last_err = exc
            print(f"Warn: failed fetching {base} ({interval}): {exc}", file=sys.stderr)
            rows = None
    if not isinstance(rows, list) or len(rows) < 64:
        raise RuntimeError(f"Insufficient Binance klines for {interval}: {last_err or 'no data'}")
    # Drop the still-forming candle so TimesFM forecasts strictly from completed closes
    closed_rows = rows[:-1]
    closes = [float(r[4]) for r in closed_rows]
    timestamps_ms = [int(r[0]) for r in closed_rows]
    return closes, timestamps_ms


def load_timesfm_model(max_context: int = 512, max_horizon: int = 32):
    torch.set_float32_matmul_precision("high")
    model = timesfm.TimesFM_2p5_200M_torch.from_pretrained(
        "google/timesfm-2.5-200m-pytorch",
        torch_compile=False,
    )
    model.compile(
        timesfm.ForecastConfig(
            max_context=max_context,
            max_horizon=max_horizon,
            per_core_batch_size=1,
            normalize_inputs=True,
            use_continuous_quantile_head=True,
            force_flip_invariance=True,
            infer_is_positive=True,
            fix_quantile_crossing=True,
        )
    )
    return model


def build_forecast_entry(
    interval_key: str,
    closes: list[float],
    timestamps_ms: list[int],
    point_fc: np.ndarray,
    quantile_fc: np.ndarray,
) -> dict[str, Any]:
    cfg = INTERVAL_CONFIG[interval_key]
    last_close = float(closes[-1])
    last_ts_ms = int(timestamps_ms[-1])
    step_ms = int(cfg["step_seconds"]) * 1000
    horizon = int(len(point_fc))

    # quantile_fc shape: (horizon, 10) -> index 0=mean, 1=q10, 5=q50, 9=q90
    forecast_points = []
    for i in range(horizon):
        ts_iso = datetime.fromtimestamp((last_ts_ms + (i + 1) * step_ms) / 1000.0, tz=timezone.utc).isoformat()
        median_val = float(quantile_fc[i, 5]) if quantile_fc.shape[1] >= 10 else float(point_fc[i])
        q10_val = float(quantile_fc[i, 1]) if quantile_fc.shape[1] >= 10 else median_val
        q90_val = float(quantile_fc[i, 9]) if quantile_fc.shape[1] >= 10 else median_val
        forecast_points.append(
            {
                "step": i + 1,
                "time": ts_iso,
                "mean": round(float(point_fc[i]), 2),
                "q10": round(q10_val, 2),
                "q50": round(median_val, 2),
                "q90": round(q90_val, 2),
            }
        )

    target_point = forecast_points[-1]
    target_price = target_point["q50"]
    expected_move_usd = target_price - last_close
    expected_move_pct = (expected_move_usd / last_close) * 100.0
    band_width_pct = ((target_point["q90"] - target_point["q10"]) / last_close) * 100.0

    # Directional bias threshold scaled cleanly to timeframe
    threshold_pct = 0.12 if interval_key == "15m" else 0.25 if interval_key == "1h" else 0.45
    if expected_move_pct >= threshold_pct:
        bias = "BULLISH"
    elif expected_move_pct <= -threshold_pct:
        bias = "BEARISH"
    else:
        bias = "NEUTRAL"

    history_tail = [
        {
            "time": datetime.fromtimestamp(ts / 1000.0, tz=timezone.utc).isoformat(),
            "close": round(float(c), 2),
        }
        for ts, c in zip(timestamps_ms[-48:], closes[-48:])
    ]

    return {
        "intervalKey": interval_key,
        "interval": cfg["label"],
        "contextBars": len(closes),
        "horizonBars": horizon,
        "lastClose": round(last_close, 2),
        "lastCandleTime": datetime.fromtimestamp(last_ts_ms / 1000.0, tz=timezone.utc).isoformat(),
        "targetTime": target_point["time"],
        "targetPrice": round(target_price, 2),
        "targetQ10": target_point["q10"],
        "targetQ90": target_point["q90"],
        "expectedMoveUsd": round(expected_move_usd, 2),
        "expectedMovePct": round(expected_move_pct, 3),
        "bandWidthPct": round(band_width_pct, 3),
        "bias": bias,
        "history": history_tail,
        "forecast": forecast_points,
    }


def generate_all_forecasts(intervals: list[str] | None = None, model=None) -> dict[str, Any]:
    selected = [k for k in (intervals or list(INTERVAL_CONFIG.keys())) if k in INTERVAL_CONFIG]
    if not selected:
        raise ValueError("No valid intervals specified.")

    fetched: dict[str, tuple[list[float], list[int]]] = {}
    for key in selected:
        cfg = INTERVAL_CONFIG[key]
        fetched[key] = fetch_paxg_closes(key, limit=int(cfg["context_bars"]) + 1)

    if model is None:
        model = load_timesfm_model(max_context=512, max_horizon=32)

    results: dict[str, Any] = {}
    for key in selected:
        cfg = INTERVAL_CONFIG[key]
        closes, timestamps_ms = fetched[key]
        arr = np.asarray(closes, dtype=np.float32)
        point_fc, quantile_fc = model.forecast(horizon=int(cfg["horizon"]), inputs=[arr])
        results[key] = build_forecast_entry(
            key,
            closes,
            timestamps_ms,
            point_fc[0],
            quantile_fc[0],
        )

    return {
        "updatedAt": datetime.now(timezone.utc).isoformat(),
        "asset": "XAUUSD",
        "symbolLabel": "XAU/USD (PAXGUSDT proxy)",
        "model": "google/timesfm-2.5-200m-pytorch",
        "sourceRepo": "https://github.com/Boyapati13/timesfm",
        "timeframes": results,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Run TimesFM 2.5 Gold (XAU/USD) forecasts.")
    parser.add_argument("--output", default="forecast.json", help="Output JSON file path.")
    parser.add_argument(
        "--intervals",
        default="15m,1h,4h",
        help="Comma-separated intervals (15m,1h,4h).",
    )
    args = parser.parse_args()

    intervals = [s.strip() for s in args.intervals.split(",") if s.strip()]
    payload = generate_all_forecasts(intervals=intervals)
    out_path = Path(args.output)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
    print(f"Wrote TimesFM 2.5 forecast JSON to {out_path} ({', '.join(payload['timeframes'].keys())})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
