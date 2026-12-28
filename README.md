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
