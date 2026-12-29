# Private NinjaTrader Desktop → Aurum Gold Desk

Read-only market research. This integration does not use a NinjaTrader password,
MCP OAuth, third-party quote API, Firebase billing or order permissions. It
requires your own authorized NinjaTrader Desktop data subscription and permission
to display that data on your own devices. Do not share the feed publicly.

## 1. Prepare NinjaTrader 8 on Windows

1. Open a separate **one-minute, Last** chart of the exact GC or MGC futures
   contract you already receive. Load at least five trading days of data.
   Do not use a continuous symbol or Playback.
2. In Control Center → Tools → Instruments, edit the GC or MGC instrument and
   set its merge policy explicitly to **DoNotMerge**; note the original setting
   first, then reload the chart. The publisher rejects Global/merged settings.
   This changes the instrument's historical data behavior, not your data
   subscription or orders.
3. Review the source [AurumGoldDesktopFeed.cs](ninjatrader/AurumGoldDesktopFeed.cs).
   Run the reviewed helper `desktop/Install-AurumIndicator.ps1` or copy it into your NinjaTrader 8 user-data folder,
   ordinarily Documents\NinjaTrader 8\bin\Custom\Indicators.
   You can locate the real user-data folder if Documents is redirected.
   Open Control Center → New → NinjaScript Editor, inspect the source and compile
   (F5). This transparent source-only install is not a vendor-signed ZIP or DLL.
   If a compile error occurs, stop and send the error text; do not disable
   NinjaTrader security controls or install unknown assemblies.
4. Add **AurumGoldDesktopFeed** to the 1-minute chart via Indicators. Use just
   one publisher for the contract. NinjaScript Output should show
   "Aurum: read-only publisher active for ...". Keep the chart and laptop running.
   To stop, remove the indicator. Its old export is automatically marked stale.

The publisher writes bounded, atomic JSON history and quote snapshots to
%LOCALAPPDATA%\AurumGoldDesk\ninjatrader. History is written only on a new closed bar; a small heartbeat/quote file updates once per second. Together they include completed candles (up to
3,600) and the most recent locally received quote updates; no passwords, account
numbers, order data or trades are exported. Data arrival time is not exchange
timestamp or proof of a real-time entitlement. A simulated or delayed source
must never be treated as an executable feed. UTC conversion uses the configured
NinjaTrader display zone, excludes DST-ambiguous timestamps, and never fills gaps.
Do not place orders or modify an automated strategy through this integration.

## 2. Open Aurum on the same laptop

Download or clone this repository. Install Node.js 22 if needed. From the
checkout, run the reviewed script in Windows PowerShell:

    .\desktop\Start-AurumDesktop.ps1

If your Windows policy blocks local scripts, open the script to review it and
use your organization's permitted method to run it; do not bypass restrictions.
Enter the exact chart contract (shown in NinjaTrader) when prompted. Copy the
fresh session passcode displayed locally. Keep the server running.
Open http://127.0.0.1:3000 in your laptop browser, choose **Market feed → Private
feed settings**, leave the address blank and enter the passcode. The source
must say NinjaTrader Desktop and the exact expiry. No placeholder price is used.

The market feed panel shows completed 1-minute candles and recent last/bid/ask
receipt times, plus 5m/15m technical research after 200 complete time-aligned
bars per timeframe. Old quotes, future, crossed quotes, missing bars, wrong
contract and incomplete bars cannot masquerade as fresh. Strategy dispatch,
news alerts, existing public research, and automatic execution gates remain
separate. No trades are enabled.

## 3. Android (optional, after the laptop works)

Use a private HTTPS connection that you control, e.g. Tailscale Serve. Install
Tailscale on your own Windows and Android devices, sign them into the same
personal tailnet, restrict access to your own devices, and enable HTTPS
certificates if prompted. Do not use Tailscale Funnel, public port forwarding,
or a public tunnel. Verify the provider's personal data-sharing terms first.

With the laptop's Aurum server running, in a separate PowerShell window:

    tailscale serve --bg 3000

Copy the private HTTPS URL printed by Tailscale. On Android connect Tailscale,
install the updated Aurum APK, open Market feed → Private feed settings,
enter that exact HTTPS origin (without a path) and your local session passcode.
The feed is private to your permitted tailnet devices and passcode holders.
The Windows server is bound to loopback; no router port needs to be opened.
The passcode is kept only in the app session and regenerated at each launcher
restart. A sleeping laptop, disconnected chart, stopped server or private
network outage stops data. The mobile app cannot replace NinjaTrader.

Official docs: https://static.ninjatrader.com/support/helpGuides/nt8/how_bars_are_built.htm
and https://tailscale.com/docs/reference/tailscale-cli/serve.

## Verification

The Node market-data parser, authentication and aggregation can be tested
using synthetic fixtures with `npm test`. The indicator must still be compiled
and tested inside **your** Windows NinjaTrader 8; the project CI does not contain
NinjaTrader proprietary assemblies or a licensed desktop session. No claim is
made that the connection is already installed on your laptop. Verify the
contract, bid/ask and timestamps against your own chart before relying on data.
