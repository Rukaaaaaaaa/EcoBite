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
3. **Xếp hạng** (`feed-rules-0.4`): `score = 0.40·c·tasteFit + 0.10·c·quán hàng đầu của taste + 0.12·quán **đã lưu** + 0.20·túi **đã mua** (0,5 nếu 1 đơn, 1 nếu từ 2 đơn khác nhau) + w_khuvực·khu vực + w_giảmgiá·giảm giá + w_sắphết·sắp hết − phạt lặp` (tối đa 1). `c` = **độ tin cậy của taste**: 0 khi dưới 3 tín hiệu (một hay hai lượt xem không phải hồ sơ: taste bị bỏ qua hoàn toàn), tăng theo số tín hiệu và đầy đủ từ 8. Ba trọng số bối cảnh đi từ bộ cold start (0,5 / 0,4 / 0,1) tới bộ đã cá nhân hoá (0,1 / 0,1 / 0,05) theo `c`, và dùng bộ đã cá nhân hoá ngay khi có hành động tường minh (đơn đã trả tiền hoặc quán đã lưu). Dải giá chỉ dùng khi taste có hiệu lực. `mode` là `personalized` khi `c > 0` hoặc có đơn/quán đã lưu; còn lại là `cold_start` (và nói thẳng như vậy).
   **Cold start không để một quán chiếm cả danh sách:** mỗi quán tối đa 2 chỗ trong top (chọn xác định, không ngẫu nhiên; thiếu túi khác thì mới điền tiếp), và exploration không đưa lại quán đã đủ chỗ. Hai khách chưa có lịch sử cùng khu vực **sẽ thấy cùng một danh sách** (trừ ô khám phá): đó là cold start trung thực, không tạo khác biệt giả.
4. **Chống lặp:** túi đã **thật sự hiện** (có impression, xem mục 6) cho người này bị trừ 0.12 (trong 24 giờ) hoặc 0.06 (trong 72 giờ). Chỉ gọi feed không làm đổi điểm của bất kỳ túi nào.

**Taste và chế độ ăn.** `VEGETARIAN` là thuộc tính của **món** (chè, nước uống, salad đều mang thẻ này), không phải món khách đã chọn, nên không vào `categoryScores` trừ khi có bằng chứng: ít nhất 4 túi **bữa ăn khác nhau** (chè/nước uống không tính) đã xem/bỏ giỏ/đặt, và từ 75% trong số đó là món chay; kể cả khi đó vẫn chỉ cộng điểm mềm, không lọc. Yêu cầu bắt buộc (`avoid`, `maxPrice`) chỉ thuộc về yêu cầu đó: không bao giờ được lưu vào `user_preferences` hay thành sở thích. **Độ tươi:** taste lưu tối đa 6 giờ, nhưng được tính lại ngay khi có sự kiện xem/giỏ hoặc đơn đã trả tiền mới hơn lúc tính (đơn huỷ/hết hạn không tính).
5. **Khám phá có kiểm soát:** vị trí 4 và 8 (tối đa `floor(limit/4)`, không quá 2) dành cho túi **nằm ngoài top** và chưa hiện gần đây, chọn theo hash cố định theo (người dùng, ngày): ổn định trong ngày, đổi ngày hôm sau. Gắn mã `explore`.
6. **Ghi nhận tách khỏi việc lấy danh sách.** `GET` **không ghi gì**. Mỗi mục có `impressionId` và `impressionToken` (biên nhận ký HMAC-SHA256 bằng `JWT_SECRET`, chứa userId, requestId, bagId, vị trí, mã lý do, thời điểm; hết hạn sau 2 giờ). Khi một thẻ **thật sự nằm trên màn hình**, app gửi token đó tới `POST /api/ai-data/recommendations/impressions` (`{ tokens: [...] }`, tối đa 20); server chỉ ghi các token đúng chữ ký, chưa hết hạn và **do chính người này nhận** (token giả, của người khác hoặc lặp lại bị bỏ qua và đếm vào `rejected`). Không cần RAM hay collection mới: trạng thái nằm trong chữ ký nên sống qua restart và chạy nhiều instance. Cùng một túi không được ghi lại cho cùng người trong **30 phút** (render lại, mở chi tiết rồi quay về, "Xem tất cả"); phản hồi trả `impressionId` đã lưu để gắn vào sự kiện bấm. `ref.impressionId` của sự kiện chỉ hợp lệ khi impression đó đã được ghi. Lỗi ghi không làm hỏng lời gọi (`recorded: 0`, túi đó không nằm trong `items`).

Mã lý do (`reasons`, danh sách đóng; mỗi mã chỉ xuất hiện khi dữ liệu gốc chứng minh): `repeat_purchase` (**chính túi này** nằm trong từ 2 đơn đã trả tiền khác nhau), `ordered_bag` (trong đúng 1 đơn), `favorite_restaurant` (quán **có trong danh sách yêu thích** `accountstates.favorites`), `ordered_restaurant` (quán có đơn đã trả tiền), `taste_match` (hợp danh mục/dải giá của taste), `your_area`, `good_value`, `explore`, `cold_start`. Các mã mua/lưu đọc **lúc gọi** từ `orders` và `accountstates`, không từ danh sách "quán hàng đầu" của `taste` (gộp xem, giỏ, đặt, lưu) và không lưu thêm trường nào. Đơn **toàn thời gian** (200 đơn đã trả tiền mới nhất, một truy vấn theo index `{ userId, createdAt }`, không join; huỷ/hết hạn không tính); `taste` vẫn dùng cửa sổ 30 ngày có suy giảm. Yêu thích chỉ áp dụng cho **quán** (app không có tim cho túi); nó vừa cộng điểm trực tiếp vừa vào taste.

Ví dụ phản hồi (rút gọn):

```json
{
  "requestId": "rec_...", "generatedAt": "2026-10-16T11:00:00.000Z", "algoVersion": "feed-rules-0.3",
  "mode": "personalized", "taste": { "signalCount": 3, "computedAt": "..." },
  "safety": { "applied": true, "avoid": ["PEANUT"] }, "considered": 2,
  "items": [{ "rank": 1, "bagId": "bag_06", "restaurantId": "res_06", "restaurantName": "...", "name": "Túi tráng miệng",
    "price": 25000, "originalPrice": 50000, "discountPercent": 50, "left": 3, "pickupLabel": "...", "art": "dessert",
    "score": 0.78, "reasons": ["taste_match", "good_value"], "impressionId": "personalized_feed:rec_...:bag_06", "impressionToken": "<payload>.<signature>" }]
}
```

Home gọi feed này (`useForYou`) và **không còn thuật toán xếp hạng riêng ở app**: app chỉ ghép kết quả với catalog đang có (bỏ túi catalog không còn hoặc hết hàng), dịch mã lý do thành nhãn ("Bạn thường đặt" > "Bạn đã từng đặt" > "Quán bạn yêu thích" > "Từ quán bạn từng đặt" > "Hợp sở thích"; còn lại "Khám phá món mới") và báo thẻ nào thật sự hiện. Khi backend không trả lời (mock, offline, lỗi) Home hiện danh sách chung theo thứ tự catalog, ghi rõ là chưa cá nhân hoá và không bao giờ báo impression. Khác biệt có chủ đích so với logic cũ: "Hợp sở thích" nay dựa trên **thẻ danh mục của túi** (taste), không dựa trên danh mục của quán đã yêu thích.

## Việc cần quyết định (chưa tự suy diễn)

1. **Đồng ý (consent):** hiện `AI_EVENTS_REQUIRE_CONSENT` mặc định **tắt** (mọi người dùng đã đăng nhập đều được theo dõi). Bật `true` thì chỉ ghi khi `consent.personalization === true`. Chưa có nội dung đồng ý hay màn hình hỏi; `consent.version` đang là `unreviewed-0`. Cần xác nhận quy tắc và lời văn (kèm tư vấn pháp lý nếu cần).
2. **Quảng cáo thông báo mặc định tắt (opt-in)**, nhắc lấy hàng mặc định bật (D-N3 còn mở).
3. Ngưỡng của planner (`MIN_TASTE_FIT = 0.3`, trần thông báo, giờ yên lặng của engine luật) là tạm thời.
4. Lịch sử chat AI nằm trong `accountstates.extras` (D-37) trái với quy tắc "không lưu nội dung tin nhắn" của thiết kế sức khoẻ.

## Chưa làm / chưa chạy

- Không có `device_tokens`, không có gửi FCM: `notifications` chỉ có `planned` / `suppressed` và `tokenAssumed: true`. **Không có thông báo nào đã tới máy.**
- Chưa có màn hình trong app cho opt-in / đồng ý, app chưa dùng feed backend, chưa gọi `refresh` tự động.
- Chưa chạy với dịch vụ AI thật sau khi thêm ghi impression (có test với AI giả).
