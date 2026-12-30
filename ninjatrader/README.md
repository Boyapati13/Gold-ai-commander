# Desktop research bridge (phase 1)
Run on the same Windows computer as NinjaTrader 8. This is a draft, not compiled or broker tested. No orders can be placed. Existing app and read-only MCP are unchanged.

1. Install repository dependencies with npm install. Set a private random GOLD_DESKTOP_TOKEN environment variable (at least 32 characters) for both Node and NinjaTrader. Restart NinjaTrader after setting the variable. Never commit it.
2. Run node ninjatrader/desktopBridge.js from repository root. It binds only to 127.0.0.1:3011.
3. In NinjaScript Editor create a strategy named GoldCommanderBridge and replace its source with GoldCommanderBridge.cs. Compile. Use Sim101 and an exact expiry GC or MGC 5, 15 or 60 minute chart with at least 200 bars.
4. Enable strategy and open NinjaScript Output. On the next completed real-time bar it sends the latest 200 OHLCV bars to the existing computeTechnicalConfluence evaluator. Output is research only.
5. Verify the returned contract and technical results against the chart. Confirm exchange/provider permissions for this local use.

Limitations: no timestamp/freshness verification, no multi-timeframe seven-gate confirmation, no TimesFM, no account risk guardian, no order execution, no dashboard wiring, no live trading. The bridge does not certify feed entitlement or real-time versus delayed data. Do not treat its verdict as a confirmed trade signal. Next phase requires timestamp validation, licensed data, complete confirmation gates and independent simulation execution tests.
