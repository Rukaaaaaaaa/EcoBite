# AI Notification — Dữ liệu cần có để chạy thử

Tài liệu cho nhóm EcoBite (người chạy thử, Hùng duyệt schema, Kiên duyệt backend).
Căn cứ: `backend/src/notifications/rules/` (engine `decideBagAvailable`), `docs/ai-notification/` (spec, data dictionary, test plan) và schema hiện có trong `backend/src/database/schemas.ts`.

Nhãn: `ĐÃ CÓ` (xác minh trong repo) · `ĐỀ XUẤT` (chưa tồn tại) · `CẦN XÁC NHẬN`.

> Mọi dữ liệu chạy thử phải là **dữ liệu giả (synthetic)**. Không sao chép từ database `user`, không dùng email/số điện thoại/token thật. Không ghi gì vào collection `users` dùng chung.

---

## 1. Ba mức chạy thử

| Mức | Mục đích | Cần database? | Trạng thái |
| --- | --- | --- | --- |
| **1. Mô phỏng (simulation)** | Xem engine quyết định thế nào trên dữ liệu giả cố định | Không | **Chạy được ngay**: `npx nest build && node dist/notifications/rules/simulation/run-simulation.js` |
| **2. Thử trên DB riêng, chưa gửi push** | Lưu token/preference/lịch sử vào `ecobite_notification_dev`, đọc lại, chạy engine trên dữ liệu đó | Có: `ecobite_notification_dev` | **Chưa chạy được**: thiếu database và user riêng (mục 6) |
| **3. Gửi push thật tới điện thoại** | Chứng minh thông báo thực sự tới thiết bị | Có + FCM + app | **Chưa làm được**: chưa có FCM, app chưa đăng ký token, app chưa có HTTP client dùng cho việc này (mục 7) |

Tài liệu này mô tả dữ liệu cho mức 2 và điều kiện cho mức 3.

---

## 2. Engine cần đầu vào gì (mỗi cặp người dùng × túi)

`decideBagAvailable(input, config?)` nhận (xem `bag-available.types.ts`):

| Trường | Kiểu | Lấy từ đâu | Nhãn |
| --- | --- | --- | --- |
| `now` | `Date` (tiêm vào, không đọc đồng hồ) | tham số của lần chạy thử | ĐÃ CÓ |
| `user.selectedAreaId` | `string \| null` | `users.selectedAreaId` (chỉ đọc) | ĐÃ CÓ |
| `bag.id`, `bag.restaurantId`, `bag.left`, `bag.pickupWindow.end` | string, string, int ≥ 0, `HH:mm` | collection `foodbags` | ĐÃ CÓ |
| `restaurant.id`, `restaurant.areaId` | string, `string \| null` | collection `restaurants` | ĐÃ CÓ |
| `preferences.bagAlerts` | boolean hoặc `null` (không có bản ghi) | `notification_preferences` | ĐỀ XUẤT |
| `tokens[]` (`status`, `lastSeenAt`) | `active/invalid/revoked`, `Date` | `device_tokens` | ĐỀ XUẤT |
| `history[]` (`kind`, `outcome`, `decidedAt`, `bagId?`, `restaurantId?`) | | `notifications` | ĐỀ XUẤT |

Cấu hình (mặc định tạm, chưa được duyệt): múi giờ `Asia/Ho_Chi_Minh`, trần 2 thông báo/ngày, cooldown 120 phút (cùng nhà hàng 360 phút), giờ yên lặng 21:00–07:00, token cũ sau 60 ngày, mặc định tắt thông báo túi mới khi chưa có preference.

---

## 3. Dữ liệu tối thiểu cho mức 2

### 3.1 Dữ liệu tham chiếu (chỉ đọc hoặc bản sao giả)

| Dữ liệu | Số lượng tối thiểu | Ghi chú |
| --- | --- | --- |
| Khu vực (areas) | 3 (A, B, C trống) | bản thật có 4: Cầu Giấy, Đống Đa, Ba Đình, Thanh Xuân |
| Nhà hàng | 4: 2 ở khu A, 1 ở khu B, 1 **không có `areaId`** | để thử `restaurant_no_area` |
| Túi (`foodbags`) | 6 | còn hàng khu A (×2), còn hàng khu B, **hết hàng (`left: 0`)**, **hết giờ nhận** (`pickupWindow.end` đã qua), túi của nhà hàng không có khu |
| Người dùng giả | 12 | xem 3.2 |

**Vấn đề cần quyết (D-T1):** engine cần `selectedAreaId` của người dùng, nhưng `users` là collection dùng chung, không được ghi. Phương án khuyến nghị: lấy người dùng giả từ **file fixture trong code** (như bộ mô phỏng hiện có), chỉ lưu `device_tokens`, `notification_preferences`, `notifications` vào DB riêng, với `userId` là chuỗi giả (`syn_user_01`…). Không tạo bản sao `users` trong DB riêng.

### 3.2 Bộ người dùng giả (mỗi dòng ứng với một tình huống)

| # | Tình huống | `selectedAreaId` | Preference | Token | Lịch sử | Kết quả mong đợi (túi khu A, 15:00) |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | Hợp lệ | A | bật | active, mới | trống | `SEND` / `eligible` |
| 2 | Tắt thông báo | A | tắt | active | trống | `opted_out` |
| 3 | Chưa có preference | A | không có bản ghi | active | trống | `opted_out` (mặc định tắt) |
| 4 | Chưa chọn khu | `null` | bật | active | trống | `user_no_area` |
| 5 | Khu khác | B | bật | active | trống | `area_mismatch` |
| 6 | Không có token | A | bật | (không có) | trống | `no_active_token` |
| 7 | Token vô hiệu | A | bật | `invalid` | trống | `no_active_token` |
| 8 | Token quá cũ (>60 ngày) | A | bật | `active`, `lastSeenAt` 90 ngày trước | trống | `no_active_token` |
| 9 | Đã báo cùng túi hôm nay | A | bật | active | 1 `sent` cùng `bagId`, hôm nay | `duplicate` |
| 10 | Chạm trần ngày | A | bật | active | 2 `sent` hôm nay (khác túi) | `daily_cap_reached` |
| 11 | Đang cooldown | A | bật | active | 1 `sent` cách 1 giờ | `cooldown_active` |
| 12 | Dữ liệu hỏng | A | bật | `lastSeenAt` không hợp lệ | trống | `INVALID_INPUT` / `invalid_input` |

Thêm một lần chạy lúc **22:00** để thấy `quiet_hours`, và một lần lúc **00:30** để kiểm tra "ngày" tính theo giờ Việt Nam.

### 3.3 Dữ liệu dạng collection (đề xuất, chưa được Hùng duyệt)

Tất cả là dữ liệu giả, khóa theo `userId` chuỗi giả.

**`device_tokens`**
```json
{ "_id": "dvt_syn_01", "userId": "syn_user_01", "tokenHash": "sha256-giả-0001",
  "token": "FAKE-TOKEN-0001", "platform": "android", "status": "active",
  "createdAt": "2026-10-09T09:00:00+07:00", "updatedAt": "2026-10-09T09:00:00+07:00",
  "lastSeenAt": "2026-10-09T09:00:00+07:00" }
```
**`notification_preferences`** (`_id` = userId)
```json
{ "_id": "syn_user_01", "bagAlerts": true, "pickupReminders": true, "updatedAt": "2026-10-09T09:00:00+07:00" }
```
**`notifications`** (lịch sử)
```json
{ "_id": "ntf_syn_01", "userId": "syn_user_09", "kind": "bag_available",
  "dedupeKey": "bag_available:syn_user_09:syn_bag_1:2026-10-10", "status": "provider_accepted",
  "ruleVersion": "bag-available-rules-0.1", "bagId": "syn_bag_1", "restaurantId": "syn_res_1",
  "decidedAt": "2026-10-10T09:00:00+07:00" }
```
Lưu ý: `device_tokens.token` thật là bí mật, **không bao giờ** đưa vào log hay báo cáo. Dữ liệu giả dùng chuỗi `FAKE-…`.

---

## 4. Dữ liệu cho các tình huống bổ sung

| Tình huống | Dữ liệu cần thêm |
| --- | --- |
| Nhiều lần chạy cùng một ngày | `notifications` có `decidedAt` ở nhiều thời điểm, gồm cả ngày hôm trước (không được tính vào trần/duplicate) |
| Hàng loạt (nhiều người cùng khu) | ≥ 50 người dùng giả, để thử giới hạn tốc độ và lỗi từng phần |
| Túi mở lại sau khi hết | túi `left: 0` rồi `left: >0`; chỉ tạo thông báo khi có **sự kiện "túi mới"**, không phải khi hủy/hết hạn đơn trả hàng về kho |
| Nhắc lấy hàng (UC-2, chưa làm) | đơn `paid/preparing/ready` có `pickupSlot.date` + `start`, `pickupLocation`; cần chốt D-N4 và thời gian nhắc trước giờ nhận |

---

## 5. Kịch bản kiểm chứng sau khi có dữ liệu

1. Với 12 người dùng × 6 túi × 2 mốc giờ (15:00 và 22:00): số lượng `SEND/SUPPRESS/INVALID_INPUT` khớp bảng 3.2 (giống bộ mô phỏng: 4 / 62 / 6 lúc 15:00, 0 / 66 / 6 lúc 22:00).
2. Chạy lại cùng đầu vào hai lần: kết quả y hệt (tính xác định).
3. Đọc lại từ DB riêng: không có bản ghi nào của `users`, `orders`, `foodbags` bị ghi hay sửa.
4. Kiểm tra log không có token, URI hay mật khẩu.

---

## 6. Điều kiện hạ tầng (đang thiếu)

| Cần | Trạng thái | Ai làm |
| --- | --- | --- |
| Database `ecobite_notification_dev` | chưa tồn tại | Hùng / bạn trên Atlas |
| Atlas user riêng chỉ `readWrite` trên DB đó | chưa có | cần Atlas API key hoặc làm trên giao diện Atlas |
| `NOTIFICATION_MONGODB_URI` | chưa đặt | bạn, đặt trong biến phiên shell (không ghi vào `backend/.env` vì file đó đang bị git theo dõi) |
| Collection `device_tokens`, `notification_preferences`, `notifications` | chưa tạo, schema **chờ Hùng duyệt** | Hùng |
| Cờ `ALLOW_NOTIFICATION_DB_WRITE_TEST=true` | tùy chọn, chỉ để thử quyền ghi | bạn |

## 7. Điều kiện thêm cho mức 3 (push thật)

- Dự án Firebase **dành cho dev** (khác production), file khóa service account lưu như secret.
- Backend: lớp gọi FCM (chưa viết), endpoint đăng ký token (chưa có).
- App: `expo-notifications` (chưa cài, cần duyệt dependency), quyền thông báo, đăng ký token, xử lý deep link `ecobite://food-bag/{id}`, và HTTP client (app hiện dùng adapter `http-*` khi có `EXPO_PUBLIC_API_URL`, **CẦN XÁC NHẬN** đã đủ cho các endpoint mới).
- Thiết bị Android thật với bản dev-client build (Expo Go không đủ).
- Phải quan sát thông báo **thực sự hiện trên máy**; "FCM nhận yêu cầu" không phải bằng chứng đã giao.

## 8. Quyết định cần chốt trước khi chạy mức 2

| ID | Câu hỏi | Mặc định đề xuất |
| --- | --- | --- |
| D-T1 | Người dùng giả lấy ở đâu (fixture trong code hay bản sao trong DB riêng)? | fixture trong code |
| D-N3 | Chưa có preference thì bật hay tắt? | tắt (opt-in) |
| D-N1 | Chấp nhận 4 collection `device_tokens`, `notification_preferences`, `notifications`, `behavior_events`? | Hùng quyết |
| D-T2 | Có thêm `behavior_events` vào mức 2 không? | chưa, để sau |
| D-T3 | Giá trị mặc định (trần, cooldown, giờ yên lặng) có được duyệt không? | giữ làm đề xuất cho tới khi nhóm duyệt |
