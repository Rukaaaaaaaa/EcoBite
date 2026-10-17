# Customer app ↔ restaurant dashboard

Both clients use the same NestJS backend and MongoDB database. They never connect directly to each other.
The repositories remain separate. No new packages or shared-user indexes are required. Merchant management adds a private `merchantstate` collection and optional management/stock fields to `foodbags`.

## Register and log in

Open the dashboard `/register` and enter the owner's full name, phone, restaurant name, address and password.
Accept the terms and submit. The backend creates a private restaurant account and signs it in immediately.
Subsequent logins use the same phone and password at `/login`. SMS verification is not available; no verification
code is requested or implied. Dashboard JWTs stay in memory, so a page reload requires logging in again.

New accounts are stored in the backend-owned `merchantaccounts` collection, with bcrypt password hashes and
an atomic unique phone index **on that collection only**. Registration creates a server-generated restaurant ID
in the same document; no existing restaurant can be claimed by supplying its ID. Signup never changes shared
`users`, restaurants, or their indexes. Duplicate phone numbers and invalid input are rejected. Existing EcoBite
phones cannot be registered again or shadowed; those accounts can log in when assigned access as described below.

A new restaurant has an empty order list and a private profile. Its owner can create products and publish them
after entering the public restaurant name, address and phone. Publishing creates its public catalog/pickup records.
For a new catalog restaurant, the owner's selected area is used when present; otherwise its profile city is matched to a catalog area (or the first area when no city is supplied). Category defaults to the first catalog category. Existing restaurant area/category assignments are preserved. An operator can
link the new account ID to an existing restaurant through `RESTAURANT_ACCESS` after verifying ownership.
Registration alone never grants access to another restaurant's products or orders.

## Restored dashboard management

All `/api/merchant/manage/*` routes require authentication and the server-controlled restaurant assignment. No client-supplied restaurant ID can override that assignment.

| Method | Path after `/api/merchant/manage` | Behavior |
|---|---|---|
| GET / POST | `/profile` | Read/update restaurant details; public name, address, phone and coordinates are projected into the shared catalog. |
| POST | `/bank` | Validate and save bank details privately. |
| GET / POST | `/products` | List all restaurant products, including drafts/paused products; create a product. |
| POST | `/products/:id` | Update owned product metadata and offered stock without overwriting reservations. |
| POST | `/products/:id/status` | Publish or pause an owned product. |
| GET / POST | `/preferences` | Read/save notification choices per authenticated account. Delivery is not configured. |
| POST | `/password` | Verify current password and store the new bcrypt hash with a compare-and-set. |
| GET | `/wallet`, `/wallet/transactions` | Derive balances/history from successful bank-transfer orders and stored withdrawal requests. Cash is excluded. |
| POST | `/withdrawals` | Create a withdrawal awaiting password confirmation. |
| GET | `/withdrawals/:code` | Read a request belonging to the assigned restaurant. |
| POST | `/withdrawals/:code/confirm` | Verify the owner's password and atomically reserve available funds. Replays cannot debit twice. |

Product stock uses atomic total/window decrements and daily per-customer counters. Checkout enforces active status, repeating weekdays, pickup windows, capacity and customer limits. Cancellation restores reserved counts. Schedule/capacity changes are rejected while a product has unfinished orders; repeat schedules do not automatically replenish stock. Customer catalog responses omit private product metadata and counters.

The original overview and analytics screens calculate real order metrics in the dashboard. Revenue counts successful payments on completed orders. No sample figures or fabricated weight measurements are shown in live mode.

Withdrawal requests retain the existing 10% fee and remain `processing` for an operator; there is no automated payout, SMS delivery or payout completion endpoint. Confirmation uses the account password. SMS login/verification, push delivery and staff invitations remain unavailable and are labeled in the UI. Set `MONGODB_URI` to retain changes after backend restarts.

## Configure

1. Run this repository's backend (`cd backend`, `npm run start:dev`). Use the same backend URL in both clients.
2. Customer `.env.local`: `EXPO_PUBLIC_API_URL=http://<backend-host>:3000/api`.
3. Dashboard `.env.local`: `VITE_API_URL=http://<backend-host>:3000/api` and `VITE_DEMO_MODE=false`.
4. **Optional for existing restaurants/accounts:** in backend `.env`, assign an account ID to an existing restaurant ID:

   ```dotenv
   RESTAURANT_ACCESS={"<owner-user-id>":"<restaurant-id>"}
   ```

   Use the exact string ID returned by `/api/me` (or the `account.id` in login), not an email or phone.
   This is a server-managed access list: one restaurant per account; several accounts may manage the same restaurant.
   A person with backend configuration access must provision it. Clients cannot select or grant a restaurant.
   Self-registered restaurant accounts use their own stored restaurant ID when no override exists. Ordinary customer accounts still need an explicit assignment.
5. Restart the backend after changing access, and restart/reload the clients after changing their URLs.
6. Register a new restaurant account or sign in with an assigned account's phone and password. Its JWT remains in memory;
   refreshing the dashboard requires signing in again. SMS login and password reset are not provided by this integration.

For a phone, use the server's LAN address rather than `localhost`; allow port 3000 through the firewall.
Use HTTPS when hosting remotely. Set `MONGODB_URI` for durable/shared data; the development in-memory database resets on restart.
Never use `/api/dev/*` as production restaurant endpoints or seed/reset the shared Atlas database.

## Merchant API (all `/api/merchant`)

| Method | Path | Contract |
|---|---|---|
| POST | `/register` | Public: `{ fullName, phone, password, restaurantName, address }` → `{ accessToken, account, restaurant }`; new private restaurant account |
| POST | `/login` | Public: `{ identifier, password }` → `{ accessToken, account, restaurant }`; checks assigned access before returning a token |
| GET | `/session` | Assigned account and restaurant |
| GET | `/orders` | Orders for assigned restaurant, newest first, including unpaid/expired/cancelled orders |
| GET | `/orders/:id` | Assigned restaurant's order; a foreign order is 404 |
| POST | `/orders/:id/advance` | `{ expectedStatus: "paid" | "preparing" }`; immediate next preparation step, guarded against stale/repeated clicks |
| POST | `/pickup/lookup` | `{ token }`; checks ready order's opaque pickup token, scoped by restaurant |
| POST | `/orders/:id/verify-pickup` | `{ token }`; ready → qr_verified; single use |
| GET | `/products` | Read-only catalog for the assigned restaurant |

Protected requests use `Authorization: Bearer <jwt>`. Every protected route resolves access from server-managed assignments or the authenticated merchant account; never a client-supplied restaurant ID.
Order responses retain all line items, discounts, totals, cash/bank payment status and lifecycle timestamps.
Customer phone numbers are masked; customer IDs and pickup secrets are omitted from merchant reads.
The predictable `EB-...` order code is a reference only, never pickup authorization.
Swagger is at `/api/docs`.

## Shared flow

Customer checks out → order appears in dashboard → owner confirms (paid → preparing) → marks ready →
customer presents pickup QR/token → owner verifies (ready → qr_verified) → customer taps receipt confirmation →
both see picked_up. Cash orders enter paid as "confirmed" with payment pending until receipt confirmation.
Customer cancellations and payment expiry also appear in the dashboard. Bank confirmation continues through SePay.

The dashboard polls visible order views and its pending badge every 3 seconds, with focus refresh, no overlapping
poll requests and stale-response protection. The customer app's existing order/pickup polling sees the same mutations.
There is no WebSocket dependency. Network failures are surfaced; the dashboard never falls back to demo data.

Until camera scanning is implemented, staff enter the **case-sensitive `pk_...` token** shown as selectable text
below the customer's pickup QR. After staff verification, the dashboard shows a separate waiting-for-customer state.
It does not bypass customer receipt confirmation.

Live dashboard navigation includes overview, order handling, products, profile, settings, analytics and wallet requests,
using the persisted management routes above. The UI does not present demo finances as live data.
`VITE_DEMO_MODE=true` explicitly opts into the original isolated demo instead.

## Validate

Backend: `npm run test:e2e` (including `test/merchant.e2e-spec.ts`), `npm test`, `npm run lint`, `npm run build`.
Customer: `npx tsc --noEmit`, `npm run verify` after the selectable pickup-token change.
Dashboard: `npm run typecheck`, `npm run build`, `npm run test:orders` (headless browser, free ports 3000/5174). The browser check covers signup validation, automatic sign-in, logout/login and order handling.

On the shared environment, place an order for the assigned restaurant and follow the full flow above in both clients.
Repeat with cash and bank transfer. Verify another restaurant's account cannot read or mutate that order.
Do not use live payment or modify team database records merely to run automated checks; e2e tests use disposable MongoDB.
