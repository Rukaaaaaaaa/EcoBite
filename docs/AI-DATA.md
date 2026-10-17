# Dữ liệu dùng chung của 3 AI (Assistant, Personalization, Notification)

Một module backend (`backend/src/ai-data/`), **một kết nối MongoDB** (`MONGODB_URI`, database Atlas `user`), bốn collection mới. Đơn hàng, túi, quán, người dùng chỉ được **đọc**; không có gì về đơn hàng được sao chép (ngoài id đơn để liên kết).

## Collection

| Collection | `_id` | Ai ghi | Dùng để |
|---|---|---|---|
| `user_events` | `<userId>:<eventId>` | backend, từ app (`POST /api/ai-data/events`) | xem túi, thêm giỏ, xem quán, mở thông báo |
| `recommendation_impressions` | `<surface>:<requestId>:<bagId>` | backend (AI Assistant, sau này feed cá nhân hoá, thông báo) | túi **thực sự đã hiện** cho người dùng + kết quả (xem, giỏ, đặt) |
| `user_preferences` | `userId` | backend | opt-in thông báo, đồng ý, và `taste` suy ra bằng luật |
| `notifications` | `dedupeKey` | backend (planner) | quyết định "túi mới" (`planned` / `suppressed`); **chưa gửi gì** |

Sự kiện đơn hàng (đặt, trả tiền, huỷ, nhận) **không** lưu lại: đọc từ `orders.statusHistory`. `device_tokens` **chưa tạo** vì chưa có luồng push thật (xem "Chưa làm").

Index, TTL và validator mềm nằm ở một chỗ: `ai-data.collections.ts`. Schema Mongoose đọc từ đó và `scripts/ai-data-setup.mjs` áp dụng lên database (`npm run build` rồi `node scripts/ai-data-setup.mjs` = kế hoạch, `--apply` = tạo phần còn thiếu, `--verify` = đọc lại). Mongoose **không** tự tạo index hay collection (database dùng chung).

## Chống trùng

- Sự kiện: `_id = <userId>:<eventId>`, `eventId` do app sinh. Gửi lại cùng lô chỉ lưu một lần; cùng `eventId` của hai người dùng là hai dòng riêng.
- Impression: `_id` xác định theo (nơi hiện, lượt hỏi, túi).
- Thông báo: `_id = dedupeKey = bag_available:<bagId>:<userId>:<ngày>`.
- Liên kết đơn hàng: chỉ điền trường còn trống, chạy lại không đổi gì.

## Quyền riêng tư

- `userId` luôn lấy từ JWT. Body có `userId` bị từ chối.
- Chỉ nhận danh sách trường cho phép (id, loại sự kiện, màn hình, `quantity`). Mọi trường lạ (`query`, `message`, `text`, ...) bị từ chối, không lưu.
- Không lưu nội dung chat, câu tìm kiếm thô, dị ứng hay thông tin sức khoẻ trong `user_events`, `recommendation_impressions`, `user_preferences`, `notifications`. Impression của AI Assistant chỉ có mã lý do cố định (`ai_match`, `allergen_verified`, `allergen_unverified`).
- Đọc yêu thích từ `accountstates` chỉ lấy trường `favorites`; không đụng `extras` (nơi có lịch sử chat).
- Lưu trữ: `user_events`, `recommendation_impressions`, `notifications` tự xoá sau **180 ngày** (TTL `purgeAt`). `user_preferences` giữ tới khi xoá tài khoản (**chưa có luồng xoá tài khoản**).

## Cách ba AI dùng

- **AI Assistant** ghi impression cho những túi đã qua bộ lọc an toàn và được hiện (`surface: ai_assistant`). Lỗi ghi không làm hỏng câu trả lời.
- **AI Personalization**: `POST /api/ai-data/preferences/refresh` tính `taste` (điểm theo danh mục, dải giá, khu vực, quán hay xem) từ sự kiện 30 ngày, đơn đã trả tiền và yêu thích. Luật đơn giản, có `algoVersion`, `signalCount` để thấy hồ sơ mỏng.
- **AI Notification**: `NotificationPlannerService.planForBag` dùng lại engine luật `decideBagAvailable` (`backend/src/notifications/rules/`) cộng một luật "túi hợp sở thích". Chỉ xét người dùng đã bật `notif.bagAlerts`.
- **Phễu**: `GET /api/dev/ai-data/funnel` (chỉ ngoài production): hiện → xem → thêm giỏ → đặt, theo nơi hiện; chỉ số đếm, không lộ người dùng. Đơn được gán cho impression/thông báo **gần nhất của cùng túi trong 24 giờ trước khi trả tiền** (last touch); chạy sau mỗi lô sự kiện của người dùng đó và khi gọi funnel.

## Feed cá nhân hoá: `GET /api/ai-data/recommendations`

Cần JWT; người dùng luôn là chủ token (không có tham số user). Query: `limit` (1 đến 20, mặc định 10), `maxPrice` (VND), `avoid` (danh sách mục chuẩn, vd `PEANUT,SHRIMP`). Hai điều kiện của **chính yêu cầu này** là luật cứng, lịch sử không bao giờ ghi đè.

Thứ tự xử lý (`recommendations.service.ts`, chấm điểm thuần trong `ranking.ts`):
1. **Luật cứng** từ catalog thật: quán còn tồn tại, `left > 0`, chưa hết giờ nhận, giá không vượt `maxPrice`.
2. **An toàn:** nếu có `avoid`, gọi bộ lọc cuối của dịch vụ AI (`/filter`, loại dị ứng nghiêm ngặt: dữ liệu không xác minh được thì không hiện). Dịch vụ không trả lời thì **trả 502 và không hiện gì** (`recommendations_unavailable`). Mục lạ trong `avoid` bị từ chối 400 vì sẽ lọc nhầm thành "không có gì". Không có `avoid` thì không có tuyên bố an toàn nào (`safety.applied: false`). Chưa hỗ trợ tham số chế độ ăn (vegetarian/halal): bộ lọc cần danh sách mở rộng riêng.
3. **Xếp hạng:** `score = 0.55·tasteFit + 0.15·quán yêu thích + 0.10·khu vực + 0.10·giá trị (giảm giá) + 0.05·sắp hết − phạt lặp`. Dải giá chỉ dùng khi có từ 3 tín hiệu. Chưa có sở thích (hoặc 0 tín hiệu, hoặc cần consent mà chưa có): `mode: cold_start`, xếp theo khu vực 0.5, giảm giá 0.4, sắp hết 0.1.
4. **Chống lặp:** túi đã hiện trong feed cho người này bị trừ 0.12 (trong 24 giờ) hoặc 0.06 (trong 72 giờ).
5. **Khám phá có kiểm soát:** vị trí 4 và 8 (tối đa `floor(limit/4)`, không quá 2) dành cho túi **nằm ngoài top** và chưa hiện gần đây, chọn theo hash cố định theo (người dùng, ngày): ổn định trong ngày, đổi ngày hôm sau. Gắn mã `explore`.
6. **Ghi nhận:** đúng các túi được trả về ghi vào `recommendation_impressions` (`surface: personalized_feed`). Lỗi ghi không làm hỏng kết quả. Mỗi mục có `impressionId` để app gửi lại ở `ref.impressionId`.

Mã lý do (`reasons`, danh sách đóng): `taste_match`, `favorite_restaurant`, `your_area`, `good_value`, `explore`, `cold_start`.

Ví dụ phản hồi (rút gọn):

```json
{
  "requestId": "rec_...", "generatedAt": "2026-10-16T11:00:00.000Z", "algoVersion": "feed-rules-0.1",
  "mode": "personalized", "taste": { "signalCount": 3, "computedAt": "..." },
  "safety": { "applied": true, "avoid": ["PEANUT"] }, "considered": 2,
  "items": [{ "rank": 1, "bagId": "bag_06", "restaurantId": "res_06", "restaurantName": "...", "name": "Túi tráng miệng",
    "price": 25000, "originalPrice": 50000, "discountPercent": 50, "left": 3, "pickupLabel": "...", "art": "dessert",
    "score": 0.78, "reasons": ["taste_match", "good_value"], "impressionId": "personalized_feed:rec_...:bag_06" }]
}
```

Chưa có giao diện cho feed này.

## Khối "Dành cho bạn" trên Home (app)

- Vị trí: giữa hàng danh mục và "Nhà hàng gần bạn" (theo file thiết kế Home). `src/components/home/ForYouSection.tsx` chỉ hiển thị; thẻ túi là `PopularBagCard` có sẵn.
- Dữ liệu: `src/services/personalization` gọi `GET /api/ai-data/recommendations?limit=6` (không gửi user, dị ứng hay ngân sách), `src/features/personalization` ghép kết quả với catalog Home đã tải (đánh giá sao, mô tả, ảnh); túi catalog không còn hoặc đã hết thì bỏ.
- Chỉ hiện khi app nối backend. Chế độ mock: ẩn hẳn (không có feed giả). Lỗi tải: ẩn, không ảnh hưởng phần khác của Home.
- Lời văn trung thực: "AI CÁ NHÂN HÓA / Dành riêng cho bạn" chỉ khi `mode: personalized`; cold start ghi "Gợi ý hôm nay ... chưa đủ lịch sử để cá nhân hóa". Khối này không tuyên bố an toàn dị ứng.
- Bấm thẻ: mở `/food-bag/[id]?imp=<impressionId>`; màn chi tiết gửi `BAG_VIEWED` kèm `ref.impressionId` và `surface: home`. Thêm vào giỏ được backend nối ngầm với impression gần nhất của cùng túi trong 24 giờ.
- "Xem tất cả" đang mở Tìm kiếm (như các mục khác của Home) vì chưa có màn danh sách đầy đủ.

## Việc cần quyết định (chưa tự suy diễn)

1. **Đồng ý (consent):** hiện `AI_EVENTS_REQUIRE_CONSENT` mặc định **tắt** (mọi người dùng đã đăng nhập đều được theo dõi). Bật `true` thì chỉ ghi khi `consent.personalization === true`. Chưa có nội dung đồng ý hay màn hình hỏi; `consent.version` đang là `unreviewed-0`. Cần xác nhận quy tắc và lời văn (kèm tư vấn pháp lý nếu cần).
2. **Quảng cáo thông báo mặc định tắt (opt-in)**, nhắc lấy hàng mặc định bật (D-N3 còn mở).
3. Ngưỡng của planner (`MIN_TASTE_FIT = 0.3`, trần thông báo, giờ yên lặng của engine luật) là tạm thời.
4. Lịch sử chat AI nằm trong `accountstates.extras` (D-37) trái với quy tắc "không lưu nội dung tin nhắn" của thiết kế sức khoẻ.

## Chưa làm / chưa chạy

- Không có `device_tokens`, không có gửi FCM: `notifications` chỉ có `planned` / `suppressed` và `tokenAssumed: true`. **Không có thông báo nào đã tới máy.**
- Chưa có màn hình trong app cho opt-in / đồng ý, chưa có feed "Dành cho bạn", chưa gọi `refresh` tự động.
- Chưa chạy với dịch vụ AI thật sau khi thêm ghi impression (có test với AI giả).
