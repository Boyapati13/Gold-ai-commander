"""Optional FastAPI microservice exposing Boyapati13/timesfm live forecasts for Aurum Gold Desk."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import numpy as np
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from run_forecast import (
    INTERVAL_CONFIG,
    build_forecast_entry,
    generate_all_forecasts,
    load_timesfm_model,
)

app = FastAPI(title="Aurum Gold Desk — TimesFM 2.5 API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

_MODEL = None


def get_model():
    global _MODEL
    if _MODEL is None:
        _MODEL = load_timesfm_model(max_context=512, max_horizon=64)
    return _MODEL


class ForecastRequest(BaseModel):
    intervalKey: str = Field(default="15m")
    closes: list[float] | None = None
    timestampsMs: list[int] | None = None
    horizon: int | None = Field(default=None, ge=1, le=64)


@app.get("/health")
def health() -> dict[str, Any]:
    return {
        "ok": True,
        "model": "google/timesfm-2.5-200m-pytorch",
        "sourceRepo": "https://github.com/Boyapati13/timesfm",
    }


@app.get("/forecast")
def forecast_live(intervals: str = "15m,1h,4h") -> dict[str, Any]:
    try:
        keys = [s.strip() for s in intervals.split(",") if s.strip()]
        return generate_all_forecasts(intervals=keys, model=get_model())
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc


@app.post("/forecast")
def forecast_custom(req: ForecastRequest) -> dict[str, Any]:
    if req.intervalKey not in INTERVAL_CONFIG:
        raise HTTPException(status_code=400, detail="Unsupported intervalKey (use 15m, 1h, or 4h).")

    try:
        model = get_model()
        if not req.closes or len(req.closes) < 32:
            return generate_all_forecasts(intervals=[req.intervalKey], model=model)

        cfg = INTERVAL_CONFIG[req.intervalKey]
        horizon = int(req.horizon or cfg["horizon"])
        step_ms = int(cfg["step_seconds"]) * 1000
        now_ms = int(datetime.now(timezone.utc).timestamp() * 1000)
        ts_list = (
            req.timestampsMs
            if req.timestampsMs and len(req.timestampsMs) == len(req.closes)
            else [now_ms - (len(req.closes) - 1 - i) * step_ms for i in range(len(req.closes))]
        )

        arr = np.asarray(req.closes, dtype=np.float32)
        point_fc, quantile_fc = model.forecast(horizon=horizon, inputs=[arr])
        entry = build_forecast_entry(req.intervalKey, req.closes, ts_list, point_fc[0], quantile_fc[0])
        return {
            "updatedAt": datetime.now(timezone.utc).isoformat(),
            "asset": "CUSTOM",
            "symbolLabel": "Unverified custom series",
            "model": "google/timesfm-2.5-200m-pytorch",
            "sourceRepo": "https://github.com/Boyapati13/timesfm",
            "timeframes": {req.intervalKey: entry},
        }
    except Exception as exc:
        raise HTTPException(status_code=502, detail=str(exc)) from exc

