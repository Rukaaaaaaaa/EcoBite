# EcoBite API

NestJS 12 + MongoDB (Mongoose) backend for the EcoBite customer app. It
implements the contracts the app already codes against (`src/services/api`,
`auth`, `payment`) and enforces the same product rules: self-pickup only, one
order per restaurant (D-1), linear lifecycle with `cancelled` / `expired`
outside it (D-2), 10-min payment hold and 5-min retry, Payment QR ≠ Pickup QR.

## Run

```bash
cd backend
npm install
cp .env.example .env      # optional, every value has a dev default
npm run start:dev         # http://localhost:3000/api   ·   Swagger: /api/docs
```

Without `MONGODB_URI` the server starts a throwaway **in-memory MongoDB**
(downloaded on first run) and loads the demo data, so nothing else needs to be
installed. For a persistent database set `MONGODB_URI` (local MongoDB or Atlas)
and run `npm run seed` once.

### Shared Atlas database

The team database is `user` on `cluster0.p8awf9a` (put the URI with `/user` in
`.env`). Its **`users` collection is shared with another backend**:

- the `User` schema follows the fields already there (`fullName`, `avatar`,
  `role`, `phoneVerified`, `emailVerified`, `locationPermission`,
  `selectedAreaId`, ISO-string `createdAt` / `updatedAt`); new accounts get an
  ObjectId `_id` and are exposed to the app as `String(_id)`;
- documents created elsewhere are read but never rewritten; an unreadable
  password hash simply fails login;
- no indexes are built on `users` (`autoIndex: false`), so there is no unique
  email/phone index: registration checks for an existing account instead;
- `npm run seed` and `POST /api/dev/seed/reset` wipe **only this backend's
  collections** (restaurants, orders, payments, …), never `users`; the demo
  account is added only when missing.

Demo account: `duong.nguyen@email.com` / `0912 345 678`, password `EcoBite123`.
Registration is verified by **email OTP only** (no SMS). Set `SMTP_USER` / `SMTP_PASS`
(a Gmail address + Google App Password, see `.env.example`) to send real emails;
without them the OTP is `1234` (`OTP_DEV_CODE`) and is only printed in the server log.

```bash
npm test            # domain unit tests
npm run test:e2e    # whole-API scenarios on an in-memory MongoDB
npm run lint
npm run build
```

## Layout

```
src/
  domain/      pure rules, copied from the app (see domain/README.md), no Nest/Mongoose
  database/    Mongoose schemas (string _id = the app's ids) + connection
  auth/        register → email OTP (Gmail SMTP) → account, login, JWT, /me
  catalog/     areas, categories, restaurants, food bags, pickup slots, promos (public)
  orders/      checkout, order reads, cancel, pickup QR, lifecycle, stock, expiry
  payments/    payment sessions (simulated bank), retry, expiry
  dev/         /api/dev/*: restaurant, staff scan, bank stand-ins (never in production)
  seed/        demo data exported from the app's src/data/mock
```

## Endpoints (prefix `/api`, Bearer token unless marked public)

| Endpoint | App equivalent |
| --- | --- |
| `POST auth/register` (public): emails the OTP | `authService.register` + `sendOtp` |
| `POST auth/otp/send { email }` (public) | `authService.sendOtp(email)` |
| `POST auth/otp/verify { email, code }` (public) → `{ accessToken, account }` | `authService.verifyOtp(email, code)` |
| `POST auth/login` (public) → `{ accessToken, account }` | `authService.login` |
| `GET me`, `PATCH me { name?, areaId? }` | `updateName`, `saveArea`, Edit Profile |
| `GET areas`, `categories`, `restaurants?q=`, `restaurants/:id`, `food-bags?restaurantId=`, `food-bags/:id`, `pickup-locations/:id`, `promos` (public) | `api.list*` / `api.get*` |
| `GET restaurants/:id/pickup-slots` (public) | `api.listPickupSlots` (today, real capacity) |
| `POST checkout { cart }` → `{ checkoutId, orders }` | `api.checkout` |
| `GET orders`, `GET orders/:id` | `api.listOrders`, `api.getOrder` |
| `POST orders/:id/cancel { reason }` | `api.cancelOrder` |
| `GET orders/:id/pickup-qr` | `api.getPickupQr` |
| `POST orders/:id/confirm-received` | `api.completePickup` ("Tôi đã nhận đủ túi") |
| `GET payment-methods` (public) | `paymentService.listPaymentMethods` |
| `POST orders/:id/payments { method? }` | `paymentService.createPayment` (returns the open session if any) |
| `GET payments/:id` | `paymentService.getPaymentStatus` |
| `POST payments/:id/retry` | `paymentService.retryPayment` |
| `POST dev/orders/:id/advance` | `api.simulateRestaurantProgress` (DevMenu) |
| `POST dev/orders/:id/staff-scan { token? }` | `api.verifyPickupQr` (DevMenu) |
| `POST dev/payments/:id/resolve { outcome }`, `PUT dev/payment-scenario` | `setMockPaymentScenario` |
| `POST dev/seed/reset` | reset to demo data |

`api.markOrderPaid` and `api.expireOrder` are not endpoints: the server does
them itself when a payment succeeds or a hold runs out.

Errors: `{ statusCode, code, message }`; switch on `code` (`bag_unavailable`,
`pickup_slot_invalid`, `pickup_qr_invalid`, `order_not_payable`, …).

## What the server guarantees

- **Prices come from the database.** The cart's names and prices are ignored.
- **No overselling.** Stock is reserved with a conditional `$inc` at checkout
  and released when an order expires or is cancelled.
- **Status changes are compare-and-set** on the previous status, through the
  pure lifecycle rules, so concurrent requests cannot both apply.
- **Holds end on time.** A `placed` order expires when its hold (or retry
  window) ends: on the next read, or by a 30 s background sweep.
- **Pickup token** is random and single-use; payment QR payloads never verify.
- **Orders belong to accounts.** Another account's order or payment is "not found".

## Not built yet

- Real bank / VietQR provider + webhook
  (`PaymentsService.applyOutcome` is the entry point), refunds.
- Restaurant / staff accounts: their actions only exist as `/api/dev/*`.
- Refresh tokens, rate limiting.
- The app still uses its mocks; an HTTP client implementing the same service
  interfaces is the next step.
