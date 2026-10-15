# EcoBite — Báo cáo tiến độ triển khai AI

| | |
|---|---|
| Ngày kiểm tra | 2026-10-13 |
| Repository / nhánh | `C:\EcoBite`, nhánh `duong` (HEAD `8fb00f9`) |
| Phương pháp | Đọc code, schema, test và báo cáo thực tế; chạy lại các test hiện có. Không đọc `.env`, `env`, `env.download`; không truy cập database thật; không dùng `/api/dev/*`. |
| Phạm vi thay đổi của đợt này | Chỉ tạo file này. **Không di chuyển, xóa, sửa file nào khác** (xem mục D). |
| Quy ước | Số liệu ghi "(báo cáo)" lấy từ báo cáo có sẵn trong repo, **tôi không chạy lại**. Số liệu ghi "(đã chạy)" là kết quả chạy thật ngày 2026-10-13. |

---

## Cập nhật sau tích hợp AI Assistant (2026-10-13)

Phần B.1, C và A bên dưới là **ảnh chụp trước tích hợp**. Sau khi nối AI Assistant vào app, các dòng sau thay đổi (chi tiết, cách chạy và giới hạn: `docs/AI-FLOW.md`):

| Thành phần | Trước | Bây giờ |
|---|---|---|
| Dịch vụ suy luận HTTP | Chưa bắt đầu | `ai-assistant/service/server.py` (`/health`, `/ai/message`, `/filter`, khóa `X-AI-Key`); chạy thật với PhoBERT v0.4; 13 test hợp đồng pass |
| API backend gọi AI | Mới có tài liệu | `backend/src/assistant/` (`POST /api/assistant/message`, `DELETE /api/assistant/conversations/:id`); 40 unit + 10 e2e pass |
| Chat trong app | Mock từ khóa | Thật khi có backend (`aiService.kind = 'backend'`), mock có nhãn khi không có; thẻ gợi ý từ dữ liệu catalog thật |
| Lưu hội thoại | Chỉ thiết kế | **Trong bộ nhớ backend** (TTL 6 giờ); không tạo collection nào |
| Ghi nhớ dị ứng | Chỉ trong pipeline | Trong một hội thoại; chưa có `health_profiles` |
| Test đầu-cuối | Chưa có | Có: trình duyệt thật → backend thật → AI thật (xem báo cáo bàn giao) |

Chưa đổi: AI Personalization (chưa bắt đầu), AI Notification (tạm dừng), 3 collection trợ lý (chờ Hùng duyệt), dữ liệu dị ứng/thành phần của quán (chỉ là demo), màn lịch sử hội thoại (11.5).

---

## A. Tóm tắt điều hành

**EcoBite hiện có ba "AI" với ba mức trưởng thành rất khác nhau, và không cái nào đang chạy trong ứng dụng thật.**

| AI | Thực trạng một câu |
|---|---|
| **AI Assistant** | Có một **AI Lab độc lập** rất đầy đủ (PhoBERT đã fine-tune, luật hội thoại, bộ lọc an toàn dị ứng, 335 test). **Chưa nối** vào backend hay app: app đang dùng bản mock bằng từ khóa viết bằng TypeScript. |
| **AI Personalization** | **Chưa bắt đầu.** Không có code, schema, tài liệu thiết kế, test hay màn hình "Dành riêng cho bạn" nào, ở bất kỳ nhánh nào. |
| **AI Notification** | **Tạm dừng** đúng quyết định. Có tài liệu thiết kế, một **rule engine thuần** (chỉ cho "có túi mới") kèm mô phỏng và lớp kiểm soát kết nối database, tất cả chỉ chạy bằng test với dữ liệu giả. Không có service, API, scheduler hay FCM. |

**Những gì thực sự hoạt động (đã xác minh bằng cách chạy):**
- AI Lab: 335 test unit, trong đó có test chạy PhoBERT v0.4 thật. Lần chạy đầy đủ cho 334 pass; 1 fail do cách tôi đặt biến môi trường (không phải lỗi code), và test đó pass khi chạy đúng cách (xem mục G).
- Backend: 91 test unit và 23 test e2e (MongoDB trong bộ nhớ) pass; `tsc` và `oxlint` sạch.
- App: `tsc` sạch. `npm run verify` 252 pass, 1 fail (kiểm tra kích thước splash, không liên quan AI, có từ trước).

**Những gì mới là thiết kế, demo hoặc mock:**
- Chat AI trong app (`/ai`, `/ai/history`): **mock theo từ khóa**, trễ giả 600 ms. Không gọi model, không gọi mạng.
- 3 collection của trợ lý (`assistant_conversations`, `health_profiles`, `health_profile_audit`) và 5 trường mới của `foodbags`: **chỉ có trong script mongosh ở tài liệu**, không có schema Mongoose, không có code đọc/ghi.
- Cá nhân hóa: không có gì.
- Thông báo: mọi collection (`device_tokens`, `notification_preferences`, `notifications`, `behavior_events`) mới là đề xuất; script seed dữ liệu giả có viết nhưng **chưa xác minh đã chạy**.

**Blocker lớn nhất:**
1. **Chưa có dịch vụ HTTP cho AI.** Lab server là công cụ thử nội bộ (không xác thực, chỉ 127.0.0.1). Backend không thể gọi AI cho tới khi viết wrapper.
2. **Trọng số model chỉ nằm trên máy này.** `ai-assistant/models/` (2 × 518 MB) bị git-ignore; `models/README.md` dặn ghi link chia sẻ nhưng **chưa có link nào**. Mất máy là mất model (huấn luyện v0.4 mất 7.092 giây trên CPU).
3. **Dữ liệu dị ứng/thành phần của Mystery Bag chưa đáng tin.** Seed là giá trị demo; thiếu `ingredients`/`dietTags` thì người ăn chay/halal sẽ không nhận được túi nào.
4. **Một loạt quyết định nghiệp vụ chưa chốt** (mục F), đặc biệt: định nghĩa "một lần mua" và thuật toán cho Personalization; lưu hồ sơ sức khỏe xuyên hội thoại hay không.
5. **Bộ blind test v1 đã bị "lộ"** (đã chạy một lần, rồi sửa luật theo lỗi tìm thấy). Con số 81,9% là lần đo đầu và duy nhất có giá trị; muốn đo tiếp cần bộ mới do người thứ hai viết.

---

## B. Bảng tiến độ

Trạng thái dùng đúng 6 nhãn: **HT** = Hoàn thành và đã xác minh · **ĐTK** = Đang triển khai · **PROTO** = Mới có prototype/demo · **TL** = Mới có tài liệu/thiết kế · **CBĐ** = Chưa bắt đầu · **CĐB** = Chưa đủ bằng chứng để kết luận.

### B.1 AI Assistant

| Thành phần | Code/model/schema hiện có | Tích hợp app/backend/DB | Kiểm thử đã xác minh | Trạng thái | Còn thiếu |
|---|---|---|---|---|---|
| Model NLU (PhoBERT) | `vinai/phobert-base-v2` fine-tune, 7 đầu phân loại. `models/ecobite-intent-v0` (dữ liệu v0.1, 587 mẫu) và `ecobite-intent-v0.4` (2.341 train / 512 val, best epoch 9, val score 0,8708). Git-ignore. | Không. Chỉ Lab và test dùng. Mặc định của Lab vẫn là v0, chọn v0.4 bằng `ECOBITE_MODEL_DIR`. | 335 test (đã chạy), gồm test nạp PhoBERT v0.4 thật. Blind v1: 158/193 = 81,9% (báo cáo, chỉ một lần). Lab 513 ca: 500/513 với PhoBERT, 505/513 chỉ keyword+luật (báo cáo). | **HT ở phạm vi Lab** | Chưa có nơi lưu/chia sẻ trọng số; chưa có blind set mới độc lập. Lưu ý: trên 513 ca của Lab, PhoBERT **không** tốt hơn keyword+luật (500 so với 505). |
| Tiền xử lý / dữ liệu | `dataset/` (raw → processed v0.1…v0.4, boundary, health, blind v1), `build_*.py`, schema JSON, validator | Không | Test dataset, checksum đóng băng, test chống rò rỉ blind (đã chạy, trong 335) | **HT ở phạm vi Lab** | Toàn bộ dữ liệu là tổng hợp, do một tác giả viết (báo cáo tự nêu). |
| Luật hội thoại & chính sách | `inference/` (`pipeline`, `context_manager`, `scope_rules`, `health_policy`, `response_policy`, `food_lexicon`), `common/` | Không | `test_pipeline`, `test_health`, `test_policy_lock`, `test_finalization`, `test_v1_integration`… (đã chạy) | **HT ở phạm vi Lab** (quyết định phát hành của báo cáo: `READY_WITH_DOCUMENTED_LIMITATIONS`) | Có danh sách giới hạn trong `reports/v1.0-finalization.md` mục 8; quyết định mở số 28 (xóa hạn chế y tế). |
| Bộ lọc an toàn cuối | `common/safety_filter.py` (đọc đúng dạng `FoodBag` của backend) | **Chưa**: backend phải tự gọi (kế hoạch: endpoint `/filter` hoặc port TS) | `allergy_filter_check.py`: 156×3 hội thoại, 0 túi vi phạm (báo cáo) | **PROTO** | Chưa có đường gọi từ backend; chưa export golden vector cho bản port TS. |
| Dịch vụ suy luận (HTTP) | `lab/backend/server.py` (stdlib, không xác thực, chỉ 127.0.0.1, phiên trong RAM) | Không | `test_pipeline` có test helper của Lab server | **CBĐ** (cho bản production) | Wrapper production (`POST /ai/message`, `/filter`, `/health`), tải model một lần, hạ tầng chạy Python + torch (CPU, khoảng 0,5 GB model). |
| API backend gọi AI | Không có (`grep` backend không có module `assistant`). Chỉ có kế hoạch `ai-assistant/docs/backend-integration-plan.md`, hợp đồng `model-contract.md` (v1.0) | Không | Không | **TL** | `backend/src/assistant/` (module, controller, DTO), timeout 3 s, fail-closed, rate limit, nhật ký không chứa nội dung. |
| Chat trong Customer App | `src/app/ai/*`, `src/components/ai/*`, `src/features/ai/*`, `src/services/ai/*` (mock) | App có `aiService = mockAiService` (một dòng binding). **Không** có client HTTP tới AI. | `npm run verify` có kiểm tra phần AI mock (đã chạy; phần AI pass) | **PROTO** | Client thật, màn "Hồ sơ sức khỏe", xử lý lỗi/timeout trên UI. |
| Lưu hội thoại & ngữ cảnh | Lab: phiên trong RAM. App: `chat-store` (module singleton, mất khi reload) + lịch sử mock. DB: thiết kế `assistant_conversations` | Không | Test round-trip context không trạng thái trong Lab (đã chạy) | **TL** | Schema Mongoose + ghi/đọc; TTL 30 ngày; quyền sở hữu theo JWT. |
| Ghi nhớ người dùng (dị ứng, ăn chay) | Có trong pipeline: `persistent_avoid`, `persistent_kinds`, `persistent_diets`, `audit_events`, xóa dị ứng cần xác nhận "đúng" | Không lưu ở đâu: chưa có `health_profiles` trong code | Test pipeline (đã chạy) | **PROTO** | Quyết định 1 (lưu xuyên hội thoại?), schema, UI xem/xóa hồ sơ. MVP **không** có ghi nhớ sở thích giữa các phiên (báo cáo nêu rõ). |
| Lỗi / timeout / fallback / bảo mật | `run_stateless_safe` (lỗi → phản hồi `ERROR`, không tìm kiếm, giữ nguyên context); bộ lọc fail-closed | Chưa có tầng mạng nên chưa có timeout thật; Lab server không xác thực | Test fail-closed trong Lab (đã chạy) | **TL** cho phần backend | Timeout 3 s, xác thực JWT, không log nội dung tin nhắn/dị ứng: mới là yêu cầu trong kế hoạch. |
| Test tích hợp đầu cuối | Chưa có (không có thành phần nào để nối) | – | – | **CBĐ** | e2e app → backend → AI service → DB. |

### B.2 AI Personalization

| Thành phần | Code/model/schema hiện có | Tích hợp | Kiểm thử | Trạng thái | Còn thiếu |
|---|---|---|---|---|---|
| Khung "Dành riêng cho bạn" | **Không có.** Home chỉ có "Phổ biến hôm nay" (`getPopularBags`: xếp theo đánh giá nhà hàng rồi mức giảm giá; giống nhau cho mọi khách) | – | `verify` kiểm tra Home hiện tại | **CBĐ** | Toàn bộ. |
| Đếm lần mua + điều kiện ≥ 3 | Không có | – | – | **CBĐ** | Định nghĩa "một lần mua" (đơn `picked_up`? `paid`?), nguồn đếm. |
| Hồ sơ sở thích / đặc trưng | Không có (không có collection, không có hàm) | – | – | **CBĐ** | Thiết kế đặc trưng. |
| Thuật toán gợi ý | Không có. `ai-assistant/README.md` ghi rõ Personalization là thứ trợ lý **không** làm. Spec Notification chỉ nhắc UC-3 "Personalised recommendation (FUTURE)". | – | – | **CBĐ** | Chọn phương pháp (xem mục E). |
| Dữ liệu đầu vào có sẵn | `orders` có `userId`, `items[].foodBagId`, `status`, `createdAt`, `restaurantId`; index `{userId, createdAt}`; `Restaurant.categoryId`, `FoodBag.name/contents`. | Backend + app (API `listOrders`) đã có cho đơn thật | e2e backend kiểm tra đơn (đã chạy) | Nguyên liệu **sẵn sàng một phần** | `categoryTags` của bag chỉ có nếu đã được thêm vào dữ liệu thật (CĐB, xem B.4). |

Kết luận: **không** có gì để kết luận "đã hoạt động". Màn gợi ý của chat mock (`AiRecommendationCard`) và "Phổ biến hôm nay" **không phải** cá nhân hóa.

### B.3 AI Notification (tạm dừng, không triển khai thêm trong đợt này)

| Thành phần | Code/model/schema hiện có | Tích hợp | Kiểm thử | Trạng thái | Còn thiếu |
|---|---|---|---|---|---|
| Tài liệu | `docs/ai-notification/` (SPEC, DATA_DICTIONARY, TEST_PLAN, TEST_DATA_REQUIREMENTS) | – | – | **TL** | Một số câu trong SPEC đã cũ (mục D.4). |
| Rule engine "có túi mới" (UC-1) | `backend/src/notifications/rules/` (`decideBagAvailable`, 12 luật, cấu hình **tạm**, chưa duyệt) | Không import ở đâu; không có module Nest | `bag-available.spec.ts` (đã chạy, nằm trong 91 test) | **HT ở mức unit, dữ liệu giả** | Chưa duyệt giá trị cấu hình; chưa có UC-2 (nhắc lấy hàng). |
| Mô phỏng | `rules/simulation/*` | Không | `simulation.spec.ts` (đã chạy) | **HT ở mức unit** | Kết quả mô phỏng không nói gì về hành vi người dùng thật. |
| Kết nối DB riêng | `notifications/database/*`: chỉ cho phép đúng database `ecobite_notification_dev`, fail-closed | Không chạy khi khởi động backend | `notification-db.spec.ts` bằng kết nối giả (đã chạy) | **PROTO** | Database `ecobite_notification_dev` có thật hay không: **CĐB** (cần admin Atlas, chưa kiểm tra). |
| Seed dữ liệu giả | `notifications/database/seed-notification-dev.ts` (chưa commit) | Ghi 3 collection vào DB riêng khi chạy tay | Không có spec | **CĐB** (chưa thấy bằng chứng đã chạy) | – |
| Service gửi / API / scheduler / trigger sự kiện | Không có | – | – | **CBĐ** | `@nestjs/schedule` đã cài nhưng chỉ dùng cho quét hết hạn đơn/thanh toán. Backend chưa có cơ chế event. |
| Tích hợp FCM, `expo-notifications`, lưu token | Không có (không có dependency nào) | – | – | **CBĐ** | – |
| Xác định thời điểm & nội dung | Thời điểm: có (luật khung giờ yên tĩnh, trần theo ngày, cooldown, trùng lặp, trong rule engine). Nội dung: chỉ mới ở dạng spec | – | Unit | **PROTO** | Mẫu nội dung, deep link. |

Phù hợp với quyết định tạm dừng? **Có.** Không có gì chạy ở runtime; phần đã làm đều là code thuần hoặc tài liệu và không ảnh hưởng luồng chính. Hai lưu ý: (1) file seed chưa commit nằm cạnh code đã stage; (2) thiết kế dùng **database riêng** `ecobite_notification_dev`, đi ngược tinh thần "không tạo DB độc lập cho mỗi AI", cần team (Hùng) xác nhận lại trước khi tiếp tục.

### B.4 Cơ sở dữ liệu (kiểm kê Phase 6)

"Định nghĩa" = có trong code/tài liệu · "Nối code" = có schema/service dùng · "Có dữ liệu thật đã ghi/đọc" = **tôi không truy cập database thật nên không xác nhận được cho Atlas**; cột này chỉ phản ánh test trên MongoDB trong bộ nhớ.

| Collection / model | Nơi định nghĩa | Service sở hữu | Mục đích & field chính | Định nghĩa | Nối code | Đã ghi/đọc (test bộ nhớ) | Test |
|---|---|---|---|---|---|---|---|
| `users` (Model `User`) | `backend/src/database/schemas.ts` | `AuthService` | Hồ sơ người dùng dùng chung với backend khác: `fullName`, `email`, `phone`, `selectedAreaId`, `emailVerified`, `role`. **Không có** trường sức khỏe/token/preference. | ✔ | ✔ | ✔ | e2e auth |
| `orders` | `schemas.ts` | `OrdersService` | Lịch sử mua hàng: `userId`, `restaurantId`, `items[]`, `status`, `statusHistory`, `createdAt`; index `{userId, createdAt}` | ✔ | ✔ | ✔ | e2e đơn hàng (23 test) |
| `foodbags`, `restaurants`, `areas`, `categories`, `pickuplocations`, `promos` | `schemas.ts` | `CatalogService` | Danh mục. `FoodBag.allergens` 6 cờ `true/false/"maybe"`, `contents[]`. Schema **không có** `ingredients`/`dietTags`/`categoryTags`, nhưng `catalog/food-bag-format.ts` **đọc** `categoryTags` nếu tài liệu lưu có | ✔ | ✔ | ✔ | e2e |
| `payments`, `counters`, `emailverifications` | `schemas.ts` | `PaymentsService`, `OrdersService`, `EmailVerificationService` | Ngoài phạm vi AI | ✔ | ✔ | ✔ | e2e |
| `assistant_conversations` | Chỉ `docs/ai-assistant-database.txt` (script mongosh) | **Chưa có** (dự kiến `backend/src/assistant/`) | `userId`, `context`, `lastShownBagIds`, `expiresAt` (TTL) | Tài liệu | ✘ | ✘ | Không |
| `health_profiles` | như trên | Chưa có | `allergies[]`, `medical[]`, `diets[]` (user_reported) | Tài liệu | ✘ | ✘ | Không |
| `health_profile_audit` | như trên | Chưa có | `userId`, `type`, `item` (mã chuẩn, không lưu câu chữ), `at` | Tài liệu | ✘ | ✘ | Không |
| Trường mới `foodbags`: `ingredients`, `dietTags`, `categoryTags`, `allergensVerifiedAt/By` | như trên | Quán/đội dữ liệu (chưa có quy trình) | Thành phần đã xác minh, nhãn ý định cho AI | Tài liệu | Chỉ đọc `categoryTags` (hiển thị ảnh) | **CĐB** | Không |
| `device_tokens`, `notification_preferences`, `notifications` | Script/seed + `AI_NOTIFICATION_DATA_DICTIONARY.md` | Chưa có module | Token, tùy chọn, lịch sử thông báo (DB riêng `ecobite_notification_dev`) | Tài liệu + seed giả | ✘ | **CĐB** | Chỉ rule engine bằng dữ liệu giả |
| `behavior_events` | Chỉ tài liệu | – | Sự kiện hành vi (xem túi, thêm giỏ) | Tài liệu | ✘ | ✘ | Không |
| Dữ liệu cá nhân hóa | **Không tồn tại** | – | – | ✘ | ✘ | ✘ | – |

Ghi chú mâu thuẫn cần làm rõ: `backend/README.md` nói `health_profiles` và `assistant_conversations` "là của team" (ngụ ý đã có trên Atlas), trong khi code backend không có và tài liệu nói "chưa tạo". Tôi **không thể** xác nhận phía Atlas.

---

## C. Sơ đồ kiến trúc

Chỉ vẽ kết nối **có bằng chứng**. Nét đứt = chưa triển khai.

```
                 ĐANG CHẠY (có bằng chứng)

  ┌──────────────────────────── Customer App (Expo) ────────────────────────────┐
  │  src/app/ai → features/ai → services/ai/mock-ai.ts  (từ khóa, trễ 600 ms)  │
  │  Home → getPopularBags (xếp theo rating + giảm giá, giống nhau mọi khách)   │
  │  services/api · auth · payment ──HTTP (khi có EXPO_PUBLIC_API_URL)──┐       │
  └──────────────────────────────────────────────────────────────────────┼──────┘
                                                                         ▼
                        Backend NestJS  (auth · catalog · orders · payments · dev)
                                                                         │
                                                                         ▼
                              MongoDB (Atlas `user`  /  bộ nhớ khi dev)
                      users · orders · foodbags · restaurants · payments · ...

  ┌── AI Lab (ai-assistant/, độc lập, Python) ──┐        ┌── Notification (backend/src/notifications) ──┐
  │ văn bản → PhoBERT v0.4 + luật → JSON        │        │ rules/  (hàm thuần, 12 luật)  ← test         │
  │ → bộ lọc an toàn (Python)                   │        │ simulation/ (dữ liệu giả)    ← test          │
  │ Lab server 127.0.0.1:8765 (nội bộ)          │        │ database/ (guard DB riêng)   ← test giả      │
  └──────────────────────────────────────────────┘        └───────────────────────────────────────────────┘
        (không nối với bất cứ thứ gì ở khối trên)               (không import ở đâu, không chạy khi khởi động)

                 CHƯA TRIỂN KHAI (kế hoạch/đề xuất)

  App ┄┄▶ Backend /api/assistant/message ┄┄▶ AI HTTP service (wrapper, chưa viết) ┄┄▶ PhoBERT v0.4
                     │ ┄┄▶ assistant_conversations · health_profiles · health_profile_audit (chưa có schema)
                     └ ┄┄▶ bộ lọc an toàn cuối trên túi lấy từ MongoDB

  Personalization:  không có thiết kế kết nối nào.
  Notification:     Backend ┄┄▶ FCM ┄┄▶ thiết bị  (không có dependency, không có token, không có scheduler)
```

---

## D. Cấu trúc repository

### D.1 Phân loại thực tế (Phase 2)

| Loại | Vị trí | Nhận xét |
|---|---|---|
| 1. Mã nguồn thực thi | `src/{app,components,features,services,data,types}/ai*` (app, mock) · `ai-assistant/{common,inference,training,evaluation,lab}/` (Python) · `backend/src/notifications/**` | Đúng chỗ. Không có mã thực thi nào nằm trong `docs/`. |
| 2. Model / tài nguyên ML | `ai-assistant/models/ecobite-intent-v0*/` (git-ignore, 2 × 518 MB) | Đúng chỗ, nhưng **không được sao lưu/chia sẻ ở đâu** (blocker 2). |
| 3. Schema / migration / cấu hình DB | `docs/ai-assistant-database.txt` (script mongosh, **chưa chạy bằng code**) · `backend/src/notifications/database/*.ts` (guard kết nối) · `backend/src/database/schemas.ts` | `ai-assistant-database.txt` là **đề xuất chờ Hùng duyệt** (đúng Rule 6 của CLAUDE.md), không phải migration của repo, nên ở lại `docs/` là hợp lý. |
| 4. Tài liệu kiến trúc/thiết kế | `docs/*.md`, `docs/ai-notification/*.md`, `ai-assistant/docs/*.md`, `ai-assistant/README.md` | Đúng chỗ. |
| 5. Báo cáo kiểm thử/tiến độ | `ai-assistant/reports/**` (24 MB), `backend/src/notifications/*/README.md`, file này | `ai-assistant/reports/` thuộc về Lab (có test đọc chúng), giữ nguyên. |
| 6. Dữ liệu mẫu / fixture / seed | `ai-assistant/dataset/**`, `ai-assistant/tests/blind/`, `backend/src/seed/seed-data.json`, `backend/src/notifications/rules/simulation/synthetic-fixtures.ts`, `backend/src/notifications/database/seed-notification-dev.ts` | Đúng chỗ, cạnh module sở hữu. |

### D.2 Quyết định: **không di chuyển file nào**

Lý do từng mục đã cân nhắc:
- **`docs/ai-assistant-database.txt` → `backend/`**: không. Chưa có module `assistant` làm chủ; đặt vào backend sẽ tạo script DB mồ côi. Hơn nữa `docs/ai-notification/AI_NOTIFICATION_SPEC.md` (2 chỗ) tham chiếu đúng đường dẫn này. Khi viết `backend/src/assistant/`, schema Mongoose sẽ nằm ở `schemas.ts` (script này tự nói như vậy).
- **`ai-assistant/docs`, `ai-assistant/reports`**: không. Lab tự chứa; di chuyển sẽ làm hỏng 335 test và checksum đóng băng (báo cáo của Lab cũng kết luận tương tự).
- **`backend/src/notifications/**`**: đã đúng chỗ theo CLAUDE.md Rule 6.
- **`docs/ai-notification/*`**: đã đúng vị trí `docs/`.
- Không thấy file nào bị đặt sai chỉ vì tên.

### D.3 Cấu trúc hiện tại và đề xuất

Hiện tại (rút gọn): `src/` (app, có phần `ai` mock) · `backend/` (NestJS; `notifications/` chưa nối) · `ai-assistant/` (Lab Python độc lập, có venv 891 MB và models 1,1 GB cục bộ) · `docs/` · `scripts/verify-foundation.ts` · `restaurant-dashboard/` (không liên quan AI) · `model/` (**thư mục rỗng**, không file nào, git không theo dõi).

Đề xuất **khi bắt đầu triển khai** (chưa làm, cần team duyệt):
- `backend/src/assistant/` cho module/DTO/schema trợ lý (theo kế hoạch của Lab).
- `ai-assistant/service/` cho wrapper HTTP (Python ở cạnh Python).
- Personalization: chưa quyết định đặt ở backend (`backend/src/personalization/`) hay logic thuần ở app trước (xem E.1).
- Xóa thư mục rỗng `model/` ở gốc nếu team đồng ý (không chứa gì, model thật ở `ai-assistant/models/`). Tôi **không** xóa.

### D.4 Điểm tài liệu đã cũ (chỉ ghi nhận, không sửa theo yêu cầu "giữ nguyên")
- `AI_NOTIFICATION_SPEC.md` mục 0: "nothing is implemented", "app không có HTTP client", "`src/features/notifications/` là thư mục rỗng". Hiện đã có rule engine/simulation/DB guard và app có `src/services/http/client.ts`. (Spec nói rõ là ảnh chụp tại HEAD `0ea6907`.)
- `ai-assistant/README.md` mô tả giai đoạn v0.1 ("chưa tích hợp", số liệu cũ); đã được các báo cáo v1.0 thay thế.
- `docs/AI-FLOW.md` chính xác cho phần app nhưng **không nhắc** `ai-assistant/` (một người mới có thể nghĩ chưa có model nào).
- `backend/README.md` nói hai collection trợ lý "là của team", mâu thuẫn với phần còn lại (xem B.4).

### D.5 Đường dẫn đã di chuyển / cần cập nhật / test sau thay đổi
- File đã di chuyển: **không có**. Đường dẫn phải cập nhật: **không có**.
- Thay đổi thực hiện trong đợt này: **chỉ thêm `docs/AI-IMPLEMENTATION-STATUS.md`**. Các test dưới đây là trạng thái cơ sở (baseline).

---

## E. Kế hoạch hoàn thiện

Không đưa AI Notification trở lại phạm vi. Thứ tự theo phụ thuộc thực tế:

### E.1 Chặng 0 — Quyết định và nền tảng (không viết tính năng)
1. Chốt các quyết định nghiệp vụ ở F.2 (Personalization và Assistant).
2. Lưu trữ trọng số model + ghi link/phiên bản vào `ai-assistant/models/README.md`.
3. Phê duyệt schema (Hùng): ba collection trợ lý + trường `foodbags`, và quy trình ai cập nhật dữ liệu dị ứng/thành phần.
4. Chốt nơi chạy dịch vụ AI (cần Python + torch, hay chạy bản keyword+luật không cần torch: 505/513 so với 500/513 của PhoBERT trên bộ Lab).

### E.2 Chặng 1 — AI Personalization (ưu tiên MVP vì chưa có gì và ít phụ thuộc)
Phụ thuộc: quyết định F.2.a–c, dữ liệu đơn. Gợi ý lát cắt nhỏ nhất, **chưa quyết định**:
1. Hàm thuần `đếm lần mua đủ điều kiện` + `đủ dữ liệu để cá nhân hóa?` (≥ 3), có test cho 0, 1, 2, 3 lần và trạng thái bị hủy/hết hạn.
2. Hồ sơ sở thích tính từ lịch sử đơn (nhà hàng/danh mục/khoảng giá/khu vực), phương pháp bắt đầu bằng **content-based dựa luật**; collaborative filtering chỉ khi có đủ người dùng thật.
3. Hai khách khác lịch sử phải ra danh sách khác nhau (test trực tiếp).
4. UI khung "Dành riêng cho bạn" chỉ hiện khi đủ điều kiện; **không** làm thay đổi luồng hiện có.
5. Chỉ sau đó mới cân nhắc endpoint backend.
Ràng buộc đã biết: gợi ý **không được** vượt qua bộ lọc dị ứng của trợ lý (theo SPEC Notification mục B.3).

### E.3 Chặng 2 — AI Assistant tích hợp (theo `backend-integration-plan.md`, đã đọc và đối chiếu code)
1. Wrapper HTTP: `POST /ai/message`, `POST /filter`, `GET /health`; test hợp đồng phát lại `tests/test_v1_integration.py` qua HTTP.
2. Export golden vector của bộ lọc (giữ khả năng port sang TS).
3. `backend/src/assistant/` + schema trong `schemas.ts` + e2e trên MongoDB bộ nhớ (dị ứng, RESET, xác nhận xóa dị ứng, AI sập, DB sập).
4. Đổi một dòng binding trong `src/services/ai/index.ts`; màn hồ sơ sức khỏe.
5. Blind set mới do người thứ hai viết trước khi đánh giá lại.

### E.4 Chặng 3 — Sau khi app lên web và kiểm thử được
Đánh giá lại Notification (quyết định mới của team), đo chất lượng trên dữ liệu người dùng thật.

---

## F. Việc tiếp theo

### F.1 Có thể thực hiện ngay
1. Sao lưu `ai-assistant/models/ecobite-intent-v0.4` (và v0) lên nơi chung; cập nhật `models/README.md`.
2. Export golden vector từ test Python cho bộ lọc an toàn (chuẩn bị, không đổi hành vi).
3. Viết hàm thuần đếm lần mua + test (nếu F.2 đã chốt định nghĩa).
4. Cập nhật các câu tài liệu đã cũ ở D.4 (cần bạn cho phép vì bạn dặn giữ nguyên tài liệu).
5. Xóa thư mục rỗng `model/` (xin phép).

### F.2 Cần quyết định nghiệp vụ
a. "Một lần mua" tính khi nào: đơn `paid`, hay chỉ `picked_up`? Đơn bị hủy/hết hạn có tính không?
b. "Khác nhau giữa các khách" ở mức nào (danh mục, nhà hàng, khoảng giá)? Khách mới/chưa đủ 3 lần thấy gì (ẩn khung hoàn toàn như đã thống nhất)?
c. Gợi ý có phải tuân thủ hồ sơ dị ứng của trợ lý không (đề xuất: có)?
d. Lưu dị ứng/hạn chế y tế xuyên hội thoại trong hồ sơ tài khoản (`health_profiles`) hay chỉ trong từng hội thoại?
e. Xóa hạn chế y tế có cần xác nhận như dị ứng (quyết định mở số 28)?
f. Ghép ý định với bag không có nhãn: khớp chữ trên `name/summary/contents` (MVP) hay thêm `categoryTags`?
g. Giới hạn tốc độ và thời gian giữ hội thoại/audit.

### F.3 Cần team phê duyệt
- Hùng: schema ba collection trợ lý + trường `foodbags`; việc dùng **database riêng** của Notification.
- Kiên (backend): module `assistant`, nơi triển khai dịch vụ AI, cơ chế event nếu sau này cần.
- Ai chịu trách nhiệm dữ liệu dị ứng/thành phần đã xác minh của quán.

### F.4 Cần kiểm thử trên app/backend thật
- Toàn bộ luồng app → backend → AI → DB (chưa tồn tại để kiểm).
- Xác nhận phía Atlas: collection trợ lý đã tồn tại chưa, `categoryTags` đã có trong dữ liệu chưa, `ecobite_notification_dev` đã tạo chưa.
- Chất lượng PhoBERT trên câu hỏi người dùng thật (hiện toàn bộ dữ liệu là tổng hợp).

---

## G. Kiểm chứng đã chạy (2026-10-13)

| Kiểm tra | Lệnh | Kết quả |
|---|---|---|
| AI Lab, toàn bộ | `ai-assistant`: `python -m unittest discover -s tests` với `ECOBITE_MODEL_DIR=models/ecobite-intent-v0.4`, venv | 335 test chạy trong 332 s: **334 pass, 1 fail**. Test fail là `test_training_never_overwrites_the_default_model_with_custom_data`. Nguyên nhân: tôi đặt `ECOBITE_MODEL_DIR`, mà `training/train.py` cố ý **bỏ qua** cơ chế từ chối ghi đè khi biến này được đặt. Trọng số không bị thay đổi (thời gian sửa file không đổi). |
| Test trên | cùng lệnh, `-p test_v04_pipeline.py -k never_overwrites`, **không** đặt biến | **OK** |
| Backend unit | `npx vitest run` | 4 file, **91 pass** |
| Backend e2e | `npx vitest run --config ./vitest.config.e2e.ts` (MongoDB bộ nhớ, không chạm Atlas) | 1 file, **23 pass** |
| Backend kiểu/lint | `npx tsc --noEmit`; `npm run lint` | exit 0 / exit 0 |
| App kiểu | `npx tsc --noEmit` | exit 0 |
| App nền tảng | `npm run verify` | 252 pass, **1 fail**: kiểm tra kích thước splash/onboarding (regex trên mã splash). Không liên quan AI; đã có từ trước. |
| App lint | `npm run lint` | **Không chạy được**: ESLint chưa cài ở gốc (đã báo ở bước trước). |

**Chưa chạy / không thể kết luận:**
- Các script đánh giá của Lab (`run_eval.py`, `blind_eval.py`, `health_eval.py`, `food_input_eval.py`, `allergy_filter_check.py`): số liệu trong B.1 lấy từ báo cáo, không chạy lại (blind_eval cố ý bị khóa, không được chạy lại).
- Không kiểm thử model với dữ liệu người dùng thật, không có e2e AI, không truy cập Atlas.
- Không huấn luyện lại model, không thay đổi dữ liệu, không stage/commit/push.

---

## Bằng chứng chính (đường dẫn đã đọc)

`CLAUDE.md`, `AGENTS.md`, `README.md`, `docs/{AI-FLOW,ARCHITECTURE,DECISIONS,MVP}.md`, `docs/ai-assistant-database.txt`, `docs/ai-notification/*` · `ai-assistant/{README.md, docs/*, reports/{ai-lab-current-state,v1.0-finalization,v1.0-integration-prep,blind-v1-results}.md, models/{README.md, ecobite-intent-v0.4/meta.json}, tests/README.md, lab/backend/server.py, training/{config,train}.py}` · `backend/{README.md, src/database/schemas.ts, src/catalog/food-bag-format.ts, src/orders/orders.service.ts, src/notifications/**}` · `src/services/ai/*`, `src/features/discovery/home-logic.ts`, `scripts/verify-foundation.ts` · nhánh `origin/{main,hung,kien,duong}` (không có công việc AI nào khác ngoài `duong`: `kien` là tổ tiên của `duong`; `main`/`hung` chỉ thêm thanh toán VietQR).
