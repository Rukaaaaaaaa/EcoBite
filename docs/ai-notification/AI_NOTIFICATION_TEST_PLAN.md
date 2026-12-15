# AI Notification — Test Plan (design only, nothing executed)

Companion to [AI_NOTIFICATION_SPEC.md](AI_NOTIFICATION_SPEC.md) and the [data dictionary](AI_NOTIFICATION_DATA_DICTIONARY.md). All tests below are **PROPOSED**; none exist or have been run.

## 0. Conventions and tooling (`EXISTING_VERIFIED`)
- Unit: vitest, colocated `*.spec.ts` (e.g. `backend/src/domain/domain.spec.ts` pattern). Pure rule engine → no database, no Nest.
- Integration/e2e: vitest e2e config (`backend/vitest.config.e2e.ts`), whole app on in-memory MongoDB, as `backend/test/app.e2e-spec.ts`. Payments resolve via the dev route there.
- Clock: all functions take `now` (as `checkout(..., now)` already does); tests never use the real time. Business TZ `Asia/Ho_Chi_Minh` (UTC+7, no DST).
- Provider: `FakeNotificationProvider` (records calls, scriptable results). **No real FCM in automated tests.**
- Test names use the IDs below so they trace to the spec.

Fixtures (illustrative): area `area_cau_giay`; restaurant `res_01` (area Cầu Giấy); bag `bag_01` (`left 3`, window 16:30–21:30); users `U1` (area Cầu Giấy, opted-in, 1 active token), `U2` (Đống Đa), `U3` (no area), `U4` (opted out), `U5` (no token), `U6` (2 tokens). Order `O1`: `paid`, slot today 18:30.

## 1. Unit — new-bag decision (`decide`, UC-1)

| ID | Input | Expected | Reason |
| --- | --- | --- | --- |
| T-B-01 | bag_01, U1, now 15:00 | `send` | all rules pass |
| T-B-02 | U2 (Đống Đa) | suppress `area_mismatch` | area ≠ restaurant area |
| T-B-03 | U3 (no area) | suppress `user_no_area` | cannot match |
| T-B-04 | restaurant without `areaId` | suppress `restaurant_no_area` (all users) | data gap |
| T-B-05 | `left = 0` | suppress `bag_sold_out` | unavailable |
| T-B-06 | `left = 1` | `send` | boundary: last bag still valid |
| T-B-07 | now = `pickupWindow.end` exactly | suppress `bag_window_over` | boundary: end is exclusive |
| T-B-08 | now = end − 1 min | `send` | boundary |
| T-B-09 | U4 opted out | suppress `opted_out` | consent |
| T-B-10 | U4 has no preference doc, default `bagAlerts=false` | suppress `opted_out` | default policy (D-N3) |
| T-B-11 | U5 no token | suppress `no_active_token` | |
| T-B-12 | U1's only token `invalid` | suppress `no_active_token` | |
| T-B-13 | U1's token `lastSeenAt` 61 days ago (stale 60) | suppress `no_active_token` | stale |
| T-B-14 | now 21:00 / 20:59 / 07:00 / 06:59 | suppress / send / send / suppress `quiet_hours` | boundaries of 21:00–07:00 |
| T-B-15 | U1 already got 2 marketing today (cap 2) | suppress `daily_cap_reached` | cap |
| T-B-16 | U1 got 1 today; cap 2 | `send` | below cap |
| T-B-17 | last notification 119 min ago / 120 min ago (cooldown 120) | suppress `cooldown_active` / `send` | boundary |
| T-B-18 | same restaurant 359 min ago (per-restaurant 360) | suppress `cooldown_active` | |
| T-B-19 | bag id unknown | suppress `bag_not_found` | missing data |
| T-B-20 | multiple failures (U2 and sold out) | primary = first rule (`bag_sold_out`), `reasons` contains both | ordered, explainable |
| T-B-21 | UTC date vs Vietnam date: now = 2026-10-09T18:00Z (= 01:00 on 10-10 local) | `businessDate` = 2026-10-10, quiet hours applies | TZ correctness |
| T-B-22 | config override (`dailyCap=1`) | behaviour follows config | configurable |
| T-B-23 | exception inside rule (null `pickupWindow`) | suppress `engine_error`, no throw | fail-closed |

## 2. Unit — pickup reminder (UC-2)

Slot today 18:30, lead 30 min → `reminderAt = 18:00 +07`.

| ID | Input | Expected | Reason |
| --- | --- | --- | --- |
| T-R-01 | O1 paid, now 18:00:00 | `send` | boundary: reminder time |
| T-R-02 | now 17:59:59 | defer (no row) | too early |
| T-R-03 | now 18:29:59 / 18:30:01 | `send`(late tolerated) / suppress `too_late` | slot-start bound |
| T-R-04 | O1 `ready` / `preparing` | `send` | eligible statuses |
| T-R-05 | O1 `placed` | suppress `payment_not_success` | unpaid |
| T-R-06 | O1 `cancelled` (cancelled at 17:59) | suppress `order_cancelled_or_expired` | cancelled before reminder |
| T-R-07 | O1 `expired` | suppress `order_cancelled_or_expired` | |
| T-R-08 | O1 `qr_verified` / `picked_up` | suppress `order_already_collected` | already collected |
| T-R-09 | O1 paid at 18:10 (late-paid), now 18:10 | `send` immediately | late-paid, 20 min left |
| T-R-10 | O1 paid at 18:26, `minLead=5` | suppress `too_late` | 4 min left |
| T-R-11 | slot date yesterday | suppress `too_late` | past |
| T-R-12 | `pickupSlot.start = "xx"` | suppress `invalid_order_data` | invalid |
| T-R-13 | slot 21:30 (last), reminder 21:00 | `send` (reminders ignore quiet hours) | D-N4 |
| T-R-14 | user `pickupReminders=false` | suppress `opted_out` | |
| T-R-15 | reminder already sent (dedupeKey exists) | suppress `duplicate` | |
| T-R-16 | order not found | suppress `order_not_found` | |

## 3. Duplicate and idempotency

| ID | Scenario | Expected |
| --- | --- | --- |
| T-DUP-01 | `onBagAvailable(bag_01)` called twice | second run creates 0 new rows (`duplicate`), provider called once per user |
| T-DUP-02 | Reminder sweep run 3× in the same minute | exactly 1 notification per order |
| T-DUP-03 | Two sweeps concurrently (`Promise.all`) | unique `dedupeKey` ⇒ one insert wins, one provider call |
| T-DUP-04 | Same bag, next business day | new `dedupeKey` ⇒ allowed (subject to caps) |
| T-DUP-05 | `NOTIFICATION_OPENED` posted twice with same `eventId` | one row; second returns success (idempotent) |
| T-DUP-06 | Same `notificationId` opened twice with different `eventId` | `openedAt` unchanged (first wins); both events stored or dropped per spec, never double-counted in open rate |
| T-DUP-07 | Provider retry after timeout | same `notificationId`, `attempts` grows, no new row |
| T-DUP-08 | Replay after server restart | no new sends (state persisted) |

## 4. Event contract validation

| ID | Input | Expected |
| --- | --- | --- |
| T-EV-01 | Valid `BAG_VIEWED` | 201, stored, `userId` from JWT |
| T-EV-02 | Body contains `userId` of another user | ignored/rejected; stored under JWT user |
| T-EV-03 | Missing `eventId` / `type` / `occurredAt` / `schemaVersion` | 400 each |
| T-EV-04 | Unknown `type` | 400 |
| T-EV-05 | `occurredAt` not ISO, or > 5 min in the future | 400 |
| T-EV-06 | `notificationId` of another user's notification | rejected (404), nothing stored |
| T-EV-07 | Extra/PII keys in `meta` (`email`, `phone`) | stripped or 400 (whitelist) |
| T-EV-08 | Batch of 51 events | 400 (limit 50) |
| T-EV-09 | Client attempts `ORDER_PAID` / `NOTIFICATION_PROVIDER_ACCEPTED` | 400 — backend-authoritative types not accepted from clients |
| T-EV-10 | No JWT | 401 |
| T-EV-11 | `schemaVersion` 2 (unknown) | 400 or stored flagged (decide with spec) |

## 5. Integration — backend state transitions (e2e, in-memory DB, fake provider)

| ID | Scenario | Expected |
| --- | --- | --- |
| T-INT-01 | checkout → pay (dev resolve) → advance clock to reminder | one `pickup_reminder` row `provider_accepted`; payload route `/order/{id}/pickup-qr`; no pickup token in payload |
| T-INT-02 | checkout, pay, **cancel** before reminder | sweep produces no send; (optional) `suppressed order_cancelled_or_expired` |
| T-INT-03 | checkout, hold expires (`expired`) | no reminder |
| T-INT-04 | Order cancel races with send: cancel commits after decision, before provider call | pre-send re-read ⇒ `suppressed`, provider not called |
| T-INT-05 | Order `paid → preparing → ready` before reminder | reminder still sent |
| T-INT-06 | Notification module throws inside post-commit hook | `markPaid`/`cancel` still succeeds and returns the order (fault isolation) |
| T-INT-07 | Stock released by cancel (`left` increases) | **no** `bag_available` decision (not a trigger) |
| T-INT-08 | `POST /api/dev/notifications/bag-available` with `DEV_ROUTES=false` | 404 |
| T-INT-09 | Multi-restaurant checkout (2 orders, same user) | each order gets its own reminder (own `dedupeKey`) |
| T-INT-10 | Payment succeeds *after* hold ended but before sweep (existing `markPaid` raw path) | order `paid`; reminder rules apply normally |
| T-INT-11 | Logout (token revoke endpoint) then reminder | suppress `no_active_token` |
| T-INT-12 | `users` collection untouched | before/after snapshot of `users` identical (hash) |

## 6. Provider failure, retry, token invalidation

| ID | Fake provider returns | Expected |
| --- | --- | --- |
| T-PRV-01 | success | `provider_accepted`, `providerMessageId` stored, **status never `delivered`** |
| T-PRV-02 | `UNAVAILABLE` ×1 then success | 2 attempts, 1 notification, final `provider_accepted`, backoff respected (fake timers) |
| T-PRV-03 | `UNAVAILABLE` ×3 | `provider_rejected` after `maxAttempts`, no 4th call |
| T-PRV-04 | `UNREGISTERED` | token → `invalid`, **no retry**, event `NOTIFICATION_PROVIDER_REJECTED(retryable=false)` |
| T-PRV-05 | User has 2 tokens, one `UNREGISTERED`, one ok | one token invalidated, notification `provider_accepted` via the other |
| T-PRV-06 | All tokens invalid | `provider_rejected`, user then suppressed `no_active_token` next time |
| T-PRV-07 | Retry scheduled but bag sold out meanwhile | retry cancelled: `suppressed bag_sold_out` |
| T-PRV-08 | Retry would land after slot start | `suppressed too_late` |
| T-PRV-09 | Provider throws unexpected error with a token in message | logs contain no token (log capture assertion) |
| T-PRV-10 | Bulk: 500 recipients, 10 fail | 490 accepted, failures recorded per user, run completes |
| T-PRV-11 | Missing credentials in non-production | provider adapter = disabled/no-op, decisions still recorded, no crash; in production → startup error (like `SMTP_*`) |
| T-PRV-12 | Token re-registered by another user (shared device) | token row moves to new user; old user no longer receives |

## 7. Area mismatch and unavailable bags

| ID | Scenario | Expected |
| --- | --- | --- |
| T-ARE-01 | Bag in Cầu Giấy; 10 users across 4 areas | only Cầu Giấy users `send`; others `area_mismatch` counted in metrics |
| T-ARE-02 | User changes area (Edit Profile) before trigger | uses the current `selectedAreaId` |
| T-ARE-03 | Bag deleted after decision, before send | `suppressed bag_not_found` |
| T-ARE-04 | Window ends between decision and send | `suppressed bag_window_over` |
| T-ARE-05 | Content: missing `areaName` | fallback text, still sent |

## 8. Metrics calculation

Use a hand-built fixture of `notifications`, `behavior_events`, `orders`; expected values computed by hand.

| ID | Fixture | Expected |
| --- | --- | --- |
| T-MET-01 | 10 requested, 8 accepted | acceptance 8/10 = 80 % |
| T-MET-02 | 8 accepted, 2 opened | open rate 2/8 = 25 % (labelled lower bound) |
| T-MET-03 | 2 opened; 1 viewed same bag within 24 h, 1 viewed a different bag | view rate 1/2 |
| T-MET-04 | opened → view 25 h later | not counted (outside W_attr) |
| T-MET-05 | opened; order paid containing the bag at +3 h | paid-conversion counted; **labelled "associated", not causal** |
| T-MET-06 | user purchased without opening | counted under "purchase without open", not conversion |
| T-MET-07 | denominators 0 | metric `null` ("n/a"), no division error |
| T-MET-08 | delivery rate requested | returns "not measurable" |
| T-MET-09 | two opens of the same notification | counted once |
| T-MET-10 | suppression by reason grouping sums to total suppressed | invariant |
| T-MET-11 | frequency per user, p50/p95 | matches hand calc; users with 0 excluded |
| T-MET-12 | duplicate-rate = 0 on fixture; add a deliberate duplicate | detects 1 |
| T-MET-13 | cancellation after payment, `cancelledBy` customer vs system | split correctly |
| T-MET-14 | day boundary uses business date | an event at 00:30 +07 falls on the local day |

## 9. Test-database safety checks

| ID | Check | Expected |
| --- | --- | --- |
| T-SAFE-01 | Notification module/e2e started with URI db `user` (shared Atlas) | **refuses to start**, nothing written |
| T-SAFE-02 | URI db `ecobite_notification_dev` | allowed |
| T-SAFE-03 | No `MONGODB_URI` | in-memory DB used; scheduler and sender enabled only with the fake provider |
| T-SAFE-04 | NODE_ENV=production with dev routes | dev notification routes absent |
| T-SAFE-05 | Seed reset | never modifies `users`; behaviour for notification collections matches the agreed rule (D-N1) |
| T-SAFE-06 | Real FCM credentials present in env during tests | test setup fails loudly (tests must use the fake provider) |
| T-SAFE-07 | Static check (lint/grep in CI) | no FCM key material, tokens or `.env` committed; no `console.log` of tokens |
| T-SAFE-08 | Module boundary check | `notifications` does not import `ai-assistant` / `src/features/ai`; AI does not import notifications (Rule 6) |

## 10. Future end-to-end path (dedicated DB `ecobite_notification_dev`)

**Pre-conditions (all `NEEDS_CONFIRMATION`, not assumed to exist):** database `ecobite_notification_dev` created and accessible (Hùng); schemas approved and applied there only; separate Firebase **dev** project; a physical Android device with a dev-client build (and iOS if supported); the app has an HTTP client.

Path:
1. Point the backend at `ecobite_notification_dev` (assert db name — T-SAFE-02). Seed demo data into **this** DB only.
2. Sign in on the device as the demo user (`duong.nguyen@email.com`) with area Cầu Giấy; grant notification permission; verify the `device_tokens` row (status `active`).
3. **UC-2:** place and pay an order (dev resolve) with a slot ~35 min ahead; after ~5 min confirm `provider_accepted`; confirm the push **physically arrives** (manual observation — this, not the DB row, is the only evidence of delivery); tap → lands on pickup QR; confirm `NOTIFICATION_OPENED` stored.
4. **UC-1:** call the dev trigger for `bag_01`; confirm only matching-area, opted-in users decide `send`; others show the expected suppression reasons; tap → Food Bag Detail → add to cart → checkout → pay; confirm the funnel events and metrics queries.
5. Negative runs: cancel order before reminder; revoke token (logout); airplane-mode device (notification arrives later; accepted ≠ delivered noted); invalid token.
6. Record results honestly (Rule 5): what was observed on a device vs what only the database says.
7. Clean-up: only by clearing the dev DB's own notification collections; never `users`.

Exit criteria: all unit/integration tests above green; manual E2E steps 2–5 observed on a real device; no test touched `user` or `users`.
