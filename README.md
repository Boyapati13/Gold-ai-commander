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
used. Backtesting also uses COMEX only.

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

The Backtester uses public Yahoo Finance COMEX `GC=F` historical OHLCV only, started explicitly with Run Backtest. The API rejects cryptocurrency proxies. The feed requests 60 days for 5/15-minute bars, two years for hourly and UTC-aggregated 4-hour bars, and ten years for daily bars, subject to provider availability. Invalid/empty rows, appended quote snapshots and bars not complete as of the delayed feed timestamp are excluded; irregular historical session bars are retained. Session-short 4-hour buckets are reported. Yahoo is a rolling futures research series, not verified fixed-expiry broker tick/bid/ask data or a roll-adjusted dataset. Backtesting uses simplified fractional risk sizing and closed-trade drawdown, not exchange contract or prop-firm evaluation simulation; stop gaps use the worse next available opening price. For execution research, obtain entitled fixed-expiry GC/MGC data and spreads/commissions from your broker. No live orders are placed.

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

## TimesFM research

TimesFM 2.5 uses 512 context bars and 15m/1h/4h horizons of 4/6/6 completed trading bars.
The existing volatility/uncertainty policy remains a research hypothesis, not a proven trading edge.
The application preserves chronological backtesting, forecast freshness, forward validation,
and simple last-close, momentum and range benchmarks. No forecast authorizes trades or
confirmed alerts. TimesFM 3.0 remains an optional offline challenger, with point-in-time
CSV covariates, and an explicitly authorized Google BigQuery research path. No billing is
enabled automatically. See [TimesFM research guide](timesfm_service/README.md).

### Personal Tauric research (bring your own key)

In **Market feed → Tauric · Personal API key**, enter your own key and choose a separate unlock passphrase (at least 12 characters). The app encrypts the key with AES-256-GCM and a PBKDF2-SHA-256 derived key (600,000 iterations, random salt and IV), then saves only the encrypted record in local storage, scoped to the current signed-in profile or guest profile. No key is synced to Firebase, stored in the repository, sent to the app server, or included in the APK. Lock, remove, or re-enter the key from the same panel. It locks when leaving the panel, changing accounts, or backgrounding the app; the passphrase is needed again. Clearing app/site data removes the vault. This is passphrase encryption, not a hardware-backed Android Keystore; an unlocked or compromised device/app context can still access the key.

Read-only requests go directly to `https://api.tauric.ai` (native Capacitor HTTP on Android, browser fetch on HTTPS web). A browser may be blocked by Tauric CORS; there is deliberately no shared proxy fallback. Account verification, the COMEX continuous quote, cross-asset gauges, CFTC positioning, and cited gold headlines are separate from the live trading feed, alerts, and TimesFM. Data is held in memory while the panel is open and unlocked. No background collection, account AI calls, automatic order execution, or claimed trading accuracy improvement. Actual API entitlements and device connectivity must be confirmed with your own key. Respect the provider's data usage terms and quotas.

### Focused gold-only operation

The market desk shares one multi-timeframe COMEX scanner with the futures view and pre-trade checklist. Broker and event-study requests run only while their futures tab is open; TimesFM research loads when requested. News, the calendar, and research-watch polling remain mounted across app navigation for in-app notifications. Historical strategy testing starts only on request, and the previous crypto-token backtest option is no longer available. Manual futures risk estimates are based on entered values only; there is no verified broker-account permission verdict or assumed intraday margin. The optional market-data integrations remain read-only.

### Gold news strategy lab (Backtesting → Run news backtest)

A frozen, research-only comparison for major scheduled USD releases (CPI, NFP,
PCE, PPI, GDP and FOMC). It uses the official BLS/BEA/Fed calendar and completed
public GC=F five-minute history, with **no** TimesFM or Tauric credentials.
It rejects missing/duplicate bars and overlapping releases, measures 30 minutes
of pre-release range/volatility, confirms two closed post-release bars and
delays entry one additional bar. The candidate requires a range break and
follow-through, vetoes chase/volatility and excessive assumed costs, then
compares with simple post-release momentum on the same eligible events.
Both use fixed 1.5× pre-event average true range stop, 2R target, 60-minute
post-release cutoff, stop-first ambiguous bars, gap-stop pricing, 0.08%
round-trip costs and a doubled-cost stress scenario on the same selected trades.
The chronological 60/40 split reports event counts, no-trade reasons, loss
and expectancy in R, profit factor and adverse excursion from the prior
closed-trade peak. Undefined metrics remain null. No promotion or orders.

This is scheduled-event research, not verified historical news-arrival timing,
real executable prices, tick-level slippage/drawdown or a prop-firm simulation.
The public five-minute history has limited depth; overlapping releases are
excluded (including clustered FOMC and same-time inflation/jobs reports).
The entire recent calendar may not be historically complete. A minimum of 30
holdout trades only permits further research review, never live execution.
The regular technical alert dispatcher also fails closed for missing/stale/
partial calendars and within ±15 minutes of selected scheduled releases.

### Strategy validation and actual-fill journal (development-only-v2)

The technical strategy comparison uses 205 warm-up bars then ranks candidates
using the first 60% of the remaining bars only. At least 20 trades, positive
net expectancy and a defined profit factor above 1 are required to select a
candidate. Only that candidate is evaluated on the reserved last 40%, once at
the entered cost and once at doubled cost. A minimum of 30 holdout trades and
positive results under both costs permits further forward review, not promotion.
The same repeatedly inspected holdout is not an independent forward test.
Signal exits fill on the next bar open; protective stop/target ambiguity is
stop-first. Position risk includes estimated round-trip cost; gap losses may
still exceed it. Profit factor is undefined when gross loss is zero. UTC
intraday session strategies are not compared on 4H or daily bars.

The news strategy lab accepts a **local JSON archive** (format in the UI)
containing licensed historical 5m OHLC, all scheduled event conflicts and
optional point-in-time initial-release actual/consensus values. The surprise
overlay compares a predeclared macro-direction hypothesis with momentum on
the same timestamp-eligible events. Values without pre-release consensus or
actual arrival by the 10-minute confirmation cutoff are excluded from the
overlay. The archive is processed in memory on the device; its authenticity,
coverage, price basis and licensing are the user's responsibility.

XAUUSD planning requires estimated spread, slippage, commissions, leverage,
free margin, contract size/lot step and (in prop-firm mode) remaining daily and
total loss headroom. It floors lot size to the entered increment and caps
estimated loss by the smallest risk allowance after the reserve. It cannot
guarantee stop fills or prop-firm compliance. Journal exits must be recorded
using actual filled price and cash fees, with outcome determined by net P&L;
historical entries created under previous versions may contain assumed fills.
Custom ounces-per-lot are stored in the optional contractSizeOz journal field.
Deploy the updated Firestore rules before using nonstandard contract sizes with
cloud sync. Standard 100-oz lots are backward-compatible.

NinjaTrader broker snapshots show explicit delayed/unknown/stale status and
bid/ask spread. A recent snapshot is still read-only and not a verified
executable feed. Screen alerts require the app to stay open; no native
background push was added. No automatic orders, paid provider activation or
changes to TimesFM model licensing are included.


## NinjaTrader Desktop direct feed (Windows + Android)

For a licensed NinjaTrader 8 Desktop chart, see [desktop setup](desktop/README.md).
The source-only NinjaScript publisher exports fixed-expiry GC/MGC one-minute
OHLC and recent received quotes to a local file. The Windows application reads
it through the existing authenticated private market feed route, and the optional
Android connection works through a private HTTPS network. No trading permissions,
MCP OAuth or paid hosting are required for the local bridge. Receipt times and
technical research are not proof of a real-time entitlement, executable prices
or a validated strategy. Never expose the feed publicly. Windows indicator
compilation and licensed device testing must be performed on the user's laptop.
