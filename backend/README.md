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
installed. With `MONGODB_URI` (the team's Atlas database) the server **only
uses the data that is there**: it never seeds, resets or wipes it
(`POST /api/dev/seed/reset` answers `403 seed_not_allowed`).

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
- the demo data (in-memory database only) never touches documents in `users`
  that exist; the demo account is added only when missing.

### Team data: read as stored

The catalog (`restaurants`, `foodbags`, …) is maintained by the team, also from
the AI assistant's side (`health_profiles`, `assistant_conversations` are
theirs). The backend reads it as stored and writes only what the app does
(accounts, orders, payments, stock, email codes):

- a food bag without `pickupWindow` / `summary` / `art` is served with defaults
  (whole pickup day 16:30 – 21:30, the contents, art from `categoryTags`);
  nothing is written back (`catalog/food-bag-format.ts`);
- a bag whose restaurant does not exist is not listed (404 on its own URL).

Demo account: `duong.nguyen@email.com` / `0912 345 678`, password `EcoBite123`.
### Email verification (4-digit code)

**Registration is verified before the account exists.** `POST /api/auth/register`
stores the registration in `otpchallenges` (phone, email, password hash,
`emailVerified: false`, hashed code) and emails a 4-digit code
(`crypto.randomInt`, stored as an HMAC, valid 5 minutes, 5 tries, a new code at
most every 60 s). Nothing goes into `users` until `POST /api/auth/register/verify`
gets the right code: then the account is created with `emailVerified: true` and
the registration is deleted. A registration not verified within 5 minutes is
removed by MongoDB (TTL on `purgeAt`): register again.

Changing the email later (`PATCH /api/me { email }`) resets `emailVerified`; the
new address is verified signed in (`/api/auth/email/send|verify`, same code
rules). Checkout needs a verified email. There is no SMS.

Codes go out over SMTP configured in `backend/.env`. Development with Mailtrap
(Email Testing → your inbox → SMTP credentials):

```
SMTP_HOST=sandbox.smtp.mailtrap.io
SMTP_PORT=2525
SMTP_USER=<mailtrap username>
SMTP_PASS=<mailtrap password>
MAIL_FROM=EcoBite <no-reply@ecobite.vn>
```

Without `SMTP_USER` / `SMTP_PASS` (development only) nothing is sent and the
code is printed in the server log (`Verification code for …`).

Check delivery without registering anyone:

```bash
npm run test:email -- you@gmail.com
```

It sends one test code through the real sender and prints the SMTP account and
message id (or the exact error). Every real send is also logged by the
backend: `Verification email sent to … (message …)`. If it says sent but
nothing arrives, look in Spam / Promotions.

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
  auth/        register, login, JWT, /me, email verification (4-digit code over SMTP)
  catalog/     areas, categories, restaurants, food bags, pickup slots, promos (public)
  orders/      checkout, order reads, cancel, pickup QR, lifecycle, stock, expiry
  payments/    payment sessions (simulated bank), retry, expiry
  dev/         /api/dev/*: restaurant, staff scan, bank stand-ins (never in production)
  seed/        demo data for the in-memory database only (tests, offline dev)
```

## Endpoints (prefix `/api`, Bearer token unless marked public)

| Endpoint | App equivalent |
| --- | --- |
| `POST auth/register` (public) → `{ email, resendAfterSeconds, expiresInSeconds }`; pending registration in `otpchallenges`, no account | `authService.register` |
| `POST auth/register/resend { email }` (public); `429 email_code_too_soon` + `retryAfterSeconds`, `410 registration_expired` | `authService.resendRegistrationCode` |
| `POST auth/register/verify { email, code }` (public) → `{ accessToken, account }` (account created, verified); `400 email_code_invalid` + `attemptsLeft`, `429 email_code_locked`, `410 registration_expired` | `authService.verifyRegistration` |
| `POST auth/email/send` (after an email change) → `{ email, resendAfterSeconds, expiresInSeconds }`; `429 email_code_too_soon` | `authService.sendEmailCode` |
| `POST auth/email/verify { code }` (after an email change) → account; `400 email_code_invalid`, `429 email_code_locked`, `410 email_code_expired`, `400 email_code_missing` | `authService.verifyEmailCode` |
| `POST auth/login` (public) → `{ accessToken, account }` (token valid 30 days) | `authService.login` |
| `POST auth/refresh` → `{ accessToken, account }`: a still-valid token for a fresh 30-day one (remembered login, called when the app opens); `401` = log in again | `authService.restoreSession` |
| `GET me`, `PATCH me { name?, areaId?, email? }` (a new email resets `emailVerified`; `409 email_taken`) | `updateName`, `saveArea`, `updateEmail` |
| `GET areas`, `categories`, `restaurants?q=`, `restaurants/:id`, `food-bags?restaurantId=`, `food-bags/:id`, `pickup-locations/:id`, `promos` (public) | `api.list*` / `api.get*` |
| `GET restaurants/:id/pickup-slots` (public) | `api.listPickupSlots` (today, real capacity) |
| `GET me/state`, `PUT me/cart`, `PUT me/favorites` | `accountStateService`: the account's saved cart and favourites (collection `accountstates`, D-32) |
| `POST checkout { cart }` → `{ checkoutId, orders }` | `api.checkout` |
| `GET orders`, `GET orders/:id` | `api.listOrders`, `api.getOrder` |
| `POST orders/:id/cancel { reason }` | `api.cancelOrder` |
| `GET orders/:id/pickup-qr` | `api.getPickupQr` |
| `POST orders/:id/confirm-received` | `api.completePickup` ("Tôi đã nhận đủ túi") |
| `GET payment-methods` (public) | `paymentService.listPaymentMethods` |
| `POST orders/:id/payments { method? }` | `paymentService.createPayment` (returns the open session if any) |
| `GET payments/:id` | `paymentService.getPaymentStatus` |
| `POST payments/:id/retry` | `paymentService.retryPayment` |
| `POST dev/orders/:id/mark-paid` | `api.markOrderPaid` (DevMenu: the bank confirms now) |
| `POST dev/orders/:id/expire` | `api.expireOrder` (DevMenu: the hold ends now) |
| `POST dev/orders/:id/advance` | `api.simulateRestaurantProgress` (DevMenu) |
| `POST dev/orders/:id/staff-scan { token? }` | `api.verifyPickupQr` (DevMenu) |
| `POST dev/payments/:id/resolve { outcome }`, `PUT dev/payment-scenario` | `setMockPaymentScenario` |
| `POST dev/seed/reset` | reset to demo data (in-memory database only; 403 on Atlas) |

In normal use the server marks orders paid / expired itself when a payment
succeeds or a hold runs out; the two dev routes only force it.

### Real bank confirmation: SePay webhook (D-29)

`POST payments/webhook/sepay` (public, `Authorization: Apikey <SEPAY_WEBHOOK_KEY>`;
404 while the key is unset). SePay posts every movement on the receiving
account. The transfer note (`EB2409017`, from SePay's `code` or the content)
finds the order's **pending** payment session; money ≥ the order total calls
`PaymentsService.applyOutcome(…, 'success')`, exactly like the simulator, so
the app's payment screen moves on by itself. Every delivery is stored once in
`banktransactions` (`_id` = `sepay_<id>`, a repeated delivery is answered as a
duplicate) with its `result`: `paid`, `underpaid` / `unmatched` (nothing
changes, logged for a person: refund or manual fix), `ignored` (outgoing).
Money that arrives after the 10-minute hold is `unmatched`: the order is
expired. With the key set only the webhook pays: no simulator timer (the dev
scenario is clamped to 0, older sessions' timers are ignored); only the
explicit `dev/payments/:id/resolve` remains while dev routes are on.

SePay setup: link the bank account of `BANK_ACCOUNT_NUMBER`; in "Cấu hình
công ty → Cấu trúc mã thanh toán" use prefix `EB`; add a webhook with URL
`https://<backend>/api/payments/webhook/sepay`, authentication "API Key"
(same value as `SEPAY_WEBHOOK_KEY`), and "Bỏ qua nếu không có code thanh toán"
off (the backend reads the content itself).

## Using it from the app

Set `EXPO_PUBLIC_API_URL` in the app's `.env.local` (see the app's
`.env.example`), e.g. `http://192.168.1.8:3000/api`, start this server, then
fully reload the app. The app's `services/*/http-*.ts` adapters implement the
same interfaces as the mocks, so no screen changes. A phone needs the PC's LAN
IP (not `localhost`) and Windows Firewall must allow port 3000.

Errors: `{ statusCode, code, message }`; switch on `code` (`bag_unavailable`,
`pickup_slot_invalid`, `pickup_qr_invalid`, `order_not_payable`, …).

## Timestamps: Vietnam time

Every timestamp this backend writes (orders, status history, pickup QR,
payments, users, email-code `resendAt` / `expiresAt`, `holdUntil`) is a string in
Vietnam time with a fixed format: `2026-10-08T14:54:44.650+07:00`
(`toBusinessIso` in `domain/time.ts`). One format and one offset means these
strings sort and compare in time order, which the expiry queries rely on.

The only BSON `Date` left is `emailverifications.purgeAt`: MongoDB's TTL index only
works on a real Date, so Atlas shows that one in UTC (same moment as
`expiresAt`). Documents written by the other backend keep their own (UTC)
format.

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

- Refunds (cancelled paid orders, `underpaid` / `unmatched` transfers): manual,
  from `banktransactions`. Bank confirmation itself is the SePay webhook (D-29).
- Restaurant / staff accounts: their actions only exist as `/api/dev/*`.
- Rate limiting; revoking a remembered login server-side (logout only forgets it on the device).
