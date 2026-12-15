# AI Notification — Data Dictionary

Reference for [AI_NOTIFICATION_SPEC.md](AI_NOTIFICATION_SPEC.md). Nothing marked `PROPOSED` exists in the codebase.

Tags: `EXISTING_VERIFIED` (seen in the repo, file given) · `PROPOSED` · `NEEDS_CONFIRMATION`.

## 1. Existing entities used (read-only by this feature)

| Entity / field | Type | Tag | Source | Used for |
| --- | --- | --- | --- | --- |
| `users._id` | ObjectId \| string | EXISTING_VERIFIED | `schemas.ts` `UserSchema` | `userId` = `String(_id)` |
| `users.selectedAreaId` | string \| null | EXISTING_VERIFIED | same | area match (UC-1) |
| `users.role` | string (free) | EXISTING_VERIFIED | same | no admin role defined |
| `users` push token / preference field | — | **absent** | — | cannot be added (shared collection) |
| `restaurants.areaId` | string (indexed) | EXISTING_VERIFIED | `RestaurantSchema` | area match |
| `restaurants.name`, `.pickupLocationId` | string | EXISTING_VERIFIED | same | content |
| `areas.name` | string | EXISTING_VERIFIED | `AreaSchema` | content |
| `foodbags.left` | number ≥ 0 | EXISTING_VERIFIED | `FoodBagSchema` | availability; changed only by conditional `$inc` |
| `foodbags.pickupWindow{start,end,label}` | mixed | EXISTING_VERIFIED | same | window-over rule |
| `foodbags.price/originalPrice` | number (VND) | EXISTING_VERIFIED | same | discount % in copy |
| `foodbags.createdAt/publishedAt/status` | — | **absent** | — | no "new bag" signal in data |
| `orders.userId, restaurantId, items[], status, paymentStatus, createdAt` | various | EXISTING_VERIFIED | `OrderSchema` | reminders, attribution |
| `orders.pickupSlot{date,start,end,label}` | mixed | EXISTING_VERIFIED | same | reminder time (`start===end`) |
| `orders.statusHistory{placed,paid,preparing,ready,qr_verified,picked_up,cancelled,expired}` | ISO strings | EXISTING_VERIFIED | `types/order.ts` | derived `ORDER_*` events |
| `orders.cancellation{reason,cancelledBy,cancelledAt,refund}` | object \| null | EXISTING_VERIFIED | same | cancellation metric (`reason` text not copied) |
| `orders.pickupQr.token` | string | EXISTING_VERIFIED | same | **never** put in a notification/event |
| `payments` (PaymentSession) | collection | EXISTING_VERIFIED | `PaymentSchema` | payment outcome already mirrored in `orders.paymentStatus` |
| `@nestjs/schedule` | dependency | EXISTING_VERIFIED | `backend/package.json` | reminder sweep |
| Global `JwtAuthGuard`, `@CurrentUserId()` | guard/decorator | EXISTING_VERIFIED | `common/auth.ts`, `auth.module.ts` | authenticated endpoints |
| `BUSINESS_TIME_ZONE = Asia/Ho_Chi_Minh` | constant | EXISTING_VERIFIED | `domain/policy.ts` | time math |
| Deep-link scheme `ecobite` | string | EXISTING_VERIFIED | `app.json` | notification routes |
| Notification code, tokens, prefs, events | — | **absent** | — | all `PROPOSED` below |

## 2. Proposed collections

### 2.1 `device_tokens` — PROPOSED (decision D-N1, Hùng)

| Field | Type | Req | Rel / note | Tag |
| --- | --- | --- | --- | --- |
| `_id` | string `dvt_…` | ✔ | | PROPOSED |
| `userId` | string | ✔ | → `users._id` (string form) | PROPOSED |
| `token` | string | ✔ | secret; never logged | PROPOSED |
| `tokenHash` | string (sha-256) | ✔ | unique | PROPOSED |
| `platform` | `android`\|`ios` | ✔ | | PROPOSED |
| `status` | `active`\|`invalid`\|`revoked` | ✔ | | PROPOSED |
| `appVersion` | string | | | PROPOSED |
| `createdAt`,`updatedAt`,`lastSeenAt` | Date | ✔ | | PROPOSED |
| `invalidatedAt`, `invalidReason` | Date, string | | | PROPOSED |

Indexes: unique `{tokenHash}`; `{userId,status}`; TTL-style cleanup 90 d after invalidation. Writer: backend (token endpoints, provider-error handler). Retention: 90 d after invalid/revoked.

### 2.2 `notification_preferences` — PROPOSED, NEEDS_CONFIRMATION (D-N1/D-N3)

| Field | Type | Req | Note |
| --- | --- | --- | --- |
| `_id` | string = `userId` | ✔ | one per user |
| `bagAlerts` | boolean | ✔ | default false if no doc |
| `pickupReminders` | boolean | ✔ | default true if no doc |
| `updatedAt` | Date | ✔ | |

Indexes: `_id`. Writer: backend (`PATCH`). Retention: while account exists.

### 2.3 `notifications` — PROPOSED (D-N1)

| Field | Type | Req | Rel / note |
| --- | --- | --- | --- |
| `_id` | string `ntf_…` | ✔ | |
| `userId` | string | ✔ | → users |
| `kind` | `NotificationKind` | ✔ | |
| `dedupeKey` | string | ✔ | unique |
| `status` | `NotificationStatus` | ✔ | latest state |
| `suppressionReason` | `SuppressionReason` | if suppressed | |
| `reasons` | `SuppressionReason[]` | | all failing rules |
| `ruleVersion` | string | ✔ | |
| `bagId` / `restaurantId` / `orderId` | string | | → foodbags / restaurants / orders |
| `payload` | `{title, body, route}` | if decided | no sensitive data |
| `decidedAt` | Date | ✔ | |
| `attempts[]` | `{attempt, tokenId, requestedAt, outcome, providerMessageId?, errorCode?}` | | embedded |
| `providerAcceptedAt`, `openedAt` | Date | | |
| `experimentGroup` | `treatment`\|`holdout` | | future |

Indexes: unique `{dedupeKey}`; `{userId,decidedAt:-1}`; `{kind,status,decidedAt:-1}`; sparse `{orderId}`. Writer: backend only (`openedAt` via the open-report endpoint). Retention 180 d.

### 2.4 `behavior_events` — PROPOSED (D-N1)

Client-reported events only (see §3). Indexes: unique `{eventId}`; `{userId,occurredAt:-1}`; `{type,occurredAt:-1}`; sparse `{notificationId}`; `{bagId,type,occurredAt:-1}`. Writer: backend ingest endpoint (`userId` from JWT). Retention 90 d raw.

### 2.5 Changes to existing models

| Model | Change | Tag |
| --- | --- | --- |
| `users` | none — forbidden (shared) | EXISTING_VERIFIED constraint |
| `Order` | none by default; option C `attribution.notificationId?: string` | NEEDS_CONFIRMATION (D-N6) |
| `FoodBag` | none; `publishedAt` optional later | NEEDS_CONFIRMATION |
| `OrdersService` | add a post-commit call to the notification public API (code change, not schema) | NEEDS_CONFIRMATION (D-N10, Kiên) |

## 3. Event types

Envelope (all events): `eventId` string(UUID) · `type` enum · `occurredAt` ISO UTC string · `receivedAt` Date (server) · `userId` string · `source` `app|backend|provider` · `platform` `android|ios|web|server` · `schemaVersion` int(=1) · optional `notificationId`, `bagId`, `restaurantId`, `orderId`, `meta` (whitelist). — **PROPOSED**

| Event | Extra required fields | Authoritative component | Stored in | Tag |
| --- | --- | --- | --- | --- |
| `NOTIFICATION_DECIDED` | `kind`, `ruleVersion` | backend rule engine | `notifications` row | PROPOSED |
| `NOTIFICATION_SUPPRESSED` | `kind`, `reason`, `ruleVersion` | backend rule engine | `notifications` row | PROPOSED |
| `NOTIFICATION_SEND_REQUESTED` | `attempt`, `tokenId` | backend adapter | `notifications.attempts` | PROPOSED |
| `NOTIFICATION_PROVIDER_ACCEPTED` | `attempt`, `providerMessageId` | FCM response (recorded by backend) | `notifications.attempts` | PROPOSED |
| `NOTIFICATION_PROVIDER_REJECTED` | `attempt`, `errorCode`, `retryable` | FCM response (recorded by backend) | `notifications.attempts` | PROPOSED |
| `NOTIFICATION_DELIVERED` | — | none available | **not emitted in MVP** | NEEDS_CONFIRMATION |
| `NOTIFICATION_OPENED` | `notificationId` | app (unverifiable) | `behavior_events` (+ `notifications.openedAt`) | PROPOSED |
| `DESTINATION_OPENED` | `notificationId`, `screen` | app | `behavior_events` | PROPOSED |
| `BAG_VIEWED` | `bagId` | app | `behavior_events` | PROPOSED |
| `ADDED_TO_CART` | `bagId`, `quantity` | app (cart is client-only) | `behavior_events` | PROPOSED |
| `ORDER_CREATED` | `orderId`, `restaurantId` | **backend** `OrdersService.checkout` | derived from `orders.createdAt` (D-N6 A) | PROPOSED |
| `ORDER_PAID` | `orderId` | **backend** `OrdersService.markPaid` | derived from `statusHistory.paid` | PROPOSED |
| `ORDER_CANCELLED` | `orderId`, `cancelledBy` | **backend** `cancel` / `expire` | derived from `statusHistory.cancelled/expired` | PROPOSED |
| `ORDER_PICKED_UP` | `orderId` | **backend** `confirmReceived` | derived from `statusHistory.picked_up` | PROPOSED |
| `NOTIFICATION_RECEIVED_FOREGROUND` (optional) | `notificationId` | app | `behavior_events` | NEEDS_CONFIRMATION (not a delivery metric) |

## 4. Enumerations (all PROPOSED)

**`NotificationKind`**: `bag_available`, `pickup_reminder`, `recommendation` (future).

**`NotificationStatus`**: `decided`, `suppressed`, `send_requested`, `provider_accepted`, `provider_rejected`, `opened`. (`delivered` reserved, unused in MVP.)

**`TokenStatus`**: `active`, `invalid`, `revoked`.

**`SuppressionReason`**

| Code | Applies to | Meaning |
| --- | --- | --- |
| `bag_not_found` | UC-1 | bag id unknown |
| `bag_sold_out` | UC-1 | `left < 1` (also at pre-send re-check) |
| `bag_window_over` | UC-1 | past `pickupWindow.end` |
| `restaurant_no_area` | UC-1 | restaurant missing `areaId` |
| `user_no_area` | UC-1 | `selectedAreaId` null |
| `area_mismatch` | UC-1 | user area ≠ restaurant area |
| `opted_out` | all | preference off / consent missing |
| `no_active_token` | all | no active, non-stale token |
| `quiet_hours` | UC-1/3 | inside quiet hours |
| `daily_cap_reached` | UC-1/3 | per-user daily cap |
| `cooldown_active` | UC-1/3 | global or per-restaurant cooldown |
| `already_has_order_today` | UC-1 (optional) | active order at same restaurant |
| `duplicate` | all | `dedupeKey` already exists |
| `order_not_found` | UC-2 | |
| `order_cancelled_or_expired` | UC-2 | status `cancelled`/`expired` |
| `order_already_collected` | UC-2 | `qr_verified`/`picked_up` |
| `payment_not_success` | UC-2 | `placed` or `paymentStatus≠success` |
| `too_late` | UC-2 | after slot start, or < `minLeadMinutes` |
| `invalid_order_data` | UC-2 | unparsable slot etc. |
| `holdout` | UC-3 / future experiment | randomised control |
| `engine_error` | all | exception in the engine (fail-closed) |

**Provider error classes** (`errorCode` → handling): `UNAVAILABLE`/`INTERNAL`/`QUOTA_EXCEEDED` → retryable; `UNREGISTERED`/`INVALID_ARGUMENT`(token)/`SENDER_ID_MISMATCH` → permanent, token `invalid`. (FCM error names `NEEDS_CONFIRMATION` against the FCM HTTP v1 docs in Phase B.)

## 5. Authority matrix

| Fact | Authoritative component | Client may report? |
| --- | --- | --- |
| Decision / suppression reason | backend rule engine | no |
| Provider accepted / rejected | backend (from FCM response) | no |
| Device delivery | none (not verifiable in MVP) | no |
| Notification opened | app | yes (indicative) |
| Bag viewed, added to cart | app | yes (indicative) |
| Order created / paid / cancelled / expired / picked up | backend `OrdersService` (`orders.statusHistory`) | **never** |
| Token validity | FCM response (+ app refresh) | app registers, backend invalidates |
| Preferences | backend, set by the owning user | yes (own only) |
