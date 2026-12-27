# TimesFM 2.5 Integration (`Boyapati13/timesfm`)

This folder connects **Aurum Gold Desk** to your fork of Google Research's **TimesFM 2.5 (200M)** foundation model (`https://github.com/Boyapati13/timesfm`).

## Mode 1 — Free Automated Feed via GitHub Actions (No Server Needed, Works in APK)
The workflow `.github/workflows/timesfm-forecast.yml` runs on GitHub's free CPU runners every hour (or manually via **Actions → Run TimesFM 2.5 Gold Forecast**), runs real TimesFM 2.5 forecasts on live `PAXGUSDT` klines (`15m`, `1h`, `4h`), and publishes `forecast.json` to the `timesfm-data` branch:

`https://raw.githubusercontent.com/Boyapati13/Gold-ai-commander/timesfm-data/forecast.json`

Aurum Gold Desk (and the standalone Android `.apk`) automatically fetches this URL in the **TimesFM Forecast** tab—keeping the `.apk` small (~4.6 MB) while showing real 200M-parameter foundation-model forecasts.

## Mode 2 — Self-Hosted Live API (On-Demand)
Run locally or on a cloud GPU/CPU box:

```bash
cd timesfm_service
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn server:app --host 0.0.0.0 --port 8080
```

Then paste `http://<your-server-ip>:8080/forecast` into the **Endpoint URL** box inside the **TimesFM Forecast** tab in Aurum Gold Desk.
