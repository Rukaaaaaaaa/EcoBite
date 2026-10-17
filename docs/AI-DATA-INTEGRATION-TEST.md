# Kiểm thử tích hợp thật: app → backend → Atlas (`user`) → dịch vụ AI

Mục tiêu: chứng minh bằng dữ liệu thật rằng 5 điều sau đúng. **Chưa có bước nào dưới đây đã được chạy**; các test tự động (không chạm Atlas) đã chạy riêng, xem báo cáo.

| # | Cần xác nhận | Cách xác nhận |
|---|---|---|
| 1 | App gửi một sự kiện test và backend nhận | `accepted: 1` ở bước 3 và 4 |
| 2 | Sự kiện nằm trong `user_events` **đúng một lần** | `ai-data-check.mjs --event` báo PASS "exactly ONE row" |
| 3 | Một yêu cầu AI Assistant tạo impression hợp lệ | `ai-data-check.mjs --conversation` |
| 4 | Một đơn **test** đã thanh toán được gán đúng | `ai-data-check.mjs --order` |
| 5 | Phễu khớp dữ liệu | `ai-data-check.mjs --funnel` |

## An toàn (đọc trước)

- Chỉ dùng **tài khoản test của team** và các túi `bag_test_ai_01…30` (nhận diện bằng `[TEST]` và `testData: true`). Không dùng tài khoản hay đơn của người khác.
- Đơn test là **mô phỏng thanh toán**: không quét QR ngân hàng, không chuyển tiền. Chỉ dùng `POST /api/dev/orders/:id/mark-paid` (route dev, tự tắt khi `NODE_ENV=production`). Đơn test làm giảm `left` của túi test và thêm **một đơn thật vào `orders`**: sau khi kiểm tra, huỷ nó (bước 6) để trả tồn.
- Không đọc `users`, `health_profiles`, `accountstates`. `ai-data-check.mjs` chỉ đọc 4 collection AI, `foodbags` và một đơn test, in ra id, số đếm và cờ (không có id người dùng, không có văn bản).
- Không đổi consent: `AI_EVENTS_REQUIRE_CONSENT` để mặc định (tắt). Không `--apply`/xoá gì trên Atlas ngoài các bước dưới.
- Không đặt token, mật khẩu, `MONGODB_URI` vào lệnh dán lên chat hay commit.

## Chuẩn bị

1. Đã merge `origin/main` vào nhánh làm việc (xem báo cáo) và `npm install` ở gốc + `backend/`.
2. `backend/.env` có `MONGODB_URI` (Atlas, database `user`), `JWT_SECRET`, `AI_SERVICE_URL=http://127.0.0.1:8770`, `AI_SERVICE_KEY` (cùng giá trị với dịch vụ AI), `DEV_ROUTES=true`, **không** đặt `NODE_ENV=production`. SMTP chỉ cần nếu đăng ký tài khoản mới.
3. 30 túi test đã có trong Atlas: `node scripts/ai-test-bags.mjs --list` (30 dòng).
4. Dịch vụ AI thật (PhoBERT v0.4), cửa sổ riêng:
   ```
   cd ai-assistant
   set AI_SERVICE_KEY=<cùng giá trị>
   run_service.bat --check      # phải in "Configuration OK: model ecobite-intent-v0.4"
   run_service.bat
   ```
   `curl http://127.0.0.1:8770/health` phải có `"understander":"phobert"` và `"model_version":"v0.4"`. Nếu là `keyword-baseline` thì **không phải** model thật.
5. Backend, cửa sổ riêng: `cd backend && npm run start:dev`. Trong log phải có dòng `AI service reachable … understander=phobert … version=v0.4 auth=on` và **không** có dòng "in-memory MongoDB" (nếu có nghĩa là `MONGODB_URI` không được đọc).
6. Đặt biến trong PowerShell (giá trị của riêng bạn, không dán lại ở đâu):
   ```
   $API = "http://localhost:3000/api"
   $login = Invoke-RestMethod "$API/auth/login" -Method Post -ContentType application/json -Body (@{ identifier = "<email test>"; password = "<mật khẩu test>" } | ConvertTo-Json)
   $H = @{ Authorization = "Bearer $($login.accessToken)" }
   $stamp = Get-Date -Format "yyyyMMddHHmmss"
   ```

## 1–2. Một sự kiện test, đúng một lần

```
$id = "evt_itest_$stamp"
$body = @{ events = @(@{ eventId = $id; type = "BAG_VIEWED"; occurredAt = (Get-Date).ToUniversalTime().ToString("o"); bagId = "bag_test_ai_07"; surface = "search" }) } | ConvertTo-Json -Depth 5
Invoke-RestMethod "$API/ai-data/events" -Method Post -Headers $H -ContentType application/json -Body $body    # accepted=1
Invoke-RestMethod "$API/ai-data/events" -Method Post -Headers $H -ContentType application/json -Body $body    # accepted=0, duplicates=1
cd backend; node scripts/ai-data-check.mjs --event $id                                                         # PASS ... exactly ONE row
```

Mong đợi: lần 1 `accepted 1`, lần 2 `duplicates 1`, script `PASS` với đúng 1 dòng. Thêm hai phép thử âm (phải `rejected`, không lưu): một sự kiện có trường `query` (lý do `unexpected_field`) và một sự kiện với `bagId = "bag_khong_co"` (`unknown_bag`). Không có `Authorization` thì `401`.

## 1b. Từ app thật

1. Chạy app với `EXPO_PUBLIC_API_URL=http://<IP máy>:3000/api` (file `.env` gốc đã commit có thể đặt sẵn giá trị này; mở lại hoàn toàn app sau khi đổi).
2. Đăng nhập bằng tài khoản test, mở chi tiết túi `[TEST] Bún bò Huế cay`, chờ ~3 giây (bộ gửi gom lô 1,5 giây).
3. `node scripts/ai-data-check.mjs --since <giờ UTC trước bước 2>` phải thấy thêm đúng 1 sự kiện. Bấm "Thêm vào giỏ" ở túi đó: thêm 1 sự kiện `ADDED_TO_CART`. Mở lại cùng màn trong 10 giây không tạo sự kiện thứ hai.
4. Nếu app chạy mock (không có `EXPO_PUBLIC_API_URL`) thì **không có gì được gửi**: đó là hành vi đúng.

## 3. AI Assistant tạo impression hợp lệ

```
$r = Invoke-RestMethod "$API/assistant/message" -Method Post -Headers $H -ContentType application/json -Body (@{ message = "tìm bún" } | ConvertTo-Json)
$r.conversationId; $r.recommendations | Select-Object bagId, name
node scripts/ai-data-check.mjs --conversation $r.conversationId
```

Mong đợi: mỗi túi trong `recommendations` có đúng một dòng impression, `PASS` cho "real foodbag", "restaurantId matches", `surface ai_assistant`, cột `test: true`. Phép thử an toàn: `"Mình dị ứng đậu phộng, tìm salad"` rồi kiểm tra `--conversation`: không có `bag_test_ai_21` (salad hạt, có đậu phộng) trong impression, và nếu không còn túi nào thì **không có dòng impression** (script báo FAIL "has 0 impression row(s)": đó là kết quả đúng).

## 4. Đơn test đã thanh toán được gán đúng

1. Với `$r` ở trên, chọn một túi còn hàng của danh sách (vd. `bag_test_ai_07`). Trong app đăng nhập cùng tài khoản test: thêm **đúng 1 túi đó** vào giỏ, đặt hàng, chọn "Chuyển khoản QR", **dừng ở màn thanh toán** (không chuyển tiền). Ghi lại id đơn (`GET $API/orders` với `$H`).
2. **Chưa trả tiền**: gửi một sự kiện bất kỳ (bước 1), rồi `node scripts/ai-data-check.mjs --order <id đơn>` phải `PASS` "an UNPAID order is not credited".
3. Mô phỏng ngân hàng xác nhận: `Invoke-RestMethod "$API/dev/orders/<id đơn>/mark-paid" -Method Post`.
4. Gửi lại một sự kiện (bước 1 với `eventId` mới) hoặc gọi funnel (bước 5): hệ thống liên kết đơn. `node scripts/ai-data-check.mjs --order <id đơn>` phải `PASS` hai dòng: impression được gán nằm trong 24 giờ **trước** lúc trả tiền và là túi có trong đơn.
5. **Dọn**: huỷ đơn test trong app (hoặc `POST $API/orders/<id>/cancel`) để trả lại tồn. Muốn đặt lại `left` của 30 túi về ban đầu: `node scripts/ai-test-bags.mjs --apply`.
6. Nếu chưa thể tạo đơn an toàn: phần này đã được kiểm bằng test tự động (`test/ai-data.e2e-spec.ts`: đơn đã trả được gán, đơn chưa trả và impression cũ hơn 24 giờ thì không), nhưng **chưa có bằng chứng trên Atlas**.

## 5. Phễu khớp dữ liệu

```
Invoke-RestMethod "$API/dev/ai-data/funnel?days=1"
node scripts/ai-data-check.mjs --funnel http://localhost:3000 --since <giờ UTC bắt đầu thử>
```

Mong đợi: `PASS funnel ai_assistant: endpoint {...} vs database {...}` cho 3 nơi hiện. Với một lượt thử sạch: `shown` = số túi AI đề xuất, `viewed`/`addedToCart` = số sự kiện bước 1b khớp túi đó, `ordered` = 1 sau bước 4.

## Dọn dữ liệu test

Các dòng tự hết hạn sau 180 ngày (TTL). Không có script xoá: xoá khỏi database dùng chung cần bạn duyệt. Sự kiện gửi tay có tiền tố `eventId = evt_itest_…`; impression của chat test có `requestId` bắt đầu bằng `conversationId` của bạn. Cần xoá sớm thì nhờ tôi viết script có lọc đúng các id đó, chạy thử không ghi (`--plan`) trước.

## Kết quả cần báo lại

Lệnh đã chạy, `accepted/duplicates` của từng lần gửi, các dòng `PASS/FAIL` của `ai-data-check.mjs`, dòng log khởi động của dịch vụ AI và backend (model, version), và id đơn test đã huỷ.
