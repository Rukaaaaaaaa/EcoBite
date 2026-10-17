# Notification rule engine — new bag available (Phase B1)

Pure, rule-based decision logic for **UC-1, "new bag available"**
(`docs/ai-notification/AI_NOTIFICATION_SPEC.md` §B.1, §C.4). Not machine learning.
No database, network, filesystem, provider, Nest module, endpoint or schema:
nothing imports it yet and it imports nothing from the rest of the backend.

## Location and files

`backend/src/notifications/rules/`

| File | Responsibility |
| --- | --- |
| `bag-available.types.ts` | input / config / decision contracts |
| `bag-available.config.ts` | provisional defaults, `resolveBagAvailableConfig`, `validateBagAvailableConfig` |
| `bag-available.rules.ts` | `decideBagAvailable(input, configOverride?)` |
| `local-time.ts` | time-zone, `HH:mm` and midnight-crossing window helpers |
| `bag-available.spec.ts` | unit tests (fake in-memory data only) |
| `index.ts` | public exports |

## Run the tests

```bash
cd backend
npm test -- src/notifications     # or: npx vitest run src/notifications
npx tsc --noEmit && npm run lint
```

## Contract

`decideBagAvailable(input, config?)` → `BagAvailableDecision`. Input (all plain data):
`now` (injected `Date`, the clock is never read), `user.selectedAreaId`, `bag` (`id, restaurantId, left, pickupWindow.end`) or `null`,
`restaurant` (`id, areaId`) or `null`, `preferences` (`bagAlerts`) or `null`, `tokens[]` (`status, lastSeenAt`; never the token),
`history[]` (`kind, outcome, decidedAt, bagId?, restaurantId?`).

Output: `status`, `reasonCode` (primary), `reasons[]` (all failing rules, spec order), `explanation`,
`notificationType`, `ruleVersion`, `evaluatedAt`, `metadata` (`businessDate`, `localTime`, `bagId`, `restaurantId`, `sentToday`, `invalidFields`).
Metadata holds no tokens, user ids, area ids, names or input values.

**Status naming.** `SEND` / `SUPPRESS` / `INVALID_INPUT` as requested for this task. The spec used lower-case `send` / `suppress` and an
`engine_error` reason; here bad data is `INVALID_INPUT` (reason `invalid_config`, `invalid_reference_time` or `invalid_input`).
Reason codes otherwise match the data dictionary. The decision never throws on bad data (fail-closed).

## Rules (first failing = primary reason; order = spec §C.4)

1 `bag_not_found` · 2 `bag_sold_out` (`left < 1`) · 3 `bag_window_over` (local time ≥ window end, end exclusive) ·
4 `restaurant_no_area` · 5 `duplicate` (any earlier `bag_available` row for the same bag on the same local day, sent **or** suppressed, as a `dedupeKey` row would be) ·
6 `user_no_area` · 7 `area_mismatch` · 8 `opted_out` · 9 `no_active_token` (active and seen within the stale limit) ·
10 `quiet_hours` · 11 `daily_cap_reached` · 12 `cooldown_active` (global, or same restaurant).

Validation first: config → reference time → other fields. A missing bag/restaurant given as `null` is a known business case (suppress);
a malformed or `undefined` value is `INVALID_INPUT`. A restaurant whose id differs from `bag.restaurantId` and a history entry dated after `now` are invalid.

## Configuration (`BagAvailableConfig`) — all values PROVISIONAL, copied from spec §C.3, none approved

| Key | Default | Note |
| --- | --- | --- |
| `timeZone` | `Asia/Ho_Chi_Minh` | same zone as the backend's `BUSINESS_TIME_ZONE`; used for quiet hours, "today", bag window |
| `dailyCapPerUser` | 2 | integer ≥ 0; `0` blocks all |
| `cooldownMinutes` | 120 | after the last **sent** marketing notification |
| `perRestaurantCooldownMinutes` | 360 | same restaurant |
| `quietHours` | `21:00`–`07:00` | start inclusive, end exclusive, may cross midnight; `null` disables; `start === end` is invalid |
| `tokenStaleAfterDays` | 60 | exactly the limit is still fresh |
| `bagAlertsDefault` | `false` | used when the user has no preference document (open decision D-N3) |

## Conservative choices made (non-blocking, change if the team decides otherwise)

- Cap and cooldown count only **sent** `bag_available` / `recommendation` rows. `pickup_reminder` rows are ignored (transactional status is open: D-N4).
- A `suppressed` row blocks a repeat for the same bag/day as `duplicate` (idempotent re-runs) but does not use up the cap.
- Cooldown/cap "today" is the local day in `timeZone`.
- Quiet hours are checked before the cap, as in the spec; suppressed users are not deferred.

## Not supported / deferred

Pickup reminders (UC-2; no reminder time or exceptions invented), recommendations (UC-3), `already_has_order_today` (D-N5 undecided),
`holdout`/experiments, content rendering, deep links, loading data, persistence, sending, retries, metrics, any endpoint or schema.
Unresolved decisions: D-N3 (opt-in default), D-N4, D-N5 and the approval of every default above.
