# Gold AI Commander / Aurum Gold Desk

A manual gold trading decision-support application: market monitoring, rule-based
setup confirmation, independent TimesFM forecasts, economic news and alerts,
risk calculations, backtesting and a journal. It does **not** place broker orders.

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
  the target chat ID. The monitor sends confirmed setup alerts and selected
  USD event reminders up to 15 minutes before release. Nothing is sent unless
  both Telegram settings are present. Deduplication is in memory on the
  hosted monitor; restarting it may repeat a still-active alert.
- A Dockerfile is included for a continuously available Node hosting service.
  The APK alone does not provide 24/7 background delivery.

### Market data

Technical analysis uses Binance PAXGUSDT completed candles; DXY, US 10Y and
COMEX are macro snapshots from Yahoo Finance. PAXG is a **gold-token proxy**, not
a tradable CFD or futures quote for your broker. The app blocks dispatch on
expired/missing snapshots and excessive PAXG/COMEX basis. Normal Chicago futures
session hours are considered; exchange holidays and broker-specific market
hours must be verified independently. It does not claim exchange-grade feeds.

TimesFM is a separate forecasting context, not a calibrated probability or
a prerequisite for a technical signal. Its historical PAXG results are
experimental and do not establish profitability.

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
