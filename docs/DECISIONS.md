# EcoBite customer app — implementation decisions

Decisions **D-1 … D-17** are approved and recorded in [`SCREEN-MAPPING.md`](./SCREEN-MAPPING.md) §12 ("Decisions (approved)"). They are not repeated or changed here. This file records decisions that came up **after** U0, when an implementation detail needed a call.

## D-38 — Guest login for the contest demo: one tap into a shared demo account

**Context.** For the Data Centric AI 2026 presentation the jury must be able to try the app without registering or typing credentials, on the real data (the team's Atlas database through the deployed backend). D-9 (no guest preview) stays: browsing without an account is still not supported.

**Decision.**
- Login shows **"Trải nghiệm bằng tài khoản khách"** when `EXPO_PUBLIC_GUEST_LOGIN=1` (`.env`, EAS `preview`; `production` sets `0`). It signs into an **ordinary, shared account** through the normal `POST /auth/login` (`authService.loginAsGuest`, `features/auth/loginAsGuest`), so it works with the already deployed backend: no backend change, no new route, no anonymous session. The routing after it is the normal login routing.
- The account is the demo account `duong.nguyen@email.com` (on Atlas: `usr_001`, name and area set, email verified, real orders), unless `EXPO_PUBLIC_GUEST_EMAIL` / `EXPO_PUBLIC_GUEST_PASSWORD` name another. These values are bundled into the app, so only a shared demo account may be used. The mock (no backend) uses its own demo account.
- The guest login is **not remembered on the device** (like "Ghi nhớ tôi" unticked).
- The guest account **cannot change its email** (`guestEmailLocked`), so a visitor cannot lock the next one out. Name and area can still be changed.
- Known effect of a shared account: what one visitor leaves (cart, favourites, AI chat, D-32 / D-37) and the orders they place are real data of that account and are seen by the next visitor.

## D-37 — The AI chat and its history are kept per account

**Context.** D-36 kept conversations only until the app was reopened. They should stay with the account until the customer deletes them, like the cart (D-32).

**Decision.**
- **Server:** the account's document in `accountstates` gains `extras` (named per-account data). `PUT /api/me/extras/aiConversations { value }` replaces the saved chat; `GET /api/me/state` returns it under `extras`. Only allow-listed names are accepted (`unknown_account_data`), the value must be an object or array, at most 300 kB as JSON (`account_data_too_large`); the backend's JSON body limit is raised to 400 kB for it.
- **What is saved:** the history and which conversation is open (`{ currentId, conversations }`, at most 30 conversations and the latest 60 messages of each). So after a reload or a new login the history is back and the chat shows the conversation that was open; "+ Hội thoại mới" and deleting work as before and are saved too.
- **Wiring without breaking module rules:** `features/account/account-sync.ts` gained generic channels (`AccountSyncChannel`: read / write / reset / subscribe) and knows nothing about AI. `features/ai` exports `aiChatAccountChannel` (plain functions over its own store) and imports no account or auth code. Only the root layout connects the two (`useAccountSync(ACCOUNT_CHANNELS)`).
- **Logout** resets every channel, so the next account on the device never sees the previous one's chat. Restored data is validated field by field (`restoreAiChat`); malformed entries are dropped.
- **Mock (no backend):** kept in memory per account (survives logout / login, not a reload).

## D-36 — AI history: conversations kept for the session, select-to-delete

**Context.** The history screen (11.5) was a placeholder and leaving the chat kept only one conversation. The design (Figma 24:8050, 74:186, 74:617) lists past conversations by day, with "+ Hội thoại mới" and "Xóa hội thoại".

**Decision.**
- **Saved as it goes, for this app session** (`features/ai/chat-store.ts`): every conversation with a message is in the history (`getConversations`); the current one stays in the chat after leaving it, until "+ Hội thoại mới" (the old one stays listed) or until the app is reopened, which starts empty. Nothing is written to the device or the backend (no real AI, and the AI module may not use the account or core services); the screen says so. A row opens that conversation in the chat to read or carry on.
- **List** (`buildHistoryGroups`, pure): newest first, grouped Hôm nay / Hôm qua / Tuần trước / Trước đó in Vietnam days; title = the customer's first message, emoji from its words, "17:28 · gợi ý 3 túi" (older rows show the date and are dimmed). The earlier mock list of five fake conversations is no longer shown.
- **Header actions** (`CollapsingActionButton`): labelled pills "Hội thoại mới" and "Xóa hội thoại" that shrink to the right into 36 px icon buttons once the list scrolls, with a line under the header.
- **Delete:** the trash turns on selection; rows show red checkboxes, and two buttons fade in at the bottom right: select / unselect all, and confirm (enabled with at least one selected). Confirm asks "Xoá N hội thoại?" (or "Xoá tất cả hội thoại?") with "Có, xoá" / "Không". Deleting the open conversation also empties the chat.
- *(Superseded by D-37: conversations are now kept per account and cleared from the device at logout.)*

## D-35 — AI chat redesign: no scripted greeting, the orb flies into the header

**Context.** The AI screen opened with a scripted "Chào Dương 👋 …" message and chips. The new design (Figma 24:7741 empty chat, 24:7820 conversation) starts from a big orb and four starters, and the customer's words open the conversation.

**Decision.**
- **Empty chat:** the orb (`AiHeroOrb`, 104 px, in the same EcoBite green as the floating `AiOrb`, not the design's pastel / purple sphere, so the assistant looks the same everywhere), "Bạn muốn ăn gì hôm nay?" / "Hãy nhập câu hỏi của bạn nhé.", four starter cards (`AiPromptCard`; `aiPromptCards` in `data/ai`: "Hôm nay ăn gì?", "Món cay, giá rẻ?", "Ăn healthy?", "Gợi ý cho tôi") and the new input ("Ví dụ: món cay, rẻ, healthy…", send button inside the field).
- **No scripted greeting** (`AI_GREETING` removed): the first bubble is always the customer's.
- **Transition** (`components/ai/use-orb-flight.ts`, purely visual): the first message, typed or a starter, makes the orb shrink from 104 to 32 px and fly to its place left of "EcoBite AI" in the header while the title and starters fade out (520 ms); then the conversation shows. A chosen starter is sent as the customer's own green bubble. Positions are measured on screen (`measureInWindow`); if that fails the screen switches without the flight. Returning to a conversation already in progress opens straight in the chat state.
- **Bubbles:** customer = solid green with white text on the right; assistant = white with a soft lift on the left, no avatar; new bubbles fade and rise in.
- The "Bản thử nghiệm: câu trả lời được mô phỏng" line is gone from the screen, as in the design; the replies are still the mock service (no real AI).

## D-34 — Account lists the design's rows; only "Nhà hàng đã lưu" gets a screen for now

**Context.** The Account design (Figma 24:6758, reference 10.1) lists more rows than the app had: saved restaurants, wallet & cards, promo codes, notifications, settings, help, terms.

**Decision.**
- **Account shows all of them**, in the design's two cards. "Đơn hàng của tôi" (count) and **"Nhà hàng đã lưu"** (count) are real. The six rows whose screens do not exist (wallet & cards, promo codes, notifications, settings, help, terms) are **shown dimmed with a "Sắp có" badge and are not tappable**: no dead buttons, no invented numbers (the design's wallet balance and voucher count are not shown). Each becomes tappable when its screen is built.
- **"Nhà hàng đã lưu" = `/account/saved`** (`app/account/saved.tsx`, reference 3.10; 40 routes): the catalog restaurants the account gave a heart (`getSavedRestaurants`, `useSavedRestaurants`), i.e. the favourites saved per account (D-32). A heart there removes the restaurant from the list; the empty state leads to "Nhà hàng gần bạn".
- The rows "Thông tin cá nhân" and "Khu vực mặc định" were removed, as in the design: both are in Edit Profile, opened by "Sửa". The header gear and the impact card's "Xem chi tiết" are not added (no settings / impact-detail screen).
- Icons for the new rows are the reference's own paths (`wallet`, `ticket`, `settings`, `help`, `terms`).

## D-33 — Cash at the restaurant is a real payment method (two methods only)

**Context.** The payment method screen listed four methods with only QR bank transfer enabled (D-4, D-10). The product now offers exactly two, both usable: QR bank transfer and cash at the restaurant. E-wallet and card are not listed.

**Decision.**
- **A cash order skips the payment QR.** Checkout with `paymentMethod: 'cash'` (`api.checkout`, `POST /api/checkout`) creates the orders already confirmed: `placed -> paid` in the same step, with their pickup QR, `paymentMethod: 'cash'` and **`paymentStatus: 'pending'`**. The lifecycle stays linear and gains no state (D-2): for a cash order `paid` means "confirmed", and the app labels it "Đã xác nhận đơn" (`getOrderStatusLabel`) instead of "Đã thanh toán". Pure rule `confirmCashOrder` in `utils/order-lifecycle.ts`, copied in `backend/src/domain/order-lifecycle.ts`.
- **The money is collected at pickup.** `picked_up` ("Tôi đã nhận đủ túi") sets a cash order's `paymentStatus` to `success` (`transitionOrder`). Until then the screens say "Trả tiền mặt tại quán", never "Đã thanh toán".
- **No payment session, no hold timer.** `createPayment` refuses `cash` (only a bank transfer has a QR); the 10-minute hold and the expiry sweep only concern `placed` orders, so a cash order waits for its pickup time. A multi-restaurant cash checkout confirms every order at once (the sequential payment of D-18 does not apply) and goes to the confirmation screen ("Đặt đơn thành công"), then Pickup QR as usual (D-3).
- **Cancelling** a cash order follows the same rule as any order (only before `preparing`); there is nothing to refund (`refund.status: 'none'`).
- **Known trade-off:** a cash order holds its bags without any money paid, so a customer who never comes costs the restaurant those bags. Nothing limits this yet (no deposit, no cap per account, no automatic release after the pickup time).

## D-32 — The cart and the favourites belong to the account (saved on the server)

**Context.** The cart and the hearts lived in memory only: reloading the app, or logging out and in again, lost them. The product should behave like a real app: what an account added or saved is still there when it comes back.

**Decision.**
- **Saved per account on the backend**, not on the device: collection `accountstates` (`_id` = user id, `cart` = lines `{ foodBagId, quantity, ownBox }`, `favorites` = keys like `restaurant:res_02`). Routes (JWT): `GET /api/me/state`, `PUT /api/me/cart { items }`, `PUT /api/me/favorites { favorites }`. Nothing is added to the shared `users` documents. D-15 still holds: only the login token is kept on the device.
- **App:** `features/account/account-sync.ts` (started once in the root layout) follows the auth, cart and favourites stores. Signing in, or the remembered login at launch (D-26), loads the account's state; every later change is saved; **logout only empties the device**, the saved copy comes back at the next login, on any device. Two accounts on one phone never see each other's cart.
- **A restored cart is re-validated against today's catalog** through the normal add rules: a bag that no longer exists or is sold out is dropped, a quantity above what is left is reduced, name and prices are today's; the saved copy is then brought in line. **Pickup times are not saved** (they are today's and are chosen at checkout, D-30). A completed checkout empties the saved cart with the local one.
- **Mock (no backend):** the same service kept in memory per account, so it survives logout / login but not a reload; real persistence needs the backend.

## D-31 — "Nhà hàng gần bạn": the full list behind Home's "Xem tất cả" (Figma 41:7)

**Context.** "Xem tất cả" of Home's "Nhà hàng gần bạn" section opened Search. The design gives it its own list.

**Decision.**
- **Route `/nearby`** (`app/(main)/nearby.tsx`), a hidden screen of the tab navigator like `/categories` (`href: null`, not a tab; tabs and AI orb stay). 38 routes. Back returns to Home; a row opens Restaurant Detail.
- It lists **every restaurant** in the order of Home's row (selected area first, `useNearbyRestaurants`), whatever category Home is filtered by, with the same row as Search (`RestaurantListCard`).
- Each row has a **heart** (`RestaurantListCard.favorite` / `onToggleFavorite`): the same session favourite as the hearts on Home's cards (`favorites-store`, no persistence). There is still no "saved restaurants" screen, so the design's hint was reworded to "Chạm biểu tượng trái tim để lưu quán bạn yêu thích."
- **"Phổ biến hôm nay" has the same kind of list** (added later): "Xem tất cả" of that section opens `/popular` (`app/(main)/popular.tsx`, hidden screen; 39 routes): every bag that can still be bought, in Home's order without the cap of six (`getAllPopularBags`, `usePopularBags`), one row per bag ("quán · Còn N túi · nhận …"); a row opens Food Bag Detail.
- **Bags have no favourite heart any more**: only restaurants can be saved (`FavoriteKind = 'restaurant'`). The heart was removed from Home's bag cards.

## D-30 — Pickup times follow the real clock

**Context.** Every pickup time of the day was offered whatever the time: at 17:32 a customer could still choose 16:30.

**Decision.**
- **A pickup time has passed once the clock (Vietnam time, UTC+7, not the device timezone) reaches it**: at 17:32, 16:30 and 17:30 are gone and 18:00 is the first one offered. Rule `isSlotPassed` in `features/checkout/checkout-logic.ts`, copied in `backend/src/domain/pickup-window.ts` (change both together). No lead time is added.
- **App.** Select Pickup Time lists only times still ahead (`listSlotsInWindow`), re-read every 15 s while the screen is open (`useBusinessMinutes`), so a time drops out the moment it passes; when every time of the bags' window has passed the screen says "Đã qua giờ nhận hôm nay". A time chosen earlier that passes before the order is placed counts as not chosen: Checkout shows "Chưa chọn giờ" again (`buildCheckoutView`), and `selectPickupSlot` / `placeCheckout` refuse it (`slot_passed`), keeping the cart.
- **Backend.** `GET /api/restaurants/:id/pickup-slots` leaves passed times out, and `POST /api/checkout` answers `400 pickup_slot_passed` for one, so an old app or a slow customer cannot order for a time that has gone.
- **Clock seam.** The app reads the time through `utils/clock.ts` (`getNow`, `getBusinessMinutes`); `npm run verify` pins it to 10:00 with `setClock`, and the backend e2e suite fakes `Date` the same way, so the checks do not depend on when they run. Production code never calls `setClock`.

## D-29 — Real bank confirmation through a SePay webhook

**Context.** D-28 made the payment QR a real VietQR but payments were still confirmed by the simulator. After deploying the backend, the team asked for real transaction verification and chose SePay (it watches the receiving bank account, so the D-28 QR stays as it is).

**Decision.**
- `POST /api/payments/webhook/sepay` (`payments/sepay-webhook.*`), public but authenticated with SePay's `Authorization: Apikey <SEPAY_WEBHOOK_KEY>`. Unset key = route 404, simulator as before.
- Matching is pure (`payments/sepay.ts`): transfer note `EB…` from SePay's `code`, else the content; the order's **pending** session for that note (`PaymentsService.findPendingByTransferNote`, a run-out hold is expired first); amount ≥ `money.total` → `applyOutcome(session, 'success')`, the same entry point as the simulator, so order lifecycle, pickup QR and the app are unchanged.
- Each SePay transaction id is processed once (`banktransactions`, `_id` = `sepay_<id>`). `underpaid`, `unmatched` (no note / no pending session / late money) and `ignored` (outgoing) change nothing and stay there for a person; refunds remain manual.
- With the key set **only the webhook pays**: the payment screen stays on "waiting" until real money arrives. The simulator never resolves a payment by itself (`PAYMENT_SIMULATOR_RESOLVE_AFTER_MS` ignored, the DevMenu scenario is clamped to `resolveAfterMs: 0`, timers of sessions created before the switch are ignored). Only the explicit `/api/dev/payments/:id/resolve` still forces one while dev routes are on (`DEV_ROUTES=false` removes it).

## D-28 — The backend's payment QR is a real VietQR; confirmation stays simulated

**Context.** The payment QR held a `MOCK-PAYMENT|…` string that no banking app could read. The team asked for a dynamic payment QR (one per session, amount and transfer note pre-filled).

**Decision.**
- When `BANK_BIN` and `BANK_ACCOUNT_NUMBER` are set in `backend/.env`, `PaymentsService.createPayment` puts a VietQR (NAPAS 247, EMVCo, dynamic `010212`) in `PaymentQr.payload`: bank BIN, account number, `money.total` in VND and the order's transfer note (`orderCodeToTransferNote`). Built by the pure `backend/src/payments/vietqr.ts`. Unset = the mock string, as before; the app's own mock (`services/payment`) is unchanged.
- **Only the QR is real.** No provider is called and no money is checked: sessions are still resolved by the simulator, `/api/dev/*` or the DevMenu. Step 2 (a bank webhook such as SePay calling `applyOutcome`, matched by transfer note and amount) is not built.
- The app does not change: `PaymentQrCard` already renders `qr.payload`. A payment QR still never verifies as a pickup QR.

## D-27 — "Danh mục món ăn": a category screen opened from Home (Figma 24:947 / 24:1231)

**Context.** Home's row shows six categories; the catalog has more (Bánh, Chay, and whatever the team adds to `categories`). The design adds a "Danh mục món ăn ›" link above the row and a screen listing every category.

**Decision.**
- **Routes `/categories`** (`app/(main)/categories.tsx`, Figma 24:1231) **and `/category/[id]`** (`app/(main)/category/[id].tsx`, Figma 24:1369), registered in the tab navigator with `href: null`: they are **not tabs** (D-14 is unchanged: Home · Orders · Cart · Account), but the tab bar ("Trang chủ" active) and the AI orb stay visible, as designed. 37 routes.
- **Every number is counted from the loaded catalog** (`getCategoryOverview` in `features/discovery/home-logic.ts`; the database when the backend is used): "Đang có N túi" = bags still buyable today over all restaurants, "từ M nhà hàng" = restaurants with at least one such bag, "N quán" per category = restaurants of that category ("Tất cả" = all). The static `Category.count` field is not used. The city is the selected area's (`useAuth().area.city`).
- **Navigation: Home → "Danh mục món ăn" → a category's restaurants → Restaurant Detail**, and back goes one level up each time (category → "Danh mục món ăn" → Home; the restaurant is pushed on the root stack, so its back returns to the category). The category row on the category screen switches category in place (`router.setParams`), without stacking screens.
- **The category screen reuses Search Results' pieces**: `SearchControls` (plus a quick "Dưới 50k" chip), the filter and sort sheets, `RestaurantListCard` and the rules of `utils/search-refine`, through `features/discovery/category-browse.ts` (`getCategoryRestaurants`). Default order: nearest (the mock `distanceKm`, no GPS). "Tất cả" lists every restaurant.
- Home's own category row still filters Home; its filter lives in a session store (`home-category-store.ts`, no persistence, reset on logout).
- A category without a drawing in the app (added later in the database) uses the "Tất cả" grid icon. The hint card opens `/ai`, like the orb.

## D-26 — The login is remembered on the device (30 days, sliding)

**Context.** The auth session lived in memory only, so every app restart (and every web reload) sent the customer back to the login screen.

**Decision.**
- A login, and a verified registration, is **remembered for 30 days**. The backend's access token (JWT, `JWT_EXPIRES_IN=30d`) is stored on the device: `expo-secure-store` (Keychain / Keystore) on iOS / Android, `localStorage` on web, behind `services/storage/session-storage.ts`. This is the only thing the app persists (D-15 extended for this one package).
- **Sliding window.** When the app opens, `session-restore.ts` calls `authService.restoreSession()`: the stored token is exchanged for a fresh 30-day one (`POST /api/auth/refresh`) and the session is rebuilt (`login_succeeded`), so the customer lands where their account is, normally Home. Opening the app within 30 days keeps them signed in indefinitely; staying away longer means logging in again. An expired / invalid token is forgotten; an unreachable server keeps it for the next launch.
- **No flash of the login screen.** The restore runs once per launch (5 s timeout); until it finishes the root layout keeps the native splash and the root guard does not redirect.
- **"Ghi nhớ tôi"** on Login (ticked by default) is now real: unticked = signed in until the app is closed, nothing kept on the device. **Logout** forgets the device immediately.
- The mock follows the same rules with a stored account id (only the seeded demo account survives a reload there, since mock accounts live in memory).

## D-25 — Email verification: a registration becomes an account only after its 4-digit emailed code

**Context.** Registration used a 4-digit code sent before the account existed, so every account started verified and the email could never change. The product now needs email verification for signed-in accounts (also after an email change), with a stronger code.

**Decision.**
- **Register keeps a pending registration, not an account** (revised 2026-10-10). `POST /api/auth/register` (public) validates, checks the email / phone against `users`, and stores the registration in the backend's own `otpchallenges` (phone, email, password hash, `emailVerified: false`, hashed code); it emails a **4-digit code** (the 4 boxes of reference 1.8). Nothing is written to `users`. `POST /api/auth/register/verify { email, code }` with the right code creates the account in `users` with `emailVerified: true`, deletes the registration and signs the customer in; `POST /api/auth/register/resend { email }` sends a new code. Code: `crypto.randomInt`, stored only as an HMAC, valid **5 minutes**, **5 tries**, a new code at most every **60 s**. No SMS anywhere; the phone is collected but not verified.
- **Not verified within 5 minutes = register again.** MongoDB's TTL index on `otpchallenges.purgeAt` removes the registration when its last code expires; `410 registration_expired` tells the app, which returns to Register with the reason (`endedBecause: 'registration_expired'`). Registering again (same email, or same phone with a corrected email) replaces an unfinished registration. A pending registration cannot log in. (An earlier version created the account first and deleted it after 5 minutes; replaced because unverified accounts never belong in the shared `users` collection.)
- **Verification is required, no skip.** Auth stage `registration_pending` (after `unauthenticated`) routes to the code screen (`/otp`); "Đổi email" / "Huỷ đăng ký" leave the registration (back to Register / Welcome). After an email change, stage `email_unverified` keeps a signed-in customer on the same screen (JWT routes `/api/auth/email/send|verify`, same code rules); the server also refuses checkout for an unverified email (`403 email_not_verified`).
- **The email is editable in Edit Profile.** Saving a different address (`PATCH /api/me { email }`, must be free) resets `emailVerified`, drops the pending code, emails a code to the new address and sends the customer to the code screen; after verifying they return to the app with profile and area kept. A code sent to an old address never verifies a new one.
- **Delivery:** SMTP settings in `backend/.env` (`SMTP_HOST/PORT/USER/PASS`, `MAIL_FROM`; Mailtrap in development). Without them (development) the code is written to the server log. The app's mock uses the fixed code `1234`.

## D-18 — Multi-restaurant payment is sequential, one payment session per order (U1.5)

**Context.** A cart can hold bags from several restaurants (D-1), and checkout creates one `Order` per restaurant. Each order has its own Payment QR (`PaymentSession`, 10-minute hold) and, once paid, its own Pickup QR. The existing `PaymentService` models exactly one session per order; there is no "pay several orders with one QR" capability.

**Decision.** Keep that model. After "Tiếp tục thanh toán":

1. `placeCheckout` validates the real cart (not empty, every restaurant has a pickup time, QR bank transfer selected), creates **all** orders with `api.checkout` (one per restaurant, one shared `checkoutId`), **clears the cart** (the orders are committed) and creates the payment session of the **first** order only.
2. The customer pays orders **one after another**. A restaurant's session (and its 10-minute hold) is created when its turn comes (`ensurePaymentSession`, idempotent per order).
3. After a payment succeeds, Payment Success (7.3) shows "Thanh toán đơn tiếp theo" while another order of the same checkout is still `placed`. Expired or cancelled siblings are skipped.
4. When no order is waiting for payment, Payment Success goes **directly** to Pickup QR (8.3) of the first paid, not-yet-picked-up order (D-3 unchanged, no 8.1 in between). Moving between the Pickup QRs of several orders is U1.6.

`features/checkout/checkout-logic.getCheckoutProgress` derives all of this from the orders themselves (same `checkoutId`, ordered by order code); nothing about the sequence is stored separately.

**Retry / expiry.** A failed payment leaves the order `placed`; "Thử thanh toán lại" creates a **new session for the same order** (never a new order) inside the 5-minute window. An expired hold expires the order (terminal); the customer restarts from the bag (Đặt lại túi này) and the cart is not refilled.

**Why not one combined payment.** It would need a combined amount and a combined QR that the payment/order model does not have, and would blur "one order = one restaurant = one pickup QR".

## D-19 — Screen order Summary → Payment Method (U1.5)

**Conflict found.** The approved mapping (D-4, rows 6.4/6.7/6.8) orders the screens *Checkout → Payment Method (6.8) → Order Summary (6.7) → place order*. The U1.5 brief specifies *Checkout → Pickup Time → Order Summary → Payment Method → Payment QR*.

**Decision.** Follow the U1.5 brief (it is the more recent, explicit instruction and its tests assume it): Order Summary shows the payment method (QR bank transfer, the only enabled one) and opens Payment Method; **orders are created on Payment Method → "Tiếp tục thanh toán"**, then the first Payment QR opens. D-4 itself (Payment Method screen included, QR only enabled, others "Sắp có") is unchanged; only its position in the sequence differs from the mapping table. The route `/order/payment-method` (mapped as ➕ in the route table) is now registered (34 routes).

## D-20 — Pickup slots are validated against the bags' pickup window (U1.5)

A restaurant's pickup time must be inside the daily pickup window of **every** bag of that restaurant in the cart (the intersection of the windows) and must still have capacity. Slots outside the window are not listed; full slots are listed disabled ("Đã hết chỗ"). If the bags never overlap (for example an 18:00–20:00 bag and a 20:00–21:00 last-call bag from the same restaurant) the screen says so and the customer must remove one of them. Enforced in `features/checkout` (`getPickupWindow`, `canSelectSlot`, `selectPickupSlot`).

## D-21 — Multi-order pickup is sequential and derived from the orders (U1.6)

**Context.** A multi-restaurant checkout (D-1, D-18) leaves several orders, each with its own pickup QR, token, restaurant and state.

**Decision.** Pickup stays **per order** and the flow is sequential. Every pickup screen is addressed by `orderId` (`/order/[orderId]/pickup-qr`, `…/ready`, …); nothing merges orders or shares a token. After payment the customer lands on the Pickup QR of the first paid, not-yet-picked-up order (D-18). When an order reaches `picked_up`, Order Completed offers the **next** sibling of the same `checkoutId` that is still paid and not picked up ("Nhận đơn tiếp theo" → its Pickup QR), or, when a sibling is still unpaid, its payment ("Thanh toán đơn tiếp theo"). Expired and cancelled siblings are skipped. This is derived on demand by `features/pickup/getNextPickupStep` from the orders themselves; there is no extra stored state, so leaving the flow never loses anything: `resolvePickupRoute(order)` maps every lifecycle status to the screen the order belongs on (paid / preparing / ready → Pickup QR, qr_verified → QR Verified, picked_up → Completed, placed → payment, expired / cancelled → none) and the pickup screens redirect there when opened at the wrong stage. Pickup QR shows "Đơn 1/2" when the checkout has several orders.

## D-22 — Verification and completion map onto the existing six-step lifecycle (U1.6)

**Context.** The U1.6 brief describes "QR verified" and "ready → picked_up" as one step, but the approved lifecycle (D-2) has `ready → qr_verified → picked_up` and the label "QR đã được xác nhận" belongs to `qr_verified`.

**Decision.** No lifecycle state is added or skipped:

- **Staff scan** (`api.verifyPickupQr`, mocked; no camera) = `ready → qr_verified`. It is refused unless the token is THIS order's pickup token, the order is `ready` and the QR was not used before (errors "Invalid pickup QR", "Order is not ready for pickup", "Pickup QR already used"). A payment QR payload, an order code, another order's token, or a made-up value never matches; cancelled, expired and unpaid orders have no pickup QR at all. The customer app never scans: it polls the order and moves to QR Verified when the order becomes `qr_verified`. In development the scan (and the restaurant's preparing / ready steps) are the existing DevMenu "Advance" control (D-17).
- **Customer confirmation** "Tôi đã nhận đủ túi" (QR Verified screen) = `qr_verified → picked_up` ("Đã nhận hàng"), guarded by `confirmReceived`. "Tôi đã tới quán" (Customer Arrives) only opens the Pickup QR; it changes nothing.
- The pickup token is `pk_<time/counter>` plus random characters: opaque, not the order id, not the order code, not the payment QR payload.

**Screens.** 8.1 Pickup Instructions (`pickup-instructions`), 8.2 Order status timeline (`status`), 8.3 Pickup QR (`pickup-qr`), 8.4 Order Ready (`ready`, also the preparing state), 8.5 Customer Arrives (`arrived`), 8.6 QR Verified (`verified`), 8.7 Order Completed (`completed`). The brief's numbering differs from the reference; the route/screen mapping in `SCREEN-MAPPING.md` is used. From Pickup QR the customer reaches Instructions, then Order Ready, then Customer Arrives, back to the Pickup QR for the staff scan, then QR Verified and Completed.

## D-23 — Orders belong to an account, and the whole app sits behind the auth gate (U1.7)

**Context.** Until U1.6 every order was stamped with the demo user and nothing outside the auth screens was guarded, so a freshly registered customer would have seen the demo user's history and a signed-out customer could still open Orders or Account.

**Decision.**
- `api.checkout({ cart, userId })` stamps the orders with the signed-in account (`placeCheckout` passes `getAuthState().account?.id`; the default stays the demo user), and `api.listOrders({ userId })` returns one account's orders. Order History and Account read only the signed-in account's orders; the finished-order detail treats another account's order as "not found". Seed orders belong to the demo account, so a new customer starts with the empty state.
- One root guard (`useAuthGate` → `getProtectedRedirect`, mounted in the root layout) sends anyone without a fully set-up session (`location_selected`) to the auth screen they belong on (`resolveAuthRoute`). Only the splash and the `(auth)` group are public. The first-login flow (Register → OTP → Create Profile → Location Permission → Select Location → Home) and the returning-user shortcut are unchanged.
- Orders (`/orders`) has the three reference segments (Đang xử lý / Đã xong / Đã huỷ). `resolveOrderRoute` (D-5) opens a live order in its flow (placed → payment, paid / preparing / ready → `/order/[orderId]/status`, qr_verified → QR Verified) and a finished one (picked_up, cancelled, expired) in `/order/[orderId]`; the detail screen redirects a live order to its flow. History screens are read-only: they never call a mutating service.

## D-24 — What logout clears, what Edit Profile changes, where Account numbers come from (U1.7)

- **Logout** (`features/account/signOut`) clears the auth session (`signed_out`), the cart, and the temporary checkout / payment sessions, then goes to `resolveAuthRoute` (Welcome, since onboarding was seen). Orders are the account's data and are not deleted: logging in again brings the history back (the reference dialog says active orders are kept). The cart is never persisted between sessions.
- **Edit Profile** (`/account/edit`, mapped ➕ 10.2) changes what the user model supports: display name and default area, saved in the auth account and in the session auth state (Home reads the area). The phone is read-only; birth date and change-password are not modelled. Since D-25 the email is editable too (a new address must be verified again).
- **Account numbers** (bags saved, kg of food, kg of CO₂, order counts) are derived from the account's own orders through `utils/impact` instead of the static `User.impact` sample, so they stay consistent with Order History.
- **Deferred** (their reference screens are not in the approved flow): saved restaurants, wallet, promo codes, notifications, settings, help, terms, "my impact" detail (10.3–10.8), invoice (7.7), review (9.7), cancel (8.8), report a problem (4.7). "Đặt lại túi này" is built without its own sheet (9.6): it adds the bags to the current cart through the normal add-to-cart rules and opens Cart.

## Not built in U1.5 (by design)

- Promo screen (6.5) and the promo row on Checkout: the promo model and pricing (`cart.promoCode`, `priceCartGroups`) work, but there is no UI to choose a code yet.
- "Sao chép số tài khoản" on the Payment QR (needs `expo-clipboard`, not installed, D-15), "Tôi cần trợ giúp", "Đổi cách thanh toán" (only one method), "Huỷ đơn" (8.8 is not routed).
