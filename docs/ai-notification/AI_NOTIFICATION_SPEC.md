# AI Notification — Phase A Specification

| | |
| --- | --- |
| Status | **DRAFT for team review** — specification only, nothing is implemented |
| Scope | Rule-based notification system for EcoBite (new-bag alert, pickup reminder, future recommendations) |
| Companion docs | [AI_NOTIFICATION_DATA_DICTIONARY.md](AI_NOTIFICATION_DATA_DICTIONARY.md) · [AI_NOTIFICATION_TEST_PLAN.md](AI_NOTIFICATION_TEST_PLAN.md) |
| Repo state inspected | branch `duong`, HEAD `0ea6907` (backend NestJS 12 + Mongoose 9, app Expo SDK 57) |
| Status tags | `EXISTING_VERIFIED` (seen in the repo) · `PROPOSED` (this spec) · `NEEDS_CONFIRMATION` (team must decide / verify) |

**Terminology.** The repository calls the product a **Food Bag** (`FoodBag`, `/food-bag/[id]`, `foodbags`). The task brief says "Mystery Bag" (also used in `ai-assistant/README.md`). This spec uses *bag* / `FoodBag` for identifiers and *Mystery Bag* only for user-facing copy discussion. `NEEDS_CONFIRMATION`: which name appears in notification copy.

---

## 0. Repository inspection summary

### 0.1 What exists (`EXISTING_VERIFIED`)

| Area | Finding | Where |
| --- | --- | --- |
| Backend | NestJS 12, Mongoose 9, ESM, vitest; modules `auth catalog orders payments dev seed` | `backend/src` |
| Scheduler | `@nestjs/schedule` installed, `ScheduleModule.forRoot()` registered; two `@Interval` sweeps (orders 30 s, payments 5 s) | `app.module.ts`, `orders.service.ts:290`, `payments.service.ts:175` |
| Auth | Global `JwtAuthGuard`, `@Public()`, `@CurrentUserId()`; JWT `sub` = `String(users._id)` | `common/auth.ts` |
| `users` | **Shared with another backend.** Fields incl. `selectedAreaId`, `role`, `fullName`; `autoIndex:false`; "never rewritten, no indexes". No push-token or preference field | `database/schemas.ts` `UserSchema` |
| Areas / restaurants | `Restaurant.areaId` (indexed); four areas: Cầu Giấy, Đống Đa, Ba Đình, Thanh Xuân | `schemas.ts`, `catalog` |
| Bags | `FoodBag { restaurantId, name, left, pickupWindow{start,end,label}, price, originalPrice, lastCall }`. **No `createdAt` / `publishedAt` / `status` field.** `left` is changed only by conditional `$inc` (checkout reserves, cancel/expire releases) | `schemas.ts`, `orders.service.ts:361` |
| Orders | `Order { userId, restaurantId, items[{foodBagId,quantity}], status, paymentStatus, pickupSlot{date,start,end}, statusHistory{state→ISO}, cancellation{cancelledBy,reason}, createdAt }`; indexes `{userId,createdAt}`, `{status,holdUntil}`, `{restaurantId,pickupSlot.date,status}` | `schemas.ts` |
| Lifecycle | Linear `placed→paid→preparing→ready→qr_verified→picked_up`; `cancelled` (only from `placed`/`paid`) and `expired` (only from `placed`) outside the sequence; compare-and-set via `commit()` | `domain/order-lifecycle.ts`, `orders.service.ts:341` |
| Payment | `payments` collection (`PaymentSession`); simulator only; `applyOutcome()` is the single entry for a result; calls `OrdersService.markPaid` / `expire` | `payments.service.ts:137` |
| Business time | All dates local `Asia/Ho_Chi_Minh` (`BUSINESS_TIME_ZONE`, `toBusinessDate`) | `domain/policy.ts`, `time.ts` |
| Pickup slots | Every 30 min 16:30–21:30; for a slot `start === end` (the chosen time); `date` = business date | `domain/pickup-window.ts` |
| App deep links | scheme `ecobite`; typed routes: `/food-bag/[id]`, `/order/[orderId]/status`, `/order/[orderId]/pickup-qr`, `/order/[orderId]` | `app.json`, `src/app` |
| Dev stand-ins | `/api/dev/*` (advance order, staff scan, resolve payment, seed reset); off in production | `dev.controller.ts` |
| AI Assistant | Separate module; `ai-assistant/README.md` lists "Expiring Bag Notification, Personalization" among things it does **not** do | `ai-assistant/README.md`, `CLAUDE.md` Rule 6 |
| Governance | `CLAUDE.md` Rules 2–6 (modified, uncommitted in working tree): backend module `backend/src/notifications/`, app `src/features/notifications/`, FCM direction, schema changes decided by **Hùng**, `users` untouchable, AI Assistant not imported | `CLAUDE.md` |

### 0.2 What is missing (`EXISTING_VERIFIED` as absent)

| Missing | Evidence |
| --- | --- |
| Any notification code, dependency or config (`expo-notifications`, `firebase-admin`, FCM keys, `google-services.json`, `app.json` plugin) | grep of `package.json` ×2, `app.json`, `backend/src`; `src/features/notifications/` is an **empty folder** |
| Device-token storage / endpoints | no schema, no controller |
| Notification preferences | none; reference screen 10.4 "notification settings" and 3.9 "notifications" exist only in `reference/` and are **deferred** (`docs/DECISIONS.md`: "notifications … not in the approved flow") |
| Behaviour/event tracking | no event collection, no tracking endpoint, no event bus (`EventEmitter2` not installed) |
| Restaurant publication / restock workflow | no endpoint creates or restocks a `FoodBag`; bags come only from `seed-data.json`. Restaurant/staff accounts do not exist (README "Not built yet"). |
| App ↔ backend HTTP | the app still runs on mocks (`src/services/api/mock-api.ts`); **no HTTP client** exists. Cart is client-only (no cart on the server). |
| Payment provider | simulator only; no webhook |
| Test DB `ecobite_notification_dev` | referenced nowhere; **do not assume it exists** |

### 0.3 Discrepancies to confirm

| # | Documentation says | Implementation says | Needs confirming with |
| --- | --- | --- | --- |
| X-1 | Brief: "Mystery Bag" | Code/docs: "Food Bag" | Product |
| X-2 | Brief lists `Payment`, `Area`, `Pickup` "models" | They exist as `payments`, `areas`, `pickuplocations` collections + domain types; `PaymentSession`, not `Payment` | none (naming only) |
| X-3 | Brief implies a bag-publication trigger may exist | None exists; bags are seeded | Kiên |
| X-4 | `CLAUDE.md` Rule 6: "Core ordering code only emits events / calls the notification public export" | The backend has **no event mechanism** at all; services call each other directly (`PaymentsService → OrdersService`) | Kiên |
| X-5 | Brief: test DB `ecobite_notification_dev` | README: team DB is `user` on Atlas; dev default is an in-memory DB named `ecobite` | Hùng |
| X-6 | `CLAUDE.md`: "The app does NOT call [the backend] yet" | Therefore client-side events (BAG_VIEWED, ADDED_TO_CART, NOTIFICATION_OPENED) cannot reach the server until an HTTP client exists | Team (sequencing) |
| X-7 | `CLAUDE.md` Rule 4 says verify FCM against the real Expo SDK 57 setup first | Not verified in this phase (spec-only). iOS token type (APNs vs FCM) in Expo SDK 57 is an open item | Whoever builds Phase B |

---

## A. Goals and non-goals

### A.1 Problems solved
1. **Discovery gap.** Surplus bags are time-boxed (pickup windows ~16:30–21:30) and sell out; users who would want one don't open the app at the right moment.
2. **No-show risk.** A paid bag not collected is wasted food — the exact problem EcoBite exists to solve. A timely reminder reduces it.
3. **No feedback loop.** Nothing records whether a notification helped, so no decision can be improved.

### A.2 MVP success criteria (measurable, see §I)
- Every send decision is **logged with a reason** (sent or suppressed). 100 % of decisions have a `NOTIFICATION_DECIDED` or `NOTIFICATION_SUPPRESSED` record.
- Zero duplicate sends for the same `dedupeKey` (§D.5).
- Zero notifications to users who disabled notifications, have no valid token, or are in a non-matching area.
- Pickup reminders arrive (provider-accepted) ≥ 10 min before the slot for ≥ 95 % of eligible orders in the dev environment.
- Funnel metrics (§I) computable from stored data without manual joins.
- *No target is set for open/conversion rate in MVP* — there is no baseline; the first goal is to **measure**.

### A.3 Non-goals (explicitly excluded)
- Machine learning, scoring, send-time optimisation, embeddings, collaborative filtering.
- A restaurant publication / restock UI or API (only an integration point is defined, §B.1).
- Marketing/promo blasts, email or SMS notifications, in-app inbox (screen 3.9) and settings screen (10.4) — **deferred screens**, not in the approved 24-screen MVP. See D-N2.
- Real-time delivery receipts (not available — §D.3).
- Any change to the AI Assistant, or to the `users` collection.
- Queues/brokers (Kafka, Redis, BullMQ), separate microservices.

### A.4 Three separate concerns (must not be mixed)

| Concern | Question it answers | Component | Decides? |
| --- | --- | --- | --- |
| **Delivery** | "Hand this message to the platform push service" | FCM provider adapter | No business rules |
| **Behaviour tracking** | "What happened, when, to whom?" | Event tracking service | No sending logic |
| **Intelligence** | "Should we send, to whom, what, when?" | Rule engine (MVP: deterministic rules; future: prediction behind an interface) | Never calls FCM |

---

## B. Use cases

> MVP = ships in Phase B/C. FUTURE = documented, not built.

### B.1 UC-1 — New bag available (MVP, **blocked on a trigger**)

| Item | Specification |
| --- | --- |
| **Status** | MVP rules; **trigger does not exist** (X-3). |
| **Triggering event** | Logical event `bag.available`: a bag becomes purchasable for the first time in a business day (publish, or restock from `left = 0` to `left > 0` by the *restaurant*). |
| **Integration point (proposed, `NEEDS_CONFIRMATION` — Kiên)** | A single public method `NotificationsService.onBagAvailable({ bagId, reason: 'published' \| 'restocked' })` called from the *future* `CatalogService` publish/restock method. Until restaurants can publish, the only caller is a **dev-only** route `POST /api/dev/notifications/bag-available` (same pattern as `dev.controller.ts`, never mounted in production). |
| **Must NOT trigger** | Stock released by cancel/expire (`OrdersService.releaseStock`, `left` goes up) — that is not a new bag. Seed/reset. Price edits. The trigger is explicit, never inferred from a `left` change. |
| **Required data** | `FoodBag` (`id`, `name`, `left`, `pickupWindow`, `price`, `originalPrice`), `Restaurant` (`name`, `areaId`), `Area.name`; per user: `users.selectedAreaId`, preference, valid tokens, notification history (for caps). |
| **Eligibility** | (1) bag exists and `left ≥ 1`; (2) pickup window not over (now < `pickupWindow.end`, business time); (3) restaurant has `areaId`; (4) user `selectedAreaId == restaurant.areaId`; (5) user opted in (§H.2); (6) user has ≥1 `active` token; (7) caps/cooldown pass (§C.3). |
| **Recipient selection** | Query `users` read-only by `selectedAreaId = restaurant.areaId` (**full scan** — no index may be created on `users`; acceptable at MVP volume, flagged D-N7), then join preferences + tokens in `notification_*` collections. |
| **Timing** | Send immediately, only inside allowed hours (default 07:00–21:00 business time). Outside hours → `suppressed: quiet_hours` (not deferred, in MVP — a deferred bag may be gone; see future work). |
| **Suppression** | `bag_not_found`, `bag_sold_out`, `bag_window_over`, `restaurant_no_area`, `user_no_area`, `area_mismatch`, `opted_out`, `no_active_token`, `quiet_hours`, `daily_cap_reached`, `cooldown_active`, `duplicate`, `already_has_order_today` (optional, D-N5). |
| **Expected user action** | Tap → app opens `/food-bag/[id]` → view → add to cart → checkout. |
| **Failure scenarios** | Bag sold out between decision and send (re-check immediately before send, §D.4); provider rejects/ token invalid (§D.4); bag deleted → fallback content / suppress (§G.4); mass send partially fails → per-recipient result, no all-or-nothing. |
| **Evaluation** | Open rate, bag-view rate after open, add-to-cart rate, paid-order rate, cancellation rate (§I), compared against the baseline in §I.4. |

### B.2 UC-2 — Pickup reminder (MVP, **all triggers exist**)

| Item | Specification |
| --- | --- |
| **Triggering event** | Time-based: a scheduled sweep (`@Interval`, 60 s, same pattern as `sweepExpired`) finds orders whose reminder time has arrived. Plus the order event "became `paid`" for orders paid **after** their reminder time (late-paid). |
| **Required data** | `Order` (`id`, `orderCode`, `userId`, `status`, `pickupSlot{date,start}`, `restaurantId`), `Restaurant.name`, `PickupLocation.label/address` (optional), tokens, preference. |
| **Reminder time** | `reminderAt = pickupSlot.date + pickupSlot.start (Asia/Ho_Chi_Minh) − LEAD`, default `LEAD = 30 min` (configurable). |
| **Eligibility** | `status ∈ {paid, preparing, ready}` (**not** `placed`, `qr_verified`, `picked_up`, `cancelled`, `expired`); `paymentStatus = success`; `now ≥ reminderAt`; `now ≤ slotStart` (a reminder after the slot start is pointless → suppress `too_late`); user has an active token; user opted in. |
| **Recipient** | Exactly `order.userId` (one user per order). |
| **Timing** | At `reminderAt` (±60 s sweep jitter). Late-paid: if `reminderAt < now < slotStart − 5 min`, send immediately; else `too_late`. **Not** subject to quiet hours (slots are 16:30–21:30 anyway) and **not** counted against the marketing daily cap (transactional) — D-N4. |
| **Suppression** | `order_not_found`, `order_status_not_eligible` (incl. cancelled/expired/picked_up/qr_verified), `payment_not_success`, `too_late`, `opted_out`, `no_active_token`, `duplicate`. Status is **re-read from the database immediately before send** (§D.4) so a cancel just before send wins. |
| **Expected user action** | Tap → `/order/[orderId]/pickup-qr` (order paid) — the app's own resolver then redirects by stage (`resolveOrderRoute`, D-5). Notification text never contains the pickup token. |
| **Failure scenarios** | Order cancelled/expired in the last seconds (re-check); slot date in the past / bad slot data → suppress `invalid_order_data` + log; token invalid → mark token invalid, try other tokens of the user; server down at `reminderAt` → sweep catches up on next tick as long as `now ≤ slotStart` (hence the `too_late` bound, not exact-time matching). |
| **Evaluation** | Provider acceptance, open rate, **order reaches `picked_up`** (not just "opened"). Because reminders are not designed to cause purchases, conversion = completion, and the cancellation-after-reminder rate is a *negative* signal. |

### B.3 UC-3 — Personalised recommendation (FUTURE)

| Item | Specification |
| --- | --- |
| **Status** | **FUTURE.** Not built in Phase B/C. |
| **Trigger** | Daily/periodic job or `bag.available` for a user whose history suggests interest. |
| **Required data** | Past `picked_up` orders (restaurants, categories), `BAG_VIEWED`/`ADDED_TO_CART` events, area. **Allergen / diet data is out of this module** — AI Assistant owns health profiles (`health_profiles`, see `docs/ai-assistant-database.txt`); notification code must not read them (Rule 6, separation). A recommendation must never override a user's safety filter; until a boundary is agreed, no allergen-sensitive personalisation. |
| **Rules first** | e.g. "bag from a restaurant the user completed an order with in the last 30 days, in the user's area". Same suppression pipeline as UC-1. |
| **Intelligence boundary** | A `RecommendationProvider` interface (`rank(user, candidateBags) → ordered ids + reason`) that only **reads** tracked data and returns candidates; it never calls FCM and never overrides suppression rules. |
| **Evaluation** | Randomised holdout (§I.5). |

---

## C. Rule-based intelligence

### C.1 Principles
Deterministic (same inputs + clock → same decision), **explainable** (every decision stores `ruleVersion`, `decision`, `reasons[]`), **testable** (pure function `decide(input, config, now)` with no I/O — all data is loaded before and passed in), **configurable** (values in `notifications` config namespace, defaults below). Not machine learning, not described as AI to users.

### C.2 Architecture of a decision
1. *Event source* emits a trigger (§architecture).
2. *Candidate resolver* loads data (users, tokens, bag/order, history) — I/O.
3. `decide()` — pure; returns `{ outcome: 'send' | 'suppress', reasons: SuppressionReason[], type, content, sendAt }`.
4. Persist decision (`notifications` row, status `decided` or `suppressed`).
5. Delivery.

Rules are evaluated in a **fixed order**; the first failing rule gives the primary reason, and all failing rules are recorded in `reasons[]` (for debugging) — `primaryReason` is used in metrics.

### C.3 Configuration (`PROPOSED` defaults, all `NEEDS_CONFIRMATION`)

| Key | Default | Meaning |
| --- | --- | --- |
| `pickupReminder.leadMinutes` | 30 | reminder before slot start |
| `pickupReminder.minLeadMinutes` | 5 | late-paid: skip if closer than this |
| `bagAvailable.quietHours` | 21:00–07:00 | no marketing pushes |
| `bagAvailable.dailyCapPerUser` | 2 | max marketing pushes / user / business day |
| `bagAvailable.cooldownMinutes` | 120 | gap between marketing pushes to one user |
| `bagAvailable.perRestaurantCooldownMinutes` | 360 | do not re-alert about the same restaurant |
| `token.staleAfterDays` | 60 | token not refreshed → treated stale (not used) |
| `send.maxAttempts` | 3 | provider retries on transient error |
| `attribution.windowHours` | 24 | for metrics only |

### C.4 Decision table — new bag (UC-1)

Evaluated top to bottom; first match gives `primaryReason`.

| # | Condition | Outcome | Reason code |
| --- | --- | --- | --- |
| 1 | Bag id not found | suppress (all) | `bag_not_found` |
| 2 | `bag.left < 1` | suppress (all) | `bag_sold_out` |
| 3 | now ≥ `pickupWindow.end` today | suppress (all) | `bag_window_over` |
| 4 | Restaurant missing / no `areaId` | suppress (all) | `restaurant_no_area` |
| 5 | Same `dedupeKey` already exists | suppress | `duplicate` |
| 6 | User `selectedAreaId` null | suppress user | `user_no_area` |
| 7 | `selectedAreaId ≠ restaurant.areaId` | suppress user | `area_mismatch` |
| 8 | User opted out (or no preference + no consent policy, D-N3) | suppress user | `opted_out` |
| 9 | No `active` non-stale token | suppress user | `no_active_token` |
| 10 | now in quiet hours | suppress user | `quiet_hours` |
| 11 | ≥ `dailyCap` marketing notifications today | suppress user | `daily_cap_reached` |
| 12 | Last marketing notification < `cooldown` ago, or same restaurant < per-restaurant cooldown | suppress user | `cooldown_active` |
| 13 | (optional) user already has an active order at this restaurant today | suppress user | `already_has_order_today` |
| 14 | else | **send** | — |

### C.5 Decision table — pickup reminder (UC-2)

| # | Condition | Outcome | Reason code |
| --- | --- | --- | --- |
| 1 | Order not found | suppress | `order_not_found` |
| 2 | Slot date/time missing or unparsable | suppress | `invalid_order_data` |
| 3 | `status ∈ {cancelled, expired}` | suppress | `order_cancelled_or_expired` |
| 4 | `status ∈ {qr_verified, picked_up}` | suppress | `order_already_collected` |
| 5 | `status = placed` or `paymentStatus ≠ success` | suppress | `payment_not_success` |
| 6 | Same `dedupeKey` exists | suppress | `duplicate` |
| 7 | now > slot start | suppress | `too_late` |
| 8 | now < `reminderAt` | **defer** (not a suppression; row not created yet) | — |
| 9 | late-paid and slot start − now < `minLeadMinutes` | suppress | `too_late` |
| 10 | User opted out of *reminders* (D-N4: reminders can be a separate switch) | suppress | `opted_out` |
| 11 | No active token | suppress | `no_active_token` |
| 12 | else | **send** | — |

### C.6 Missing data and errors
- Missing/invalid input → **suppress with an explicit reason, never guess** (`invalid_order_data`, `bag_not_found`).
- Exceptions inside the engine → decision `error`, logged (no PII), **no send**; fail-closed.
- Absence of an event is never interpreted as intent (e.g. "user did not open" is not "user dislikes").

---

## D. Notification lifecycle

### D.1 States of one `notifications` row

```
decided ──► send_requested ──► provider_accepted ──► (delivered?) ──► opened ──► destination_opened
   │               │
   │               └──► provider_rejected  (retry / token invalidated)
   └──► suppressed (terminal, with reason)
```

| State | Meaning | Proof of |
| --- | --- | --- |
| `decided` | Rule engine said "send" | the rules, nothing else |
| `suppressed` | Rule engine said "don't", with `suppressionReason` | the rules |
| `send_requested` | Backend called the provider adapter | request left our server |
| `provider_accepted` | FCM returned a message id | **FCM accepted the request. Not** delivery to the device |
| `provider_rejected` | FCM returned an error (`errorCode`) | token invalid / quota / malformed |
| `delivered` | Verifiable device-side receipt | **NOT available in MVP** (§D.3) |
| `opened` | App reports the user tapped the notification | user interaction on the device |

Downstream behaviour (`destination_opened`, bag viewed, cart, order, paid, cancelled) is **not a state of the notification**; it is separate behaviour events linked by `notificationId` (§D.2).

### D.2 Funnel (events, not states)
`NOTIFICATION_OPENED` → destination screen (`BAG_VIEWED` for UC-1 / pickup-qr screen for UC-2) → `ADDED_TO_CART` → `ORDER_CREATED` → `ORDER_PAID` → (`ORDER_CANCELLED`). Each is an independent fact. **Open ≠ view ≠ cart ≠ purchase.** A later event is attributed to a notification only by the rules in §I.3 and is only ever "associated", never "caused".

### D.3 Delivery truthfulness
- FCM HTTP v1 `send` returning 200 + message name = **accepted for delivery**. There is no per-device delivery callback to a server in the standard path. `NOTIFICATION_DELIVERED` is therefore **not emitted in MVP** and `deliveryRate` is reported "not measurable". (Android-only delivery data exists via FCM Data API / BigQuery export, and iOS needs a Notification Service Extension; both `NEEDS_CONFIRMATION` and out of MVP.)
- Foreground receipt (app running and receives the message) may be reported by the app as an *optional* `NOTIFICATION_RECEIVED_FOREGROUND` event (`PROPOSED`, not required); it is biased (only when the app is open) and must not be used as a delivery rate.

### D.4 Retries
- Only **transient** provider errors retry (`UNAVAILABLE`, `INTERNAL`, `QUOTA_EXCEEDED` with backoff): up to `maxAttempts = 3`, backoff 1 s / 5 s / 30 s, **same `notificationId` and same FCM idempotent payload** — a retry updates `attempts[]`; it never creates a new notification row.
- **Permanent** errors (`UNREGISTERED`, `INVALID_ARGUMENT` on token, `SENDER_ID_MISMATCH`): no retry; token → `invalid`; if the user has other active tokens, a separate send per token (each tracked in `attempts[]` with `tokenId`).
- **Pre-send re-validation (mandatory):** immediately before each send (including retries) re-read the bag (`left`, window) or order (`status`) and re-run the eligibility rules; if now ineligible → `suppressed` with the reason. This protects against sold-out / cancelled-in-between.
- A retry that outlives its usefulness (reminder after slot start, bag window over) is dropped as `too_late` / `bag_window_over`.

### D.5 Idempotency and duplicate prevention
- Every decision computes a deterministic `dedupeKey`, **unique-indexed** on `notifications`:
  - UC-1: `bag_available:{userId}:{bagId}:{businessDate}`
  - UC-2: `pickup_reminder:{orderId}` (one per order; a rescheduled slot is out of scope — D-N8)
  - UC-3: `recommendation:{userId}:{bagId}:{businessDate}`
- Insert-then-send: the row is inserted first; a duplicate-key error means "already decided", and the second path stops. Safe under concurrent sweeps/instances.
- Re-running the sweep or replaying a trigger must be a no-op (tested, see test plan T-DUP-*).
- Provider request carries `notificationId` in the data payload; the app ignores a second display of the same `notificationId`.
- Behaviour events have a client-generated `eventId` (UUID); the server upserts on `eventId` (duplicate delivery from an offline queue is harmless).

---

## E. Event tracking specification

### E.1 Common envelope (`PROPOSED`)

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| `eventId` | string (UUID v4 / ULID) | ✔ | idempotency key; client-generated for client events, server-generated otherwise |
| `type` | enum | ✔ | see table |
| `occurredAt` | ISO-8601 UTC string | ✔ | when it happened (client clock for client events) |
| `receivedAt` | Date | server | server time; client clock skew is expected, use for ordering sanity |
| `userId` | string | ✔ | `String(users._id)` from the JWT, **never** sent by the client body (as `ai-assistant-database.txt` rule 4) |
| `notificationId` | string | optional | present when the event is linked to a notification |
| `bagId` / `restaurantId` / `orderId` | string | optional | only the relevant ones |
| `source` | `app` \| `backend` \| `provider` | ✔ | authoritative origin |
| `platform` | `android` \| `ios` \| `web` \| `server` | ✔ | |
| `schemaVersion` | int | ✔ | start at 1 |
| `meta` | object | optional | small, whitelisted keys per event type; no free text |

No names, phones, e-mails, addresses, order contents, tokens or pickup QR tokens in any event.

### E.2 Event catalogue

Naming: the brief's `UPPER_SNAKE` names are kept — no existing convention conflicts (no events exist in the repo).

| Event | Meaning | Recorded where / when | Required (besides envelope) | Optional | Authoritative source | Dedup | Privacy |
| --- | --- | --- | --- | --- | --- | --- | --- |
| `NOTIFICATION_DECIDED` | rules returned `send` | `NotificationsService` after `decide()`; = `notifications` row status `decided` | `notificationId`, `kind`, `ruleVersion` | `bagId`, `orderId` | backend | `dedupeKey` | none |
| `NOTIFICATION_SUPPRESSED` | rules returned `suppress` | same, status `suppressed` | `notificationId`, `kind`, `reason`, `ruleVersion` | `reasons[]`, ids | backend | `dedupeKey` (+ user) | none |
| `NOTIFICATION_SEND_REQUESTED` | adapter called | before provider call | `notificationId`, `attempt`, `tokenId` | | backend | `notificationId+attempt` | token id only, not the token |
| `NOTIFICATION_PROVIDER_ACCEPTED` | FCM returned message id | after provider 2xx | `notificationId`, `attempt`, `providerMessageId` | | **provider response, recorded by backend** | `notificationId+attempt` | |
| `NOTIFICATION_PROVIDER_REJECTED` | FCM error | after provider error | `notificationId`, `attempt`, `errorCode`, `retryable` | | provider response, recorded by backend | `notificationId+attempt` | `errorCode` only; no raw body |
| `NOTIFICATION_DELIVERED` | **only when verifiable** | not emitted in MVP | — | — | provider/device (future) | — | — |
| `NOTIFICATION_OPENED` | user tapped notification | app, on response listener | `notificationId` | `platform` | **app (client-reported, unverifiable)** | `eventId`; one per `notificationId+userId` kept (first) | |
| `DESTINATION_OPENED` | target screen mounted after tap | app | `notificationId`, `screen` | | app | `eventId` | |
| `BAG_VIEWED` | Food Bag Detail displayed | app (`/food-bag/[id]`) | `bagId` | `notificationId` (if the session was entered from one), `restaurantId` | app | `eventId`; throttle to 1/bag/session | |
| `ADDED_TO_CART` | `tryAddToCart` succeeded | app | `bagId`, `quantity` | `notificationId` | app (cart is client-only today) | `eventId` | |
| `ORDER_CREATED` | one `Order` created at checkout | backend `OrdersService.checkout` (or derived: `Order.createdAt`) | `orderId`, `restaurantId` | `bagIds` | **backend** | `orderId` | no money/contents |
| `ORDER_PAID` | `placed→paid` | backend `markPaid` (or derived: `statusHistory.paid`) | `orderId` | | **backend** | `orderId` | |
| `ORDER_CANCELLED` | `→cancelled` (also records `expired`) | backend `cancel`/`expire` (derived: `statusHistory.cancelled/expired`) | `orderId`, `cancelledBy` | `fromStatus` | **backend** | `orderId` | reason text **not** copied |
| `ORDER_PICKED_UP` (extra) | `→picked_up`; success signal for UC-2 | backend `confirmReceived` (derived: `statusHistory.picked_up`) | `orderId` | | backend | `orderId` | |

### E.3 Client events vs backend-confirmed events
- **Client events** (`NOTIFICATION_OPENED`, `DESTINATION_OPENED`, `BAG_VIEWED`, `ADDED_TO_CART`): observations from the device; can be lost (offline, killed app), duplicated, delayed, spoofed or clock-skewed. Treated as **indicative**; accepted only for the authenticated user; rejected if `notificationId` does not belong to that user.
- **Backend events** (`NOTIFICATION_*` up to provider outcome, `ORDER_*`): produced inside the same code path as the state change; authoritative. **Payment completion and cancellation come only from `OrdersService` transitions**, never from the client.

### E.4 Do we store `ORDER_*` events? (`NEEDS_CONFIRMATION`, D-N6)
Orders already hold `createdAt` and `statusHistory{paid,cancelled,expired,picked_up}`. Option **A (recommended)**: *do not duplicate* — analytics derive `ORDER_*` from `orders` and join to `NOTIFICATION_OPENED` by `userId` + time window + `bagId ∈ order.items` (§I.3). No schema change to `Order`. Option B: write thin `ORDER_*` rows in `behavior_events` only when attributable (needs the "last opened notification" lookup at checkout). Option C: add `attribution.notificationId` to `Order` (schema change; precise but touches a core model). The data dictionary lists the events logically; storage follows the chosen option.

---

## F. Data model proposal

> **Nothing here is applied.** Per `CLAUDE.md` Rule 6, schema changes are proposed, then decided and applied by **Hùng**. The shared `users` collection is not touched (no field, no index). Existing collections follow Mongoose models named `Order` → `orders`; the existing AI proposal uses snake_case names (`assistant_conversations`), so the same style is used.

### F.1 Reuse (no change needed)
| Need | Existing source |
| --- | --- |
| user's area | `users.selectedAreaId` (read-only) |
| restaurant area | `restaurants.areaId` |
| bag stock / window | `foodbags.left`, `.pickupWindow` |
| pickup time, status, lifecycle times | `orders.pickupSlot`, `.status`, `.statusHistory` |
| order paid / cancelled | `orders.statusHistory`, `orders.cancellation` |

### F.2 `device_tokens` — PROPOSED (needed)
Purpose: push tokens per device. `users` cannot hold them (shared, never rewritten).

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| `_id` | string (`dvt_…`) | ✔ | app convention: string id |
| `userId` | string | ✔ | `String(users._id)` |
| `token` | string | ✔ | FCM registration token; **secret-ish**, never logged, never in events |
| `tokenHash` | string | ✔ | SHA-256 of `token`, used for unique lookup/logging |
| `platform` | `android`\|`ios` | ✔ | |
| `status` | `active`\|`invalid`\|`revoked` | ✔ | `invalid` after provider `UNREGISTERED`; `revoked` on logout/opt-out |
| `appVersion` | string | opt | debugging |
| `createdAt`, `updatedAt`, `lastSeenAt` | Date | ✔ | `lastSeenAt` refreshed on app start → staleness |
| `invalidatedAt`, `invalidReason` | Date / string | opt | |

Indexes: unique `{tokenHash:1}` (one row per physical token; a token moves to the new user on login); `{userId:1,status:1}` (resolve a user's tokens); optional TTL on `invalidatedAt` (90 d). Retention: delete `invalid`/`revoked` after 90 days. Writer: backend only (`POST /api/notifications/device-tokens`, `DELETE …`). Logout must revoke the token (logout in the app is client-side today — `signOut` — so a server revoke call is a Phase B task).

### F.3 `notification_preferences` — PROPOSED (needed, **not in the brief's candidate list**)
Preferences are per user, not per device; they cannot live in `users`. Alternatives considered: embed in each `device_tokens` row (duplicated per device, inconsistent) — rejected. `NEEDS_CONFIRMATION` D-N3.

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| `_id` | string = `userId` | ✔ | one doc per user |
| `bagAlerts` | boolean | ✔ | UC-1/UC-3 opt-in |
| `pickupReminders` | boolean | ✔ | UC-2 |
| `updatedAt` | Date | ✔ | |

Defaults: no document = `pickupReminders: true` (transactional, tied to an order the user made), `bagAlerts: false` until the user opts in (conservative; D-N3). Index: `_id` only. Writer: `PATCH /api/notifications/preferences`.

### F.4 `notifications` — PROPOSED (needed)
One row per **decision** (sent or suppressed). It doubles as the audit log, de-dup guard and the source of `NOTIFICATION_*` events (state events are the row's history, not separate rows — avoids duplicating data).

| Field | Type | Req | Notes |
| --- | --- | --- | --- |
| `_id` | string (`ntf_…`) | ✔ | |
| `userId` | string | ✔ | |
| `kind` | `bag_available`\|`pickup_reminder`\|`recommendation` | ✔ | |
| `dedupeKey` | string | ✔ | unique (§D.5) |
| `status` | `decided`\|`suppressed`\|`send_requested`\|`provider_accepted`\|`provider_rejected`\|`opened` | ✔ | latest state |
| `suppressionReason` | enum | when suppressed | |
| `reasons` | string[] | opt | all failing rules |
| `ruleVersion` | string | ✔ | e.g. `rules-1.0` |
| `bagId`, `restaurantId`, `orderId` | string | opt | references, no copies |
| `payload` | `{ title, body, route }` | when decided | what was sent (no sensitive data); `route` = deep link |
| `decidedAt` | Date | ✔ | |
| `attempts` | `[{ attempt, tokenId, requestedAt, outcome:'accepted'\|'rejected', providerMessageId?, errorCode? }]` | opt | embedded: ≤3 per token |
| `providerAcceptedAt`, `openedAt` | Date | opt | |
| `experimentGroup` | `treatment`\|`holdout` | opt | future (§I.5) |

Indexes: unique `{dedupeKey:1}`; `{userId:1,decidedAt:-1}` (caps/cooldown/frequency); `{kind:1,status:1,decidedAt:-1}` (metrics); `{orderId:1}` sparse. Retention: 180 days (config), then delete or aggregate. Writer: backend only (`NotificationsService`); `openedAt` set when the app reports the open.

### F.5 `behavior_events` — PROPOSED (needed for client events)
Stores **client-reported** events (`NOTIFICATION_OPENED`, `DESTINATION_OPENED`, `BAG_VIEWED`, `ADDED_TO_CART`) with the envelope in §E.1. Backend `NOTIFICATION_*` live on the `notifications` row; `ORDER_*` per D-N6 (default: derived from `orders`).

Indexes: unique `{eventId:1}` (idempotency); `{userId:1,occurredAt:-1}`; `{type:1,occurredAt:-1}`; `{notificationId:1}` sparse; `{bagId:1,type:1,occurredAt:-1}`. Retention: 90 days raw (TTL on `occurredAt` — config), aggregates kept longer. Writer: backend (`POST /api/notifications/events`, batch ≤ 50, `userId` from JWT).

### F.6 Changes to existing models
| Model | Change | Decision |
| --- | --- | --- |
| `users` | **none** (forbidden) | — |
| `Order` | none in default design (D-N6 option A). Option C would add `attribution.notificationId?: string` | `NEEDS_CONFIRMATION` Hùng |
| `FoodBag` | none required. A `publishedAt` field would make "newly available" detectable in future, but the **trigger** is explicit (§B.1), so it is not needed now | `NEEDS_CONFIRMATION` |
| `Restaurant`, `Payment`, `Area` | none | — |
| Seed reset (`SeedService`) | must not wipe `device_tokens`/`notification_preferences` accidentally; decide whether reset clears `notifications`/`behavior_events` (dev) | Hùng/Kiên |

---

## G. Targeting and content

### G.1 Recipients — see §C.4/§C.5. UC-1: users in the restaurant's area. UC-2: the order owner only.

### G.2 Deep links (carried in the FCM `data` payload, not in the visible text)
| kind | `data.route` (relative to scheme `ecobite://`) | Notes |
| --- | --- | --- |
| `bag_available` | `/food-bag/{bagId}` | route `food-bag/[id]` exists. If bag is sold out the existing screen shows the sold-out state 5.7 — no special handling |
| `pickup_reminder` | `/order/{orderId}/pickup-qr` | route exists; the pickup flow redirects by stage |
| both | `data.notificationId`, `data.kind`, `data.v=1` | minimum payload (Rule 4): no prices, names, tokens, QR |

Tapping while **signed out** → the root guard sends to the auth entry; the intended route should be preserved and resumed after login (`NEEDS_CONFIRMATION`: not supported by current `useAuthGate`). Tapping a route the user cannot access (another account's order) → existing "not found".

### G.3 Content variables (Vietnamese is the product language; examples are **illustrative only**)

| kind | Variables | Illustrative text |
| --- | --- | --- |
| `bag_available` | `{restaurantName}`, `{areaName}`, `{discountPercent}`, `{pickupWindowLabel}` | Title: "Túi mới ở Cầu Giấy 🌱" · Body: "{restaurantName} vừa có túi giảm {discountPercent}%. Nhận từ {pickupWindowLabel}." |
| `pickup_reminder` | `{restaurantName}`, `{slotTime}`, `{orderCode}` | Title: "Sắp đến giờ nhận túi" · Body: "Mã {orderCode} — nhận lúc {slotTime} tại {restaurantName}." |

`orderCode` is not a secret (it is shown for manual entry) but is not a pickup token; the **pickup token never appears** in a notification. Do not include price totals or item lists.

### G.4 Fallbacks and stale data
- Variable missing → use a generic fallback (`bag_available`: "Có túi mới gần bạn."; `pickup_reminder`: "Sắp đến giờ nhận túi của bạn."). Missing `restaurantName` or `areaName` is **not** a reason to suppress UC-2, but for UC-1 missing bag/restaurant is (`bag_not_found`).
- Content is rendered **at send time from fresh data**, not at decision time, so a changed `left` or window is reflected, or the send is suppressed by re-validation (§D.4).
- Text may be stale on the device if opened late — the destination screen always shows live state.

### G.5 Localisation
Single locale `vi` in MVP; copy in a template table keyed by `kind` + `locale` (so `en` can be added). Time shown in business time zone (`Asia/Ho_Chi_Minh`) formatted `HH:mm`. No currency in text (avoids formatting drift). `NEEDS_CONFIRMATION`: copy owner.

---

## H. Privacy, security and operational safety

### H.1 Device tokens
Stored in `device_tokens` only; never in logs, events, URLs, analytics or `notifications.payload`. Logged as `tokenHash` prefix (first 8 chars). Registered only by the authenticated owner; token moves to the new account on login; **revoked on logout** and on opt-out; invalid tokens (provider `UNREGISTERED`) stop being used immediately; stale (> `staleAfterDays` not seen) not used. FCM service-account credentials: environment secret (like `JWT_SECRET`, `SMTP_PASS`), required in production start-up checks, **never committed** and absent from `.env.example` values.

### H.2 Consent and preferences
OS permission (asked by the app, requested in context, not on first launch) **and** in-app preference (F.3) must both allow. No token is registered until permission is granted. Marketing (UC-1/3) is opt-in; reminders follow the user's own order. A settings screen is **deferred** (D-N2): until built, the rule is "bag alerts off by default" (hence UC-1 delivers to nobody without a way to opt in — a real MVP gap to resolve before launch).

### H.3 Access control
All `/api/notifications/*` routes use the existing global JWT guard; `userId` always from `@CurrentUserId()`, never from the body. A user can only read/write their own tokens, preferences, events. `/api/dev/notifications/*` only when `DEV_ROUTES` (never production). Analytics/metrics read endpoints, if any, are admin-only — **no admin role exists** today (`users.role` is a free string); metrics are produced by script/aggregation in MVP (D-N9).

### H.4 Data minimisation
No names, phones, e-mails, addresses, order items/prices in events or notification rows. Payload carries ids + route only. Event `meta` is a whitelist per type. Retention in §F.

### H.5 Environment separation
- Phase B code and tests use **only** a throwaway in-memory MongoDB or the dedicated `ecobite_notification_dev` DB (not yet existing — NEEDS_CONFIRMATION, Hùng). Never the shared `user` DB.
- Startup guard (PROPOSED): if `NODE_ENV≠production` and the Mongo URI's database name is not in an allow-list (`ecobite`, `ecobite_notification_dev`) the notification module refuses to start its scheduler and sender.
- Real FCM only with a **separate Firebase project / key for dev**; automated tests use a fake provider. Production credentials never in dev.
- The dev seed-reset must not touch `users` (already true) and must be reviewed for the new collections.

### H.6 Logging
Log: `notificationId`, `kind`, `decision`, `reason`, `attempt`, `errorCode`, counts. Never log: tokens, FCM credentials, JWTs, raw provider response bodies, user phone/email, pickup tokens. Use the existing Nest `Logger` convention.

### H.7 Failed requests
Provider outage must not break ordering: notification code is invoked **after** the order state commit, in a try/catch that swallows and logs (the order result is never affected). A failing sweep logs and continues (as `sweepExpired` does). Sends are bounded (concurrency limit, per-run cap) to avoid thundering on a bulk `bag.available`.

---

## I. Metrics and evaluation

### I.1 Definitions

Window columns: **W_open** = 24 h after `decidedAt` (UC-1) / until slot end (UC-2); **W_attr** = `attribution.windowHours` (24 h) after `NOTIFICATION_OPENED`.

| Metric | Numerator | Denominator | Window | Required events |
| --- | --- | --- | --- | --- |
| Eligible users (UC-1) | distinct users passing rules 1–13 at trigger | — (count) | at trigger | `NOTIFICATION_DECIDED` |
| Suppressed by reason | count `NOTIFICATION_SUPPRESSED` grouped by `reason` | all decisions | per day | `NOTIFICATION_SUPPRESSED`, `NOTIFICATION_DECIDED` |
| Provider acceptance rate | `provider_accepted` notifications | notifications with `send_requested` | per day | `…SEND_REQUESTED`, `…PROVIDER_ACCEPTED/REJECTED` |
| Delivery rate | **not measurable in MVP** | — | — | `NOTIFICATION_DELIVERED` (future) |
| Open rate | notifications with `NOTIFICATION_OPENED` within W_open | `provider_accepted` | W_open | `…OPENED` — **lower bound** (events can be lost; denominator includes undelivered) |
| Bag-view rate after open | opened notifications followed by `BAG_VIEWED` of the **same bag** within W_attr | opened (UC-1) | W_attr | `…OPENED`, `BAG_VIEWED` |
| Add-to-cart rate | opened with `ADDED_TO_CART` same bag in W_attr | opened (UC-1) | W_attr | `…OPENED`, `ADDED_TO_CART` |
| Paid-order conversion | opened, followed by an `Order` (`statusHistory.paid` set) containing the bag, within W_attr | opened (UC-1) | W_attr | `…OPENED`, `ORDER_PAID` |
| Cancellation rate | those paid orders later `cancelled` (`cancellation.cancelledBy`) | paid-conversions | order lifecycle (≤ 48 h) | `ORDER_PAID`, `ORDER_CANCELLED` |
| Pickup completion (UC-2) | reminded orders reaching `picked_up` | reminded orders (`provider_accepted`) | until slot end + 2 h | `ORDER_PICKED_UP` |
| Duplicate notification rate | notifications with same `(userId, kind, bagId/orderId, businessDate)` > 1 **sent** | sent notifications | per day | `notifications` rows — **target 0** |
| Frequency per user | sent notifications / user / business day (p50, p95, max) | active users with ≥1 | per day | `notifications` |

### I.2 Reporting rules
Report counts with their denominators, never a bare percentage. No significance claims below an agreed minimum sample (suggest ≥ 30 conversions per arm before any comparison is read; `NEEDS_CONFIRMATION`, a rule of thumb, not a statistical guarantee).

### I.3 Attribution (limits)
- Association rule: an order/cart/view event is *associated* with a notification if it is by the same user, concerns the same `bagId`, and occurs within W_attr after `NOTIFICATION_OPENED` (last-open wins).
- **This is not causality.** A user may already have intended to buy, have seen the bag in the app, or have been influenced by Home. Opens that never produce an event are not evidence of disinterest (events can be lost).
- Users who did not open but purchased are *not* attributed; report them separately as "purchase without open" for context.
- Client clock skew affects ordering; use `receivedAt` for sanity checks.

### I.4 Baseline
Two simple comparators, available without any experiment:
1. **Organic baseline**: paid-order rate for the same bag/area/day-part among users **not** notified (eligible but suppressed by `cooldown_active`/`daily_cap_reached` — a natural, non-random split, so biased; label it as such).
2. **Time baseline**: week-before vs week-after launch for the same restaurant (confounded by seasonality).

### I.5 Future controlled experiment (not built in MVP)
Randomised **holdout**: among eligible users, assign `holdout` with fixed probability (e.g. 10 %) via a deterministic hash of `userId + campaignId`; holdout users get `suppressed: holdout` (logged, not sent) so their downstream behaviour is the control. Compare paid-order rate treatment vs holdout; report a confidence interval and only when sample size was fixed in advance. Never apply to pickup reminders (user-benefit, transactional). Needs `experimentGroup` on `notifications`.

---

## Architecture

### Logical components

```mermaid
flowchart LR
  subgraph Core["Core ordering (EXISTS)"]
    OS[OrdersService<br/>checkout / markPaid / cancel / expire]
    PS[PaymentsService.applyOutcome]
    CS[CatalogService<br/>NO publish workflow]
  end
  subgraph Notif["backend/src/notifications (PROPOSED, to build)"]
    SRC[1 Event source adapters<br/>onBagAvailable · reminder sweep]
    RES[3 Recipient resolver<br/>users area · prefs · tokens · history]
    RULE[2 Rule engine<br/>pure decide]
    DEL[4 FCM provider adapter<br/>no business rules]
    TRK[5 Event tracking service]
    AN[7 Metrics queries]
  end
  APP[Mobile app<br/>expo-notifications · token · open/behaviour events<br/>NOT BUILT]
  DB[(6 MongoDB<br/>notifications · device_tokens · prefs · behavior_events<br/>PROPOSED)]
  FCM[[FCM / APNs<br/>external]]

  PS --> OS
  OS -- state change, after commit --> SRC
  CS -. future publish/restock .-> SRC
  SRC --> RES --> RULE
  RULE -- decision + reason --> DB
  RULE -- send --> DEL --> FCM --> APP
  DEL -- accepted/rejected --> DB
  APP -- opened, bag viewed, added to cart --> TRK --> DB
  OS -. order facts (derived) .-> AN
  DB --> AN
```
(Mermaid renders on GitHub/VS Code preview; the repo's other docs use ASCII trees, so Mermaid is an addition, not an existing convention.)

| # | Component | Responsibility | Status |
| --- | --- | --- | --- |
| 1 | Business event source | `OrdersService` transitions (exist) · reminder sweep (new, same `@Interval` pattern) · bag-available trigger (**missing**; dev-only route first) | partly EXISTING |
| 2 | Rule engine | pure `decide()`, config, `ruleVersion` | PROPOSED |
| 3 | Recipient eligibility | loads user area (read-only `users`), prefs, tokens, history; `decide()` consumes it | PROPOSED |
| 4 | Delivery adapter | one file, FCM HTTP v1, maps errors to `retryable/permanent`, swappable, fake in tests | PROPOSED |
| 5 | Event tracking | validates envelope, idempotent insert, ownership checks | PROPOSED |
| 6 | Storage | §F | PROPOSED |
| 7 | Analytics | aggregation functions/scripts for §I | PROPOSED |

### Trade-offs
- **No queue / no microservice.** Single NestJS instance, MongoDB unique `dedupeKey` for idempotency, `@Interval` sweep for reminders (catches up after downtime). Justification: MVP volume, existing pattern. Limit: with multiple backend instances sweeps run concurrently → safe only because of the unique-key insert-then-send (§D.5). Revisit with a queue if send volume or multi-instance retries grow.
- **Events: direct call vs event emitter.** `CLAUDE.md` says "core emits events"; nothing in the repo does. Minimal option: core services call one public `NotificationsService` method **after commit, fire-and-forget with try/catch**; no new dependency. `@nestjs/event-emitter` would be cleaner but is a new dependency (needs approval). D-N10.
- **Polling vs scheduled per-order timers**: polling a query on `{status, pickupSlot.date}` (existing index `restaurantId, pickupSlot.date, status` is not ideal; a `{status, pickupSlot.date}` index may be needed — Hùng).
- **Recipient query on `users`** is a scan (no index allowed). Alternative: store `areaId` in `device_tokens` (denormalised, needs sync on area change). Rejected for MVP.
- **FCM direct vs Expo Push Service:** `CLAUDE.md` Rule 4 chooses FCM; not both.

### Expo / platform items to verify in Phase B (Rule 4)
Expo SDK 57 `expo-notifications` and the exact token API for **FCM on both platforms** (on iOS, the native token is APNs unless Firebase iOS SDK is added); whether a dev client/EAS build is required (push does not work in Expo Go on Android SDK 53+ and needs a physical device); `app.json` plugin + `google-services.json`. Read https://docs.expo.dev/versions/v57.0.0/ first (as `AGENTS.md` demands). `NEEDS_CONFIRMATION`.

---

## Decisions requiring team confirmation

| ID | Decision | Owner |
| --- | --- | --- |
| D-N1 | Collections: accept `device_tokens`, `notifications`, `behavior_events` **plus** `notification_preferences` (not in the brief) | Hùng |
| D-N2 | Notification settings screen (10.4) & inbox (3.9) are deferred; is a minimal settings switch allowed in MVP? Without it, bag alerts have no opt-in | Product / team |
| D-N3 | Consent default: bag alerts opt-in (off by default) vs on by default | Product |
| D-N4 | Reminders: separate switch, exempt from marketing caps and quiet hours? | Product |
| D-N5 | Include `already_has_order_today` suppression? | Product |
| D-N6 | Order events: derive from `orders` (A, recommended) / thin rows (B) / `Order.attribution` field (C) | Hùng, Kiên |
| D-N7 | Recipient scan on `users.selectedAreaId` (no index) acceptable at MVP volume? | Hùng |
| D-N8 | Slot change after payment is not supported today → reminders assume a fixed slot | Kiên |
| D-N9 | Metrics via scripts, no admin API/role in MVP | Kiên |
| D-N10 | Core→notification coupling: direct public method call vs adding `@nestjs/event-emitter` | Kiên |
| D-N11 | UC-1 trigger: ship with a dev-only trigger until a restaurant publish/restock API exists? Who owns that API? | Kiên, Product |
| D-N12 | Name in copy: "Túi bí ẩn / Mystery Bag" vs "Food Bag" | Product |
| D-N13 | Existence/ownership of `ecobite_notification_dev`, and a separate Firebase dev project | Hùng |
| D-N14 | App must gain an HTTP client for any client-side event or token registration to work (X-6) | Team |
| D-N15 | Logout must call a server revoke of the device token | Team |

## Recommended Phase B order
1. Confirm D-N1, D-N3, D-N6, D-N10, D-N13; Hùng creates `ecobite_notification_dev` and approves schemas.
2. Backend pure core first: `decide()` rule engine + config + tests (no I/O, no Firebase).
3. Schemas/repositories for `notifications` + `device_tokens` + preferences; notification module skeleton; fake provider.
4. Token + preference endpoints; `behavior_events` ingest endpoint.
5. Pickup-reminder sweep end-to-end with fake provider (all triggers already exist).
6. FCM adapter behind the interface; dev Firebase project; Expo/FCM verification on a physical device.
7. App: permission, token registration, open handling + deep links, event emitter (after an HTTP client exists).
8. Bag-available (dev trigger) end-to-end; metrics queries; then revisit publish trigger and UC-3.
