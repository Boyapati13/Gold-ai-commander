# Aurum Gold Desk — Security Rules Specification

## Data Invariants
1. Every document under `/users/{userId}` belongs strictly to `request.auth.uid == userId` with `request.auth.token.email_verified == true`.
2. User PII (`email`) is isolated in `/users/{userId}/private/account` and never exposed to any other user or unauthenticated caller.
3. Trade journal records (`/users/{userId}/trades/{tradeId}`) and confirmed signal alerts (`/users/{userId}/alerts/{alertId}`) enforce `uid == userId`, bounded string/numeric types matching `firebase-blueprint.json`, `id` regex `^[a-zA-Z0-9_\-]+$`, and immutable `uid` and `createdAt` (`request.time`).
4. Closed trades (`WIN`, `LOSS`, `BREAKEVEN`) cannot have their outcome mutated after closure (only `OPEN` trades can transition to a terminal state).
5. Unknown keys ("shadow fields") and unverified writes are rejected at all paths by a default-deny catch-all rule (`match /{document=**}`).

## Adversarial Payloads Checked ("Dirty Dozen")
1. Unauthenticated read/write to `/users/uid1/trades/t1` -> DENIED
2. Authenticated unverified email (`email_verified: false`) write -> DENIED
3. Cross-tenant read/list of `/users/victimUid/trades` by `attackerUid` -> DENIED
4. Identity spoofing (`uid: "victimUid"` inside payload written to `/users/attackerUid/trades/t1`) -> DENIED
5. Shadow field injection (`isAdmin: true` or `role: "admin"` added to user profile or settings) -> DENIED
6. Oversized string DoS (`strategy` > 160 chars or `notes` > 1000 chars or path `{tradeId}` > 128 chars) -> DENIED
7. Invalid document ID poisoning (`tradeId` containing slashes/spaces or invalid regex) -> DENIED
8. Invalid enum value (`preferredSymbol: "BTC"` or `asset: "EURUSD"` or `status: "CHEAT"`) -> DENIED
9. Negative or NaN risk bounds (`accountBalanceUsd <= 0`, `maxContracts <= 0`, `entryPrice <= 0`) -> DENIED
10. Backdated/forged `createdAt` or `updatedAt` != `request.time` -> DENIED
11. Reopening or mutating an already closed trade (`existing().status == 'WIN'` -> `update`) -> DENIED
12. Querying `list` on `/users/{userId}/trades` where stored `resource.data.uid != request.auth.uid` -> DENIED
