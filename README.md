# Gold AI Commander / Aurum Gold Desk

A manual gold trading decision-support application: market monitoring, rule-based
setup confirmation, independent TimesFM forecasts, economic news and alerts,
risk calculations, backtesting and a journal. It does **not** place broker orders.

## Workspace interface

The market desk presents the delayed COMEX price, closed-candle timestamp in
Malta time, formula readiness, macro context and timeframe alignment. Use the
workspace tabs to reach the pre-trade desk, futures connections, news calendar
and alerts, forecasting and factor logs. Mobile has five bottom navigation
targets, with account sync and update options in the top-right menu. Styling is
bundled locally during the production build; external market data and TradingView
charts still require connectivity.

## Run locally or on a continuously available server

```sh
npm install
npm run lint
npm test
npm run build
npm start
```

Open the configured server port (default 3000). The Android and PWA builds also
support direct client-side feeds; individual sources may be unavailable due to
network or CORS restrictions.

### Connect NinjaTrader MCP (read-only)

Use a desktop browser at the running Node application. Set `APP_URL` to the exact
HTTPS origin (e.g. `https://your-host.example`); for local testing the default is
`http://localhost:3000`. Restart the server after changing it. The public
callback is `/auth/ninjatrader/callback` on that origin. The standalone APK
cannot host the server-side OAuth session; use the hosted web app.

Open Market desk → Futures & feed → NinjaTrader MCP → Demo → Connect. OAuth discovery and dynamic
client registration use the official MCP SDK; no manually registered client
ID or secret is required. In NinjaTrader's browser consent, enable **Market Data**
and **View Contracts** read access, leaving trading, alert management and risk
changes disabled. The server verifies the presence of the required read-only MCP
tools after authorization, binds authorization and refresh tokens to the exact
Demo/Live resource, and never sends tokens to the frontend. Sessions are held
in process memory and must be reauthorized after a server restart. Live and
Demo are separate. The sign-out button removes local authorization state; revoke
server-side permissions in NinjaTrader authorized apps if desired.

Demo: `https://mcp-demo.tradovateapi.com/mcp`; Live:
`https://mcp-live.tradovateapi.com/mcp`.
The broker panel polls read-only snapshots and completed candles every 30 seconds,
shows quote timestamps and a candlestick chart from the exact selected fixed-expiry
GC contract. It requires valid completed candles and a provider quote timestamp
before producing broker research analysis. Optional server variables
`NINJATRADER_GC_SYMBOL` and `NINJATRADER_MGC_SYMBOL` pin exact supported futures
symbols; automatic selection is an expiry-based candidate, not a liquidity
guarantee. MCP is not a continuous WebSocket stream, and exchange market-data
entitlements still apply. The public rolling GC=F scanner remains separate;
verified real-time trade-alert dispatch has not been enabled.

Official documentation: https://docs.ninjatrader.com/mcp/connect

### TradingView MCP — personal, on-demand research only

Open **TradingView MCP** in the sidebar (Research on mobile). The research desk prepares a prompt for
GC, MGC or spot-gold comparison, with a one-call connection diagnostic, chart review, high-impact USD
calendar in Malta time, Pine compilation, or historical Pine backtest. The
prompt and official setup/configuration can be copied to your personally
connected AI client. None of the market data or authentication is imported into
Gold AI Commander. This feature does not connect TradingView to the signal engine,
create alerts, write to your account, poll endpoints, or place trades.

1. In a personally used MCP-compatible AI client, add the official Streamable
   HTTP server `https://mcp.tradingview.com/mcp` and authorize your TradingView
   account (a supported paid TradingView plan is needed; no Firebase upgrade).
2. In Codex, the page provides a sample `config.toml` server entry with a
   read-only tool allowlist. Add it to your personal configuration, then run
   `codex mcp login tradingview`. Do not commit credentials or tokens. Restrict
   other clients to read-only research tools and disable model training on chats
   that access TradingView data.
3. Select **Verify connection** and copy the diagnostic into your authenticated
   personal AI client. It requests one small read-only OHLCV response, verifies
   the actual returned exchange-qualified symbol, candle-open timestamp and
   provider data-mode notice. Authentication and returned data are not shared
   with the APK. If the provider notice is missing or the tool fails, the
   connection/feed mode is unverified. Then use an individual research prompt.
   A continuous front-month
   symbol is not an executable fixed-expiry futures quote.

See the [official MCP documentation](https://www.tradingview.com/mcp/docs/) and
[TradingView terms](https://www.tradingview.com/policies/). MCP quota, exchange
entitlement, permitted personal-use restrictions and data delay apply. Raw
market-data export, automated signal decisions and continuous feeds are not
supported. Use an independently licensed data provider for those features.

### Alerts

- All timeframe alerts use the same seven-gate rules and completed candles.
  Fresh price, multi-timeframe and macro snapshots, a bounded proxy basis and
  an EMA confirmation near the indicative entry are necessary. Raw indicator
  verdicts are watchlist context only; formula scores are not win probabilities.
- A confirmed alert includes indicative entry, stop, targets, invalidation and
  timestamp. The app logs confirmed transitions and deduplicates candle IDs.
  Confirm the actual broker symbol, quote, contract size, spreads and news
  context before placing a manual trade.
- Browser/app audio works while the app is running and audio is enabled.
  Staying on another in-app section does not unmount the signal scanner.
  Phone sleep/OS suspension can still pause the client.
- For alerts when the app is closed, run the **Node server continuously** and
  configure optional Telegram delivery using environment variables:
  `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`, and optionally `ALERT_POLL_MS`
  (default 60 seconds; minimum 30, maximum 300 seconds).
  Set these as private server environment variables, never in the frontend or
  committed source. Create your bot and start a chat with it before setting
  the target chat ID. The monitor blocks unverified trade alerts and sends selected
  USD event reminders up to 15 minutes before release. Nothing is sent unless
  both Telegram settings are present. Deduplication is in memory on the
  hosted monitor; restarting it may repeat a still-active alert.
- A Dockerfile is included for a continuously available Node hosting service.
  The APK alone does not provide 24/7 background delivery.

### Market data

The primary scanner, signal calculations, event research, chart and TimesFM
jobs use COMEX rolling futures (Yahoo Finance `GC=F`). All five scanner timeframes
require at least 200 completed, valid OHLC bars; quote timestamps are provider
timestamps, not generated locally. 4-hour bars are UTC-aggregated from hourly
bars with real session gaps preserved. No crypto token or spot replacement is
used. PAXG remains an explicitly selected historical backtest comparison only.

**Public GC=F is delayed research, not a licensed real-time GC/MGC contract feed.**
A directional score or indicative entry is not an executable alert. Confirmed
trade dispatch is blocked; calendar/news notifications remain independent. The
read-only NinjaTrader connection panel is separate and does not authenticate
the main execution gate. The pre-trade desk estimates integer GC/MGC contracts
against manual settings; no broker account, drawdown or exposure is certified.
The standalone spot calculator remains separate from futures risk sizing.

TimesFM runs on completed COMEX bars, forecasts trading-bar horizons instead
of invented wall-clock timestamps, rejects legacy proxy results, and remains
experimental. The walk-forward results do not prove profitability.

### Economic calendar

Selected major scheduled US releases (CPI, PPI, employment, JOLTS, employment
costs, PCE, GDP, FOMC and Beige Book) come from the public [BLS calendar](https://www.bls.gov/help/hlpiCAL.htm),
[BEA calendar](https://www.bea.gov/news/schedule/icalendar) and
[Federal Reserve calendar](https://www.federalreserve.gov/newsevents/calendar.htm).
The app converts published times to Europe/Malta, including DST. It shows
unavailable/partial sources explicitly; it does not invent forecast, actual or
previous figures or extrapolate a trade direction from an event. Unscheduled
news and selected speeches are not comprehensively covered. Verify all releases
with the official source.

## Tests

`npm test` exercises confirmation, stale/missing data rejection, alert
transitions, calendar parsing and time zone conversion using deterministic
fixtures. It does not certify performance or live delivery.


## Historical futures strategy research

The Backtester defaults to public Yahoo Finance COMEX `GC=F` historical OHLCV, with an explicit optional `PAXG_PROXY` market. The `market=GC_FUTURES` API never silently falls back to crypto proxy data. The feed requests 60 days for 5/15-minute bars, two years for hourly and UTC-aggregated 4-hour bars, and ten years for daily bars, subject to provider availability. Invalid/empty rows, appended quote snapshots and bars not complete as of the delayed feed timestamp are excluded; irregular historical session bars are retained. Session-short 4-hour buckets are reported. Yahoo is a rolling futures research series, not verified fixed-expiry broker tick/bid/ask data or a roll-adjusted dataset. Backtesting uses simplified fractional risk sizing and closed-trade drawdown, not exchange contract or prop-firm evaluation simulation; stop gaps use the worse next available opening price. For execution research, obtain entitled fixed-expiry GC/MGC data and spreads/commissions from your broker. No live orders are placed.

### Private COMEX data connection (Massive)

The Market feed screen optionally displays exact-expiry COMEX GC one-minute OHLCV bars sourced from Massive's documented futures contracts and aggregate endpoints. This is a private, read-only research display, not a WebSocket/tick stream or a source for the existing strategy, news alerts or backtests. Freshness refers to completed exchange bars and never to the time a request was made.

1. Confirm with Massive and the exchange that your intended use (including any prop firm, automated analysis, mobile/private access or non-display use) is licensed. See https://massive.com/pricing and https://massive.com/docs/rest/futures/contracts.
2. On your private Node host, securely set environment variables (never commit these values or put the provider API key in an APK):
   - `MASSIVE_PRIVATE_FEED_ENABLED=true`
   - `MASSIVE_API_KEY`: your authorized Futures API credential
   - `MASSIVE_GC_CONTRACT`: exact active GC contract as listed by the contract endpoint (review ahead of expiry; no automatic roll)
   - `MASSIVE_FEED_MODE=historical`, `delayed` or `realtime` according to the confirmed entitlement (8-hour historical, 10-minute delayed, or real-time source candles respectively).
   - `MASSIVE_FEED_ACCESS_TOKEN`: generate a high-entropy private passcode, e.g. `openssl rand -hex 32`.
3. Run `npm run build && npm start`. With licensed feed enabled the default listening address is loopback. For private remote access, terminate TLS at an authenticated/private HTTPS reverse proxy; configure network access, and use `HOST` only if a trusted deployment requires it. Do not expose the unencrypted Node port to the internet. To allow Android WebView cross-origin requests, explicitly configure `MASSIVE_APP_ORIGIN=https://localhost` and confirm your deployed app origin; the default is same-origin only.
4. Open Market feed → Private feed settings; enter the secure private host address (or leave blank on the same origin), then your private access passcode, not the vendor API key. Data and passcode are kept only in session memory; the server's 30-second memory cache is not a public data endpoint.
5. Check the contract, last completed candle time, data mode and freshness. A failed, unauthorized, stale or incorrectly configured feed must not be used for a trading decision. No simulated price is substituted. Existing scanner remains delayed research.

No paid account has been provisioned and live vendor connectivity requires your actual entitlements and credentials. Free historical data is suitable for initial connection tests, not live news trading.

### On-screen notification centre

The top-right bell opens a local, device-specific notification inbox across all app pages. Eligible notices are also shown as pop-ups, independent of sound, and unread history is persisted locally (up to 100 records; deduplication history is bounded). Use **Test notification** to verify the visual path without generating a trade alert. Sound can be muted independently. News and calendar reminders can be toggled in the inbox.

- Gold headlines: only high-impact items published in the preceding 15 minutes, from a fresh available news response; headline sentiment is research, not a trade call.
- Calendar: reminders within 15 minutes before an official scheduled release and during the first five minutes after its scheduled time. The actual release or figures are not verified by a calendar reminder.
- Research watch: a fresh delayed GC=F 15-minute strong directional technical-bias change (not a confirmed trade, entry target, or signal validation).
- Confirmed trading alerts remain blocked without verified eligible fixed-expiry quotes and all existing strategy conditions. No threshold or trading safeguards were relaxed to produce more alerts.

Notifications are foreground/in-app. Keep Aurum open and connected to its sources. Android/iOS background or lock-screen push delivery is **not** implemented by this feature; browser/mobile operating systems can suspend timers. Feed failure displays an unavailable state rather than invented news or signals. The current research scanner remains separate from the optional private market-feed view.

## Tauric market intelligence & TimesFM research upgrades

Aurum can use the Tauric REST API as an **independent private research provider**, not an executable futures/CFD quote. The existing broker/live alert gates remain unchanged. The research panel includes observed-time continuous COMEX quotes, finalized 15m/1h candles (latest exact-contract segment only), cross-asset snapshots, weekly managed-money positioning and cited news. Missing, stale, unfinalized or conflicting data are withheld or explicitly labeled. Tauric's documented feed has no futures bid/ask and its latency is not verified by a connected test. Market news is not a verified economic-release consensus feed. See [Tauric data documentation](https://docs.tauric.ai/) and [terms](https://tauric.ai/terms).

**Private setup (no Google billing or NinjaTrader sign-in is required for Tauric research):**

1. Create your own Tauric account and obtain the authorized API credential in its account settings. Confirm applicable data terms and coverage. Keep the provider key in the Node server's secret environment, never the APK, browser, GitHub public branch, or client logs.
2. Configure server environment: `TAURIC_RESEARCH_ENABLED=true`, `TAURIC_API_KEY`, `TAURIC_ACCESS_TOKEN` (a separate high-entropy private passcode; generate with `openssl rand -hex 32`), and optionally `TAURIC_GOLD_ROOT=XCEC:GC` (use a venue-qualified root from instrument discovery if required). `TAURIC_APP_ORIGIN` may be set to one exact trusted HTTPS app origin for cross-origin access; default same-origin. A configured private feed makes Node bind to loopback by default; private HTTPS reverse proxy for remote access. No public raw data redistribution.
3. Run `npm run build && npm start`. In **Gold futures → Tauric research → Private research connection**, enter your private app connection address and private access passcode, not your Tauric key. The passcode stays in tab/session memory only. Research polling is every five minutes, with shared server caching, provider time and explicit partial-failure states.
4. Optionally install the pinned TimesFM 2.5 Python worker (`timesfm_service/requirements.txt`) and run it using the same authorized server environment and a private output file outside the Git repository. Set `TAURIC_FORECAST_FILE` to that file in the Node server environment. The model stays warm and updates at most every 15 minutes; the desk displays a private forecast only if the identity, contract, most recent finalized candle, price and freshness match. No forecasts drive trade execution or confirmed alerts. See the [TimesFM setup](timesfm_service/README.md).

TimesFM 2.5 now uses 512 context bars and shared 15m/1h/4h horizons of 4/6/6 completed trading bars. The volatility and range-aware bias is an **unvalidated research hypothesis**, not a proven improvement. The backtest uses next-bar open entries, non-overlapping windows, a fixed round-trip cost assumption, last-close and momentum baselines and reports uncertainty coverage; it cannot represent real latency, spread, intrabar drawdown or prop-account rules. Old reports are labeled as previous methodology until a new workflow report is available. TimesFM 3.0 has a separate, opt-in offline comparison tool only, with distinct quantile schema and optional point-in-time historical covariates. Its downloadable weights must not be used in production or revenue-generating decisions under [Google's model license](https://huggingface.co/google/timesfm-3.0-pytorch/blob/main/LICENSE); an authorized paid Google Cloud path is needed for production 3.0. No billing is activated by this change.


### Gold specialist research and TimesFM 3.0 challenger

The authenticated Tauric panel now includes five deterministic, source-timestamped
specialist checks for macro, news/calendar, technical, quantitative and risk
context. They implement the research separation used by TradingAgents without
requiring an LLM call every time the app refreshes. They do **not** generate an
executable trade, claim a verified live feed, or stand in for the actual
TradingAgents CLI.

The Tauric client reads API 2.x/3.x market-view arrays and nested news-search
articles while retaining compatibility with older envelopes. Default GC root is
venue-qualified COMEX; verify your account coverage. Optional
`TAURIC_SILVER_ENABLED=true` requests a separate verified silver quote and may
consume additional data allowance. No crypto or alternate instrument is used.

To collect real historical covariates, create a restricted external directory
on the private Node server (e.g. `mkdir -m 700 ~/.aurum/evidence`) and set the
absolute path in `TAURIC_CAPTURE_DIRECTORY`. This explicitly activates a
15-minute background collector using your authorized existing Tauric account,
even when the app is closed, as long as the Node server is running. It shares
the provider cache with the research screen; expect calls against your account
allowance. Daily private JSONL files contain numeric source observations and
actual receipt times, not credentials or headlines. Protect, retain or delete
this archive according to your data subscription terms. No historic rows are
fabricated, and app/APK installation alone does not start the server.

For the official [TradingAgents v1.0.4](https://github.com/TauricResearch/TradingAgents/releases/tag/v1.0.4)
research brief, install the reviewed upstream release on the private machine
(`npm install -g @tauric/tradingagents@1.0.4`). Use a private CLI config directory,
an authorized Tauric model ID from your account and the existing private key.
Run one explicitly metered question; sync and automatic updates are disabled:

```bash
python research/run_tradingagents.py --ack-metered-research \
  --model 'tauric/YOUR_AUTHORIZED_MODEL_ID' \
  --home "$HOME/.aurum/tradingagents" \
  --output "$HOME/.aurum/agent-report.json"
```

Set `TAURIC_AGENT_REPORT_FILE` on the Node server to the absolute report path.
The app displays only a recent validated-envelope, unverified AI brief inside
the authenticated panel. It is not parsed into signals. This command is never
run by a browser, public workflow or automated schedule; provider charges may apply.
The package, account login and upstream query have not been verified without
your credentials. The separate deterministic checks work with data access alone.

TimesFM 3.0 offline and official BigQuery managed research setup:
see [TimesFM research guide](timesfm_service/README.md).
No cloud billing is enabled automatically.
