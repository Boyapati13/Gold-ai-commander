# Aurum Market Intelligence and Reaction Engine

## Objective
Independent, continuously hosted gold futures research and decision support. No automatic orders in this phase.

## Delivery gates
1. Data contracts: UTC timestamps, source, instrument and contract expiry, availability timestamp, revision, freshness and entitlement. Reject missing or stale data; never silently substitute PAXG for GC/MGC.
2. Official NinjaTrader MCP: verify OAuth discovery, scopes, tool schemas, rate limits and data entitlements using an eligible demo account. Read-only allowlist; secrets server-side. Distinguish snapshots from streaming and delayed from real-time data.
3. Persist raw immutable observations and economic releases with point-in-time forecasts, actuals and revisions. Use official BLS, BEA, Fed, Treasury, FRED and CFTC sources where applicable. Forecast consensus needs a separately licensed source.
4. Event studies: completed futures observations before and after releases, 1/5/15/30/60 minute horizons, signed returns, excursions, sample counts, uncertainty and missingness. Record session in exchange timezone with DST and holiday calendars. Avoid overlapping events and contract rolls.
5. Conditional research: stratify by event surprise, volatility, session and macro regime; walk-forward splits, no lookahead, costs, slippage and multiple-testing controls. Compare with simple baselines.
6. Independent risk guardian: FundedNext MCP read-only OAuth, verified current account rules, fail closed on missing account state. No execution until separate written permission and simulation validation.
7. Operations: persistent database, authenticated dashboard, bounded polling, retry/backoff, health checks, alerts, restart recovery and audit logs. APK is a control surface, not a 24/7 host.

## Acceptance
Every actionable output must carry source, timestamp, instrument, freshness and evidence. No invented values or confidence scores. Research statistics are not win probabilities. Demo integration and tests must pass before deployment.

## Initial scope
A pure event-reaction research module and deterministic tests. No credentials, live data, dashboard changes or broker execution in this initial branch.
