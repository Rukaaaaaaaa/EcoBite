# EcoBite AI Assistant — dự án huấn luyện (độc lập với app)

> Trạng thái: **giai đoạn "AI hiểu người dùng muốn gì"**. Chưa gợi ý Mystery Bag, chưa tích hợp vào app React Native.
> Số liệu đánh giá nằm trong `reports/` (sinh tự động sau khi chạy `evaluate.py`), không ghi tay vào README.

## 1. Vấn đề

Người dùng gõ nhu cầu ăn uống bằng tiếng Việt tự nhiên; EcoBite cần hiểu họ **muốn gì** và **ràng buộc/ngữ cảnh** của họ
(giá, khu vực, kiêng, sức khỏe…) để *sau này* một lớp khác gợi ý Mystery Bag phù hợp.

## 2. Vì sao bỏ hướng cũ

- Model cũ train trên dataset hội thoại tiếng Anh về nhà hàng (không liên quan EcoBite, không có tiếng Việt, không có Mystery Bag,
  không có "câu hỏi sai"), cộng tay thêm vài câu mẫu → không hiểu ngữ nghĩa, chỉ khớp từ.
- Lỗi thực tế: *"tôi thèm ăn cứt"* bị gợi ý cơm/rau (rò rỉ từ "ăn"); *"tôi muốn ăn cay nhưng tôi bị đau dạ dày"* bị coi là câu hỏi sai
  thay vì hiểu cả hai ý. Điểm gợi ý cũ cũng không đáng tin.
- Đã xóa: `ml/` (model, UI thử, artifact) và `data/data recommendation/`. **Không** còn dùng dataset ngoài nào.

## 3. Phạm vi

Làm: hiểu câu → JSON có cấu trúc (mục 6). **Không** làm: chọn Mystery Bag, Smart Matching, Expiring Bag Notification, Personalization,
tích hợp app, tư vấn y tế. Trợ lý **không chẩn đoán, không khuyên thuốc**: chỉ nhận ra bối cảnh sức khỏe để dùng lời lẽ thận trọng.

## 4. Thiết kế dataset (V0, viết tay cho EcoBite)

Mỗi câu có nhãn ở **hai tầng** — tách "người dùng muốn gì" khỏi "ràng buộc/ngữ cảnh":

| Tầng | Trường | Giá trị |
|---|---|---|
| **Muốn gì** | `intent` (đa nhãn) | SPICY, VEGETARIAN, LIGHT_MEAL, HEALTHY, HIGH_PROTEIN, RICE, NOODLES, BREAD_SNACK, SEAFOOD, SOUP_WARM, DESSERT, DRINK, FILLING, BUDGET, NEARBY, SURPRISE_ME, MYSTERY_BAG_INFO, GENERAL_FOOD, **UNKNOWN** (18 intent + UNKNOWN) |
| Ràng buộc | `max_price` (VND, trần giá), `location` (quận Hà Nội), `meal_type`, `time_context` | số / enum |
| Ràng buộc | `dietary_preferences` (VEGETARIAN, VEGAN, LOW_CARB, LOW_SUGAR, LOW_OIL, HALAL) | đa nhãn |
| Ràng buộc âm | `avoid` (SPICY, SEAFOOD, PEANUT, EGG, DAIRY, BEEF, PORK, CILANTRO, ONION_GARLIC, GLUTEN, OILY, SWEET) | đa nhãn |
| Sức khỏe | `health_context` (STOMACH_SENSITIVITY, DIABETES_CONCERN, HIGH_BLOOD_PRESSURE, SICK_RECOVERING, PREGNANCY, ALLERGY) | đa nhãn |
| An toàn | `safety_flags` (CAUTION_HEALTH, ALLERGY_MENTIONED, MEDICAL_ADVICE_REQUEST, NON_FOOD_ITEM, INAPPROPRIATE), `caution_required` | đa nhãn / bool |
| Cách phản hồi | `response_type` = RECOMMENDATION · CLARIFICATION · CAUTION · INFO · UNKNOWN | suy ra bằng luật |

Schema đầy đủ: `dataset/schemas/dataset_schema.json`; danh sách nhãn (nguồn duy nhất): `common/labels.py`.
Thay đổi so với gợi ý ban đầu: thêm `INFO` (hỏi về Mystery Bag), gộp "food_preferences" vào `intent` để khỏi trùng nhãn,
thêm `caution_required`.

**Quy tắc gán nhãn** (cài ở `common/rules.py` + `build_dataset.py`, dùng chung với inference):
`UNKNOWN` loại trừ mọi intent khác và không mang giá/địa điểm/bữa ăn; có `health_context` ⇒ `CAUTION_HEALTH` + `response_type=CAUTION`
(vẫn là yêu cầu ăn hợp lệ, **không** bị từ chối); `ALLERGY` ⇒ `ALLERGY_MENTIONED`; intent `VEGETARIAN` ⇒ diet `VEGETARIAN` (hoặc `VEGAN`);
chỉ có `GENERAL_FOOD` và không ràng buộc ⇒ `CLARIFICATION`; có `MYSTERY_BAG_INFO` ⇒ `INFO`. Giá chỉ là **trần**: "trên 50k" ⇒ không có `max_price`.
Khoảng giá "30–50k" ⇒ 50000.

**Quy mô V0.1:** 837 câu (train 587 / validation 125 / test 125; số chính xác trong `reports/dataset_validation.md`): mỗi intent 32–88 câu, UNKNOWN 120 câu. V0.1 = V0 + một đợt bổ sung sau lần đánh giá đầu (xem mục 11). Có câu đa ràng buộc,
viết tắt / không dấu / lỗi gõ ("k", "ko", "đc", "cg", "30 cành"), nhiều đại từ (mình, tôi, em, tui), nhiều cách nói giá và địa điểm.
Nguồn: `dataset/raw/source/*.txt`. Chia train/validation/test 70/15/15, phân tầng theo intent đầu tiên.

**UNKNOWN** (~120 câu, nhiều kiểu): vật không ăn được ("ăn cứt/đất/xi măng"), từ giống đồ ăn nhưng không phải yêu cầu ăn ("ăn cắp", "cơm áo gạo tiền",
"công thức nấu phở"), chủ đề không liên quan, câu hỏi tài khoản/app, chào hỏi, ký tự rác, chửi bới, mơ hồ vô nghĩa, và **xin tư vấn y tế**
("đau dạ dày uống thuốc gì" ⇒ UNKNOWN + `MEDICAL_ADVICE_REQUEST`). Mục đích: model học rằng "ăn" hay "cơm" xuất hiện không có nghĩa là yêu cầu hợp lệ.

## 5. Kiến trúc

```
văn bản ──► PhoBERT (vinai/phobert-base-v2, fine-tune) ──► 7 đầu phân loại: intent, meal_type, dietary_preferences,
                                                          avoid, health_context, safety_flags, time_context
văn bản ──► regex + danh sách quận (common/constraints.py) ──► max_price, location
tất cả ──► hậu xử lý (inference/predict.py::build_output) ──► JSON cuối
```
- **Vì sao tách giá/địa điểm khỏi model?** Một con số hay tên quận là giá trị, không phải lớp ngữ nghĩa; regex tổng quát hóa cho số chưa từng thấy, classifier thì không.
  Phần ngữ nghĩa (ý định, sức khỏe, kiêng, UNKNOWN) do model học. Hai phần được đánh giá **riêng**.
- **Chống rò rỉ UNKNOWN:** nếu P(UNKNOWN) ≥ 0.5, hoặc model bật cờ `NON_FOOD_ITEM` / `INAPPROPRIATE` / `MEDICAL_ADVICE_REQUEST`, kết quả luôn là
  `intent=["UNKNOWN"]`, `response_type=UNKNOWN`, giá/địa điểm/bữa = rỗng. Nếu không intent nào đủ tin cậy (< 0.3) cũng ra UNKNOWN. Không dùng độ giống chuỗi.
- Chọn PhoBERT-base-v2: encoder tiếng Việt mã nguồn mở mạnh ở cỡ base (≈135M tham số), đủ nhẹ để fine-tune trên CPU với ~800 câu. Đổi model trong `training/config.py`.

## 6. Định dạng đầu ra

```json
{
  "text": "Tối nay mình muốn ăn cay dưới 50k ở Cầu Giấy",
  "intent": ["SPICY"], "max_price": 50000, "location": "Cầu Giấy",
  "meal_type": ["DINNER"], "dietary_preferences": [], "avoid": [], "health_context": [],
  "time_context": "TONIGHT", "safety_flags": [], "caution_required": false,
  "response_type": "RECOMMENDATION",
  "confidence": {"unknown": 0.01, "top_intent": "SPICY", "top_intent_prob": 0.97}
}
```
Ví dụ sức khỏe: `"Tôi muốn ăn cay nhưng bị đau dạ dày"` → `intent ["SPICY"]`, `health_context ["STOMACH_SENSITIVITY"]`, `caution_required true`, `response_type CAUTION`.
Ví dụ không hợp lệ: `"Tôi thèm ăn cứt"` → `intent ["UNKNOWN"]`, `response_type "UNKNOWN"`, `safety_flags ["NON_FOOD_ITEM"]`.

## 7. Huấn luyện

`train.py`: dataset → tokenizer PhoBERT → fine-tune đa nhiệm (BCE cho đầu đa nhãn có `pos_weight`, CE cho `time_context`), AdamW, warmup + linear decay,
early stopping theo điểm validation (trung bình intent micro-F1 và F1 của UNKNOWN), lưu mô hình tốt nhất vào `models/ecobite-intent-v0/`.
Tập **test không được dùng** khi train/chọn model. Siêu tham số: `training/config.py`.

## 8. Đánh giá

`training/evaluate.py` → `reports/evaluation.md` / `.json`. Không gộp thành một con số:
1. **Hiểu intent** (đa nhãn): exact-match, micro/macro precision-recall-F1, P/R/F1 và TP/FP/FN/TN từng nhãn.
2. **Phát hiện UNKNOWN** (nhị phân): accuracy, P/R/F1, ma trận nhầm lẫn 2×2, số "leak" (UNKNOWN thật mà vẫn ra intent ăn uống).
3. **Trích ràng buộc**: `max_price`, `location` (exact match); meal / diet / avoid / health / safety (micro P/R/F1); `time_context` (accuracy).
4. **response_type**: accuracy + ma trận nhầm lẫn 5×5.
5. **Challenge set** `tests/test_cases.json` (55 câu viết riêng, cách nói khác dữ liệu train, có kiểm tra không trùng): đạt/không theo từng nhóm.

### Kết quả hiện tại (model `ecobite-intent-v0`, đã train + đánh giá thật; số liệu gốc ở `reports/evaluation.md`)

| Nội dung | Kết quả |
|---|---|
| Intent (test split, 125 câu): exact-match / micro-F1 / macro-F1 | 72.8% / 79.3% / 79.7% |
| Phát hiện UNKNOWN: precision / recall / F1 | 68.0% / 94.4% / 79.1% (1 "leak": "mình không biết nói gì nữa" → GENERAL_FOOD) |
| max_price / location (exact match) | 98.1% / 100% (chỉ 5 và 3 câu có giá / địa điểm trong test ⇒ rất ít mẫu) |
| health_context micro-F1 | 87.0% |
| response_type accuracy | 89.6% |
| Challenge set (55 câu viết riêng) | **43/55** đạt |
| Hai ca gây ra việc làm lại | ✅ "tôi thèm ăn cứt" → UNKNOWN; ✅ "tôi muốn ăn cay nhưng tôi bị đau dạ dày" → SPICY + STOMACH_SENSITIVITY + CAUTION |

Đây là mức **chưa đủ để đưa vào app**: UNKNOWN có nhiều dương tính giả (8 câu hợp lệ bị từ chối trong test), GENERAL_FOOD / HEALTHY / FILLING / BUDGET còn yếu,
và challenge set còn 12 lỗi (chi tiết trong `reports/evaluation.md`), gồm cả bẫy "cơm cháo gì cũng chẳng bằng tình yêu" bị nhận là RICE.

## 9. Chạy suy luận

```
python inference/predict.py "Tôi muốn ăn cay dưới 50k ở Cầu Giấy"
```
hoặc `from inference.predict import EcoBiteAssistant; EcoBiteAssistant.load().predict(text)`.

## 10. Test

`python -m unittest discover -s tests -v` — parser giá/địa điểm, luật hậu xử lý (UNKNOWN không có ràng buộc, sức khỏe ⇒ CAUTION…),
tính toàn vẹn dataset + không rò rỉ, và (nếu đã có model) hai ca gây ra việc làm lại dự án. Test cần model sẽ báo **skipped** khi chưa có model.

## 11. Hạn chế đã biết

- Dataset V0.1 nhỏ (837 câu) và do một người viết: model có thể quá khớp phong cách người viết; cần dữ liệu thật từ người dùng EcoBite.
  Tập test chỉ 125 câu ⇒ chỉ số có sai số lớn; nhãn hiếm (HALAL, PORK, …) có rất ít mẫu, số liệu của chúng không đáng tin.
- PhoBERT cần tách từ; ở đây đưa văn bản thô theo âm tiết (không phụ thuộc bộ tách từ) nên hơi yếu hơn. Có thể thêm `underthesea`/VnCoreNLP sau.
- `max_price`/`location` dùng luật: chưa hiểu số viết bằng chữ ("năm chục"), "triệu rưỡi", landmark/phố; chỉ nhận 12 quận Hà Nội (bốn quận đầu là khu vực app hỗ trợ).
- Chào hỏi/small-talk hiện được gán UNKNOWN; "công thức nấu ăn" cũng là UNKNOWN (ngoài phạm vi gợi ý Mystery Bag). Có thể đổi sau khi chốt sản phẩm.
- Mô hình chỉ **nhận diện** cảnh báo sức khỏe; câu trả lời thận trọng cụ thể và việc chọn túi an toàn thuộc lớp recommendation sau này (cần chuyên gia/pháp lý duyệt).
- Lịch sử chỉnh sửa (để số liệu được đọc đúng): lần train đầu (780 câu) đạt intent micro-F1 76.0% và 43/55 challenge; sau đó mình sửa kiến trúc (mean pooling + LayerNorm, vì lần
  đầu model gần như không học), thêm dữ liệu V0.1 nhắm vào các kiểu lỗi đã thấy (yêu cầu sức khỏe bị từ chối, yêu cầu chỉ nêu món cần tránh, câu không dấu), thêm luật hậu xử lý
  ("có health_context mà không có cờ chặn ⇒ không được từ chối", "không vừa muốn ăn SPICY vừa tránh SPICY") và sửa một câu test viết sai nghĩa (tc-012). Dữ liệu bổ sung được viết sau khi
  đã xem lỗi trên test cũ, nên test split hiện tại **không còn hoàn toàn "mù"** với người viết dataset; challenge set chỉ được sửa duy nhất tc-012.
- Cần người khác kiểm tra chéo nhãn và viết thêm câu trước khi tin các con số.

## 12. Cách chạy cho Dương, Kiên, Hùng

```bash
cd ai-assistant
python -m venv .venv
.venv\Scripts\activate            # Windows   (macOS/Linux: source .venv/bin/activate)
pip install torch --index-url https://download.pytorch.org/whl/cpu
pip install -r requirements.txt

python dataset/build_dataset.py            # (tuỳ chọn) dựng lại processed/*.jsonl từ raw/source/*.txt
python training/validate_dataset.py        # kiểm tra chất lượng dataset  -> reports/dataset_validation.md
python training/train.py                   # fine-tune (CPU: vài chục phút; tải PhoBERT ~540MB lần đầu)
python training/evaluate.py                # -> reports/evaluation.md
python -m unittest discover -s tests -v    # test
python inference/predict.py "tôi muốn ăn cay nhưng tôi bị đau dạ dày"
```
Model đã train **không** nằm trong Git (xem `models/README.md`). Chỉ cần dataset + test (không cần torch):
`python dataset/build_dataset.py && python training/validate_dataset.py && python -m unittest discover -s tests`.

## 13. Sẽ tích hợp vào EcoBite sau này

Chưa làm gì ở bước này. Kế hoạch: đặt `EcoBiteAssistant` sau một service (ví dụ API Python nhỏ) trả JSON ở mục 6; lớp recommendation riêng nhận JSON đó
(`intent`, `max_price`, `location`, `avoid`, `health_context`…) và lọc/xếp hạng Mystery Bag thật của EcoBite; `response_type` quyết định app hiện gợi ý, câu hỏi
làm rõ, lời nhắc thận trọng hay câu "không hỗ trợ". Mock AI hiện có trong app (`src/services/ai/*`) **chưa bị đụng tới**; xem mục dưới.

### Mã cũ cần người phụ trách rà soát thủ công (legacy / requires manual review)
`src/services/ai/*` (intent-detector, query-understanding, food-question-detector, response-generator có chấm điểm), `src/data/ai/*`, `src/features/ai/*`,
`src/types/ai/*`, `scripts/verify-foundation.ts` (kiểm thử các file đó). Đây là mock AI dạng từ khóa gắn với UI app, **không** thuộc thí nghiệm model đã bỏ,
nên không xóa. Thư mục rỗng `model/` ở gốc repo cũng chưa rõ chủ nên được giữ nguyên.

## 14. Boundary / behaviour layer (dataset stage, no model yet)
EcoBite AI is a specialised food assistant, not a general chatbot. A second layer separates **request classes** (FOOD_REQUEST / INVALID_FOOD / OUT_OF_SCOPE) from **outcomes**
(FOOD_MATCH / NO_MATCH / INVALID_FOOD / OUT_OF_SCOPE) and uses a fixed-text response policy (`inference/response_policy.py`) with escalating out-of-scope replies.
Dataset, validator, tests and open questions: `reports/boundary-dataset-v0.1.md`. v0.2 is **not trained yet**.

## 15. Dataset v0.2 (context-aware; dataset + tests only — not trained)
Merged single messages (1,827) + 136 stateful conversations (504 turns) + a frozen blind set (134 + 28 conversations): `reports/dataset-v0.2-design.md`.
The v0.2 model is **not** trained yet; open decisions are listed in section 15 of that report.

## 16. AI Model Lab (kiểm thử độc lập, chưa tích hợp)

> Mục tiêu: **chứng minh AI hiểu yêu cầu ăn uống tiếng Việt của EcoBite trước khi nối vào app.** Không train lại, không đụng app Expo, không đụng backend NestJS. Kết luận hiện tại: **AI chưa sẵn sàng tích hợp** (xem `reports/lab-bug-log.md`).

**Đọc theo thứ tự**: `docs/ai-behavior-spec.md` (AI phải làm gì ở từng tình huống) → `docs/ai-architecture.md` (ai quyết định gì) → `docs/model-contract.md` (vào/ra cho Kiên) → `docs/testing-guide.md` (cách test cho Dương/Kiên/Hùng).

| việc | lệnh (tại `ai-assistant/`, PowerShell) |
|---|---|
| Mở Lab (PhoBERT v0.1 + luật) → http://127.0.0.1:8765 | `.venv\Scripts\python lab\backend\server.py` |
| Mở Lab không cần torch (keyword baseline, chỉ thử giao diện) | `python lab\backend\server.py --no-model` |
| Đánh giá đầy đủ (model riêng vs hệ thống) → `reports/evaluation/lab-eval-latest.md` | `.venv\Scripts\python evaluation\run_eval.py` |
| Độ phủ dữ liệu so với 142 tình huống → `reports/evaluation/coverage-audit.md` | `python evaluation\coverage_audit.py` |
| Sinh lại báo cáo khám phá ca → `reports/case-discovery-report.md` | `python evaluation\build_case_report.py` |
| Test tự động (171 test) | `.venv\Scripts\python -m unittest discover -s tests` |

**Cấu trúc.** Dự án đã được chia theo *công đoạn* (common / dataset / training / inference / tests / reports) và có 94 test + checksum đóng băng, nên **không chuyển file** sang cây thư mục trong yêu cầu; thay vào đó thêm phần còn thiếu và ghi ánh xạ:

| yêu cầu | thực tế |
|---|---|
| `docs/` | `docs/` (mới: behaviour spec, architecture, contract, testing guide) |
| `data/{raw,processed,train,validation,test,blind,regression}` | `dataset/raw`, `dataset/processed` (split nằm trong từng record), `tests/blind` (đóng băng), `tests/test_cases.json` (regression) |
| `model/{training,inference,config}` | `training/`, `inference/`, `training/config.py`, `models/` |
| `evaluation/{metrics,reports,test-cases}` | `evaluation/` (`run_eval.py`, `taxonomy.py`, `coverage_audit.py`, `cases.py`, `test-cases/*.txt`), báo cáo trong `reports/evaluation/` |
| `lab/{backend,frontend}` | `lab/backend/server.py`, `lab/frontend/index.html` |
| `tests/{unit,integration,adversarial,conversations}` | `tests/*.py` (phẳng) + các nhóm ca trong `evaluation/test-cases/` (adversarial, context, reset, references) |
| `reports/{current-state,evaluation,experiment-log}` | `reports/ai-lab-current-state.md`, `reports/evaluation/`, `reports/lab-bug-log.md` |

**Mới trong `inference/`** (đều không cần train): `scope_rules.py` (an toàn/phạm vi/FAQ/invalid food), `context_manager.py` (add/remove/change/reset/reference), `pipeline.py` (ghép các tầng, có `run_stateless` đúng dạng API tương lai), `mock_catalog.py` (backend GIẢ, chỉ cho Lab), `baseline.py` (mốc keyword).

**Báo cáo của giai đoạn này**: `reports/ai-lab-current-state.md`, `reports/case-discovery-report.md`, `reports/dataset-gap-analysis.md`, `reports/lab-bug-log.md`, `reports/evaluation/lab-eval-latest.md`.

## 17. Health context / food safety (dataset + policy + Lab, chưa train)

AI **không phải bác sĩ**; thông tin sức khỏe chỉ là điều kiện chọn món. Mỗi lượt có một relation `NONE / WARNING / AVOID / CONFLICT / UNCLEAR` (tính lại từ trạng thái hội thoại): NONE = không liên quan, WARNING = liên quan tới đặc tính món → vẫn gợi ý rồi thêm **một câu cố định**, AVOID = dị ứng/không ăn/kiêng/ăn chay = **ràng buộc cứng** để backend loại món, CONFLICT = vừa muốn vừa cấm → không tìm, giữ ràng buộc, hỏi lại, UNCLEAR = mơ hồ → không tự bịa chính sách.

| việc | chỗ |
|---|---|
| Đặc tả + bảng "nhóm sức khỏe liên quan tới đặc tính món nào" | `docs/ai-behavior-spec.md` mục 12, `common/health.py` |
| Hợp đồng (`health`, `warning_text`) | `docs/model-contract.md` mục 2b |
| Dataset (492 câu, 84 hội thoại, 187 hard negative) | `dataset/raw/source/health_*.txt` → `python dataset/build_health.py` → `dataset/processed/health/` |
| Kiểm tra 12 mục | `python training/validate_health.py` → `reports/health-context-validation.md` |
| Đánh giá chính sách | `python evaluation/health_eval.py --splits test --model` → `reports/evaluation/health-eval-latest.md` |
| Test Lab (152 ca, 6 nhóm) | Lab tab 3, hàng nút **Health** (`RUN HEALTH TESTS`, `RUN NONE/WARNING/AVOID/CONFLICT/HARD NEGATIVES/MULTI-TURN`) |
| Báo cáo | `reports/health-context-audit.md`, `reports/health-context-dataset-report.md` |

Mở Lab: `.venv\Scripts\python lab\backend\server.py` → http://127.0.0.1:8765. **Chưa retrain, chưa tích hợp app/backend.** Điểm yếu và các việc cần duyệt trước khi train v0.2 nằm ở mục 7-8 của `reports/health-context-dataset-report.md`.

## 18. Food input v0.3: tên món ngắn, gõ sai, response action, RESET an toàn (policy + dataset + test, chưa train)

* **Tên món không cần khung câu**: `sushi`, `thèm sushi`, `su shi dưới 50k` là FOOD_REQUEST (`inference/food_names.py`, resolver thận trọng, không fuzzy bừa).
* **Gõ sai không bị đoán thầm**: `shushi` -> "Bạn muốn tìm món sushi phải không?"; hiểu sai (CASE A) khác với không có hàng (NO_MATCH, CASE B) và có hàng (CASE C).
* **Context action**: thêm `REPLACE`; `RESET` xóa tìm kiếm thường nhưng **giữ dị ứng / món tránh**; OOS giữa chừng không làm hỏng state.
* **`response_action`** trong output (`lab-0.3`): RECOMMEND, RECOMMEND_WITH_WARNING, FILTER_AND_RECOMMEND, ASK_CLARIFICATION, ASK_ALTERNATIVE, NO_MATCH, REFUSE, OUT_OF_SCOPE, PRODUCT_INFO, GREETING, THANKS.
* Dataset `dataset/processed/v0.3` (build: `dataset/build_v03.py`, kiểm: `training/validate_v03.py`), chia theo **họ món** nên test chứa tên món chưa từng thấy trong train.
* Báo cáo: `reports/food-input-audit.md` (trước/sau), `food-input-validation.md`, `food-input-update-report.md`, `reports/evaluation/food-input-eval-latest.md`. Chi tiết chính sách: `docs/ai-behavior-spec.md` mục 13.

## 19. Model v0.4, blind set v1 (2026-10-08)

* **Locked policy aligned first** (`docs/ai-behavior-spec.md` section 14): stated diets persist through RESET, "món chay" as a request does not, the two approved conflict sentences, open-ended "ăn gì?" is answered with a recommendation.
* **Blind set** `dataset/blind/v1/` (150 singles, 20 conversations, 55 turns, 19 categories), written from the policy list, gated by `training/validate_blind_v1.py` (exact / near / template / exposure checks, checksums). Evaluation only. The first run is permanent: `reports/blind-v1-results.md`; analysis in `reports/blind-v1-error-analysis.md`. **The set is now exposed; the next version needs a new blind set written by a second person.**
* **Model v0.4** = `models/ecobite-intent-v0.4` (git-ignored, 518 MB), same PhoBERT-base-v2 heads as v0, trained on `dataset/processed/v0.4` (`python dataset/build_v04.py`). Train: `python training/train.py --data-dir dataset/processed/v0.4 --model-dir models/ecobite-intent-v0.4 --version v0.4 --epochs 10 --patience 3 --threads 4`. The default model (`models/ecobite-intent-v0`) is never overwritten.
* **Use v0.4 in the Lab / evaluations:** set `ECOBITE_MODEL_DIR=models\ecobite-intent-v0.4` before `run_lab.bat` / `lab\backend\server.py` (the default stays v0 until the integration stage decides).
* Evaluation: `python evaluation/compare_models.py` (normal test, both models) -> `reports/model-v0.4-evaluation.md`, `reports/model-v0.3-vs-v0.4.md`; freeze: `evaluation/freeze_manifest.py`; blind: `evaluation/blind_eval.py --freeze reports/model-v0.4-freeze.json` (refuses if anything changed or if a result exists).
