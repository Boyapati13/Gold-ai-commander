# Aurum · TimesFM research

The public hourly/weekly GitHub Actions use **pinned official TimesFM 2.5** (`timesfm==2.0.2`, `google/timesfm-2.5-200m-pytorch`) and completed public Yahoo `GC=F` rolling futures bars, not crypto. Public results are illustrative and cannot support live alerts. No Tauric data, authorized 3.0 weights or account secrets are published. Install locally:

```bash
cd timesfm_service
python -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python -m unittest discover -v
python run_forecast.py --intervals 15m,1h,4h --output forecast.json
python run_backtest.py --intervals 15m,1h,4h --windows 60 --output backtest.json
```

Public forecasts and tests share 512 completed bars of context and 4/6/6 trading-bar horizons (15m/1h/4h). The 4h series uses only complete UTC-aligned groups of four hourly bars; gaps and incomplete buckets are not filled. Backtests use a fixed, experimental volatility/uncertainty threshold and next-bar opening prices with percentage fees, not executable contract returns or live prop-account simulations. Compare model MAE to a last-close baseline and direction to prior-horizon momentum; low sample sizes and uncalibrated ranges are limitations. Test additional context lengths and untouched market regimes before considering changes to trade logic. Never imply quantile coverage is trading accuracy.

## Private Tauric data and continuous forecasting

Set `TAURIC_API_KEY` from your authorized account in your local private environment (never in source files or a public workflow); optional `TAURIC_GOLD_ROOT` defaults to `XCEC:GC`. Direct futures history calls validate the canonical GC identity, finalized bar status, OHLC, exact contract and time. Only the latest same-contract segment is used. It may have insufficient bars, in which case forecasting fails rather than falling back or fabricating a price.

Run the worker on the private machine serving Aurum. Output must be outside the repository in a restricted directory, and Node's `TAURIC_FORECAST_FILE` must point to it; use the same OS account or a carefully restricted permission arrangement. Example (after environment setup):

```bash
python private_forecast_worker.py --output "$HOME/.aurum/private-forecast.json" --minutes 15
# use --once for a single verification run
```

The worker maintains a warm 2.5 model and writes atomically with file mode 0600. It does not publish to GitHub. Node only returns matching, fresh research summaries via the authenticated private Tauric endpoint. For manual private historical testing (do not publish these artifacts):

```bash
python run_backtest.py --source tauric --intervals 15m,1h --windows 60 --output "$HOME/.aurum/private-backtest.json"
```

The existing optional FastAPI `server.py` serves only public GC=F research / unverified custom series. It is not a private Tauric server; use the authenticated Node panel and private worker above. It should not be exposed publicly without appropriate rate limiting and network controls.

## TimesFM 3.0 offline benchmark (non-commercial research only)

[Google's official 3.0 release](https://github.com/google-research/timesfm/releases/tag/v3.0.0) and [weights](https://huggingface.co/google/timesfm-3.0-pytorch) are available. The [weights license](https://huggingface.co/google/timesfm-3.0-pytorch/blob/main/LICENSE) restricts downloaded 3.0 use to non-commercial, non-production testing. The following requires a separate private environment and explicit acknowledgement; it is not installed by CI or loaded in the web server. Do not use any of its output in real trading decisions. Commercial/production 3.0 is separately available from Google's [authorized BigQuery service](https://docs.cloud.google.com/bigquery/docs/timesfm-model), with billing and a different interval-output schema; that service is **not configured or enabled** here.

```bash
python -m venv .venv-research
source .venv-research/bin/activate
pip install 'timesfm[torch] @ git+https://github.com/google-research/timesfm.git@v3.0.0'
python compare_models.py --ack-non-commercial-research --source public --interval 15m --windows 60 --device cpu --output "$HOME/.aurum/offline-comparison.json"
```

The comparison fetches one immutable bar window and applies 2.5 and 3.0 to identical forecast origins/horizons, with their distinct quantile indexes (2.5 median index 5; 3.0 index 4). Optional `--covariates /private/aligned.csv` adds a 3.0 past-only experiment. CSV columns are `end_ms,available_ms,dxy,...` (UTC millisecond timestamps plus one or more numeric features, from your authorized and timestamped historical dataset). Every matched observation must have actually been available by that bar's close; the program rejects late, missing, duplicate or nonfinite rows and never feeds future rows. No automatic external-variable history has been verified; the CSV option is an experimental interface, not a claim of improved accuracy. Use `--context 256|512|1024|2048` on development data and a separate untouched test period to compare settings. Consider prospective paper evaluation for genuinely unseen events. Benchmark results are not routed to the application or published.

### Forward accuracy audit (public research only)

The hourly forecast workflow also reads the previously published forecast and its
Git commit timestamp (a conservative, second-resolution publication proxy, not
a measured delivery timestamp). It retains the first forecast per origin and
timeframe in `timesfm-data/forecast-audit.json`. Future outcomes are matched by the
configured number of *completed trading bars*, not guessed calendar times.
A prediction is excluded if its first future candle had already closed at
publication, its origin is missing, or its anchor has changed. A pending
prediction is never scored before its target is complete. Resolved predictions
are not silently rewritten when a later run receives revised data.

The rolling ledger retains up to 300 origins per timeframe. Scores use only
chronologically chosen non-overlapping resolved windows; the UI also counts
pending, excluded and overlapping candidates. MAE is compared with the
last-close forecast; q10–q90 coverage, interval score and direction are reported
without turning them into a probability of profitable trading. Temporary
provider outages retain pending predictions; failed jobs may leave gaps. Public
continuous GC=F can contain rolls, data delays and missing candles. Git commit
time is not an authenticated order arrival time, and the first bar may be
partly observed. This is not a trade simulation or a substitute for an audited
live contract feed. The audit never enables alerts or execution.

The historical backtest now reports the past-only empirical q10–q90 benchmark
(non-overlapping horizon log returns within each input context), mean range
width and interval score. Lower interval score is better; positive score skill
means lower score than the empirical benchmark. Gate diagnostics count the
windows excluded by insufficient move, uncertainty, or both. The fixed candidate
policy remains unchanged, and no-trade reports do not establish profitability.


### Build a past-only private challenger dataset

After configuring the authenticated Tauric server and
`TAURIC_CAPTURE_DIRECTORY` (see main README), its collector creates
`snapshot-YYYY-MM-DD.jsonl` files in a private directory. Capture time indicates
when the application actually received the observation, not the timestamp
of the original quote or publication. Dollar, Treasury yields, VIX, optional
silver/oil, CFTC net and bounded recent-news search counts can be candidates.
A bounded search count is not total news volume or sentiment. Each feature has
a source time, canonical identity and age. Alignment selects past snapshots
by bar cutoff, never tomorrow's data. Previous reference values may be carried
only within explicit age limits (72 hours for market context, 14 days for
weekly positioning, 45 minutes for search counts; capture age at most 45
minutes). Age channels are included; this is not a live-pricing strategy.

Run a private, non-commercial and non-production evaluation using the exact
same completed gold windows for both checkpoints, and TimesFM 3.0 with and
without covariates. The archive must contain enough complete, consecutive
trading-bar input rows; a partial archive fails closed. It takes actual time
to gather them, and gaps/contract rolls can delay readiness.

```bash
python timesfm_service/compare_models.py --ack-non-commercial-research \
  --source tauric --interval 15m --windows 60 --context 512 \
  --evidence-directory "$HOME/.aurum/evidence" \
  --features usd_index,us10y_yield,vix \
  --output "$HOME/.aurum/challenger.json"
```

The previous CSV option is also supported. The three-model comparison and
archive aligner are tested against deterministic fixtures; actual 3.0 inference
requires the licensed research weights and an appropriate private environment.
Historical gold bars retrieved later do not prove availability at historical
bar close; prospective auditing and actual receipt times remain necessary.
No upgrade to the production direction policy is automatic.

### Authorized managed TimesFM 3.0 (optional, metered)

For a production-permitted model path, `managed_timesfm3.py` prepares one
private research forecast via Google's documented BigQuery `AI.FORECAST`
multivariate interface. It uses past-only covariates in a parameterized query,
a synthetic trading-bar index rather than fictional market timestamps,
and validates the returned point estimate and 80% interval as a separate
schema. It is never invoked by GitHub Actions or the app.

Only after verifying your Tauric subscription permits sending those market
observations to Google, configuring your own BigQuery project and ADC, and
authorizing charges, install `google-cloud-bigquery` and explicitly run:

```bash
python timesfm_service/managed_timesfm3.py --project YOUR_PROJECT_ID \
  --location EU --interval 15m --context 512 \
  --evidence-directory "$HOME/.aurum/evidence" \
  --output "$HOME/.aurum/managed-forecast.json" \
  --ack-billing --ack-authorized-data-transfer
```

The script performs one model query, caps standard compute bytes (not model
token charges), times out, and never enables billing itself. No cloud
service connection or paid inference has been verified here. The managed model
result is not used as a trade alert, and must be independently validated.
