# Restaurant distance

In the restaurant dashboard, open **Hồ sơ nhà hàng → Liên hệ và địa chỉ** (`/profile/contact`). Enter the complete address, click **Tìm vị trí từ địa chỉ**, choose a result, check the map pin and save. Coordinates can also be entered manually. Changing an address clears its previous pin until a new position is confirmed. Public restaurant and primary pickup-location records receive the saved address/coordinates.

In the customer app, **Tài khoản → Thông tin cá nhân** offers an optional default address. Search, choose the matching position, check it on the map and click **Lưu vị trí mặc định**. This is separate from saving name/email/district. Customers can delete it without changing their district.

Distances use this order:

1. Current foreground GPS, when the customer grants permission and a fix is available.
2. The address/position saved privately to that account.
3. The selected account district's centre, explicitly labeled approximate.
4. Unknown when neither origin nor restaurant coordinates are available.

The kilometres are great-circle (straight-line) distances, not road/walking routes. Walking minutes are not fabricated. Live Home/nearby results sort by calculated distance; distance filters exclude unknown values. A restaurant with no confirmed coordinates still displays unknown distance.

GPS permission is requested automatically the first time it is undetermined, then the app watches for movement in the foreground. Denial is not repeatedly prompted; Home shows the permission/failure status and a retry button. Temporary `inactive` transitions (such as a permission dialog) do not cancel the fix. Returning from the background starts a fresh position lookup. GPS stays in memory on the device and is cleared when the account changes, signs out, or the app goes into the background. Address searches send the entered address to the configured geocoder. The saved address is stored in `customerlocations` under the authenticated account ID and is never included in the restaurant/customer-order API. `MONGODB_URI` is required to retain it across backend restarts.

Live nearby recommendations require an accepted restaurant position (`locationVerified`) and available stock within **10 km**, sorted nearest first. Sample/unconfirmed coordinates are ignored for distance recommendations, but records are not deleted. Pins explicitly saved by the owner qualify; the backend also resolves missing pins from merchant-created restaurants' public addresses, persists the result with `locationSource: address_lookup`, and skips coarse city/district-only matches. Failed address resolution leaves distance unknown and retries after five minutes. Existing non-sample pins previously saved in merchant profiles remain usable. Owners can correct any resolved pin in the dashboard.

GPS changes recalculate loaded catalog distances immediately. The foreground catalog refreshes every 15 seconds to receive newly published bags and updated restaurant positions. Home, nearby/popular lists and the live chat recommendation service share these real distances. Live chat no longer returns suggestions from the fixed sample catalog; it respects available stock, the distance radius and parsed price constraints. Offline demo mode remains separate.

`GET/POST /api/location/saved` reads/saves the authenticated customer's default position. POST `{ "address": "", "point": null }` clears it. `GET /api/location/origin` resolves the saved-position/district fallback. `POST /api/location/search` accepts `{ "address": "..." }` and returns candidates; authentication is required. GPS is never posted to these endpoints automatically.

Address lookup uses [Photon](https://github.com/komoot/photon), backed by OpenStreetMap. The backend caches results for 30 days, deduplicates requests, bounds its queue, spaces requests by at least 1.1 seconds, and uses an 8-second provider timeout. Set `PHOTON_URL` in backend `.env` for a different Photon-compatible endpoint. The public demo allows reasonable usage and has no availability guarantee; use a dedicated instance for larger/multiple-backend deployments. If lookup fails, owners can still enter coordinates manually. Map/address screens show OpenStreetMap attribution.

Expo SDK 57 uses `expo-location` for foreground permission/current-position/watch APIs. After updating, restart Metro and the backend. Expo Go supports this package; an installed custom development/production client needs rebuilding to include the new native dependency/config plugin. Browser GPS requires a secure context (HTTPS or localhost) and browser permission. Denial, timeout, disabled GPS or an insecure browser context leaves the saved-account fallback usable.

Checks: `node --experimental-strip-types scripts/verify-distance.mjs`, customer TypeScript check, backend geocoder unit/integration tests, dashboard build and Expo web export. A real-device GPS fix remains device/permission dependent.
