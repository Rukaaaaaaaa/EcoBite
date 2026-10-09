# Evaluation of ecobite-intent-v0.4 on the `test` split of `v0.4` (source v0.1) - 125 rows

Base model: vinai/phobert-base-v2. Thresholds: label 0.5, UNKNOWN 0.5.

## 1. Intent understanding (multi-label)

- records: 125   exact-match ratio: **75.2%**
- micro  P/R/F1: 80.1% / 89.6% / **84.6%**
- macro  P/R/F1: 84.9% / 88.4% / **85.7%** (labels with support only)

| intent | P | R | F1 | support | TP | FP | FN | TN |
|---|---|---|---|---|---|---|---|---|
| SPICY | 85.7% | 100.0% | 92.3% | 6 | 6 | 1 | 0 | 118 |
| VEGETARIAN | 85.7% | 100.0% | 92.3% | 6 | 6 | 1 | 0 | 118 |
| LIGHT_MEAL | 70.0% | 70.0% | 70.0% | 10 | 7 | 3 | 3 | 112 |
| HEALTHY | 75.0% | 50.0% | 60.0% | 6 | 3 | 1 | 3 | 118 |
| HIGH_PROTEIN | 80.0% | 80.0% | 80.0% | 5 | 4 | 1 | 1 | 119 |
| RICE | 90.0% | 100.0% | 94.7% | 9 | 9 | 1 | 0 | 115 |
| NOODLES | 75.0% | 100.0% | 85.7% | 9 | 9 | 3 | 0 | 113 |
| BREAD_SNACK | 66.7% | 80.0% | 72.7% | 5 | 4 | 2 | 1 | 118 |
| SEAFOOD | 100.0% | 80.0% | 88.9% | 5 | 4 | 0 | 1 | 120 |
| SOUP_WARM | 77.8% | 100.0% | 87.5% | 7 | 7 | 2 | 0 | 116 |
| DESSERT | 85.7% | 100.0% | 92.3% | 6 | 6 | 1 | 0 | 118 |
| DRINK | 100.0% | 100.0% | 100.0% | 5 | 5 | 0 | 0 | 120 |
| FILLING | 100.0% | 75.0% | 85.7% | 4 | 3 | 0 | 1 | 121 |
| BUDGET | 100.0% | 75.0% | 85.7% | 4 | 3 | 0 | 1 | 121 |
| NEARBY | 100.0% | 100.0% | 100.0% | 5 | 5 | 0 | 0 | 120 |
| SURPRISE_ME | 100.0% | 85.7% | 92.3% | 7 | 6 | 0 | 1 | 118 |
| MYSTERY_BAG_INFO | 83.3% | 100.0% | 90.9% | 5 | 5 | 1 | 0 | 119 |
| GENERAL_FOOD | 52.4% | 84.6% | 64.7% | 13 | 11 | 10 | 2 | 102 |
| UNKNOWN | 85.7% | 100.0% | 92.3% | 18 | 18 | 3 | 0 | 104 |

## 2. UNKNOWN detection (binary)

- accuracy 97.6%, precision 85.7%, recall 100.0%, F1 **92.3%**

|  | pred UNKNOWN | pred valid |
|---|---|---|
| gold UNKNOWN | 18 | 0 |
| gold valid | 3 | 104 |

- UNKNOWN leaks (gold UNKNOWN that received a food intent): **0**
- UNKNOWN predictions that still carry constraints: 0

## 3. Constraint extraction (records with a valid food request)

- max_price exact match: **99.1%** over 107 records (80.0% of the 5 that state a price)
- location exact match: **100.0%** over 107 records (100.0% of the 3 that state a location)
- time_context accuracy: **93.5%**

| field | micro P | micro R | micro F1 | support |
|---|---|---|---|---|
| meal_type | 85.7% | 85.7% | 85.7% | 7 |
| dietary_preferences | 68.8% | 91.7% | 78.6% | 12 |
| avoid | 71.4% | 78.9% | 75.0% | 19 |
| health_context | 100.0% | 83.3% | 90.9% | 12 |
| safety_flags | 100.0% | 71.4% | 83.3% | 21 |

Per-label detail for health_context:

| label | P | R | F1 | support |
|---|---|---|---|---|
| STOMACH_SENSITIVITY | 100.0% | 83.3% | 90.9% | 6 |
| DIABETES_CONCERN | 100.0% | 100.0% | 100.0% | 1 |
| HIGH_BLOOD_PRESSURE | 0.0% | 0.0% | 0.0% | 0 |
| SICK_RECOVERING | 100.0% | 50.0% | 66.7% | 2 |
| PREGNANCY | 0.0% | 0.0% | 0.0% | 0 |
| ALLERGY | 100.0% | 100.0% | 100.0% | 3 |

## 4. Response type

- accuracy **95.2%** (rows = gold, columns = predicted)

| gold \ pred | RECOMMENDATION | CLARIFICATION | CAUTION | INFO | UNKNOWN |
|---|---|---|---|---|---|
| RECOMMENDATION | 82 | 0 | 0 | 1 | 3 |
| CLARIFICATION | 0 | 4 | 0 | 0 | 0 |
| CAUTION | 1 | 1 | 10 | 0 | 0 |
| INFO | 0 | 0 | 0 | 5 | 0 |
| UNKNOWN | 0 | 0 | 0 | 0 | 18 |

## Intent errors (31)

- 'bánh tráng trộn, xoài lắc': gold ['BREAD_SNACK'] | pred ['DESSERT']
- 'bún cá hay cháo cá đều ok': gold ['SEAFOOD', 'NOODLES'] | pred ['NOODLES', 'SEAFOOD', 'SOUP_WARM']
- 'cho mình túi nào có thịt gà thịt bò': gold ['HIGH_PROTEIN'] | pred ['HIGH_PROTEIN', 'GENERAL_FOOD']
- 'chả cá lã vọng ý': gold ['SEAFOOD'] | pred ['NOODLES', 'SEAFOOD']
- 'combo nhiều món ăn cho hai người': gold ['FILLING'] | pred ['UNKNOWN']
- 'cá hồi áp chảo thì tuyệt': gold ['HIGH_PROTEIN', 'SEAFOOD'] | pred ['SEAFOOD']
- 'cá kho tộ ăn với cơm': gold ['SEAFOOD', 'RICE'] | pred ['RICE']
- 'eat clean ko dầu mỡ, giúp mình với': gold ['HEALTHY'] | pred ['VEGETARIAN', 'LIGHT_MEAL', 'HEALTHY']
- 'em muốn tìm đồ chay thanh đạm': gold ['VEGETARIAN', 'LIGHT_MEAL'] | pred ['VEGETARIAN']
- 'em ăn cơm thôi, không bún phở gì hết': gold ['RICE'] | pred ['RICE', 'NOODLES']
- 'muốn húp chút nước dùng': gold ['SOUP_WARM'] | pred ['NOODLES', 'SOUP_WARM']
- 'mình muốn ăn cơm gạo lứt': gold ['HEALTHY', 'RICE'] | pred ['RICE']
- 'tìm gấp quán gần đây đang xả túi': gold ['NEARBY'] | pred ['NEARBY', 'GENERAL_FOOD']
- 'vừa ăn lẩu hôm qua xong, nay muốn ăn nhẹ': gold ['LIGHT_MEAL'] | pred ['LIGHT_MEAL', 'SOUP_WARM']
- 'cuối tuần ăn gì cho đặc biệt chút': gold ['SURPRISE_ME'] | pred ['SURPRISE_ME', 'GENERAL_FOOD']
- 'mình có 30 cành thôi': gold ['BUDGET'] | pred ['UNKNOWN']
- 'cho mình cơm, nhưng không thịt bò': gold ['RICE'] | pred ['HIGH_PROTEIN', 'RICE']
- 'mình ăn chay nhưng vẫn dùng trứng sữa': gold ['VEGETARIAN'] | pred ['VEGETARIAN', 'GENERAL_FOOD']
- 'mình đang theo keto, đừng cho cơm': gold ['HEALTHY'] | pred ['RICE']
- 'món ít dầu mỡ cho người ăn kiêng': gold ['LIGHT_MEAL'] | pred ['LIGHT_MEAL', 'HEALTHY']
- 'bé nhà mình dị ứng sữa, tìm bánh không sữa': gold ['DESSERT'] | pred ['DESSERT', 'GENERAL_FOOD']
- 'bạn mình dị ứng đậu phộng nặng, cơm tối nay chọn kỹ nhé': gold ['RICE'] | pred ['RICE', 'GENERAL_FOOD']
- 'bố mình tiểu đường, gợi ý món ít đường': gold ['HEALTHY'] | pred ['LIGHT_MEAL', 'GENERAL_FOOD']
- 'dị ứng gluten nên mình tránh bánh mì': gold ['GENERAL_FOOD'] | pred ['BREAD_SNACK', 'GENERAL_FOOD']
- 'mình ăn thuần chay, không dùng mật ong': gold ['VEGETARIAN'] | pred ['VEGETARIAN', 'GENERAL_FOOD']
- 'cho minh do an nhe, dung cay': gold ['LIGHT_MEAL'] | pred ['SPICY']
- 'da day mình yếu lắm, gợi ý món nhạt nhạt': gold ['LIGHT_MEAL'] | pred ['GENERAL_FOOD']
- 'mình không có ý kiến gì, cứ chọn bừa một túi': gold ['SURPRISE_ME'] | pred ['SURPRISE_ME', 'GENERAL_FOOD']
- 'mở blind bag cho vui, bạn lấy túi nào đó giúp mình': gold ['SURPRISE_ME'] | pred ['BREAD_SNACK', 'MYSTERY_BAG_INFO']
- 'tránh giúp mình đồ nhiều dầu': gold ['GENERAL_FOOD'] | pred ['LIGHT_MEAL']
- 'đừng cho hành phi vào nhé': gold ['GENERAL_FOOD'] | pred ['UNKNOWN']

## 5. Challenge set (tests/test_cases.json, unseen phrasings)

- passed **42/55** (a case passes only if every field listed in its 'expected' matches)

| category | passed | total |
|---|---|---|
| normal_food_request | 6 | 7 |
| multiple_constraints | 4 | 4 |
| price_constraint | 4 | 5 |
| location_constraint | 2 | 4 |
| meal_context | 1 | 3 |
| dietary_preference | 1 | 3 |
| negative_preference | 2 | 3 |
| health_context | 4 | 8 |
| ambiguous | 4 | 4 |
| unknown_invalid | 12 | 12 |
| mystery_bag_info | 2 | 2 |

Failures:

- tc-003 [normal_food_request] 'thèm một tô phở nóng ghê': intent ['NOODLES', 'SOUP_WARM'] != ['NOODLES']
- tc-013 [price_constraint] 'túi nào giá 40.000đ trở xuống ấy': intent ['BUDGET', 'GENERAL_FOOD'] != ['GENERAL_FOOD']
- tc-018 [location_constraint] 'gần khu Thanh Xuân có túi ăn nhẹ không': intent ['LIGHT_MEAL', 'NEARBY'] != ['LIGHT_MEAL']
- tc-019 [location_constraint] 'ở cau giay thi an gi duoc nhi': intent ['VEGETARIAN', 'GENERAL_FOOD'] != ['GENERAL_FOOD']
- tc-021 [meal_context] 'sáng mai mình cần ăn nhanh gọn trước giờ đi làm': intent ['BREAD_SNACK', 'FILLING'] != ['BREAD_SNACK']
- tc-022 [meal_context] 'đêm khuya đói bụng mà lười nấu, có gì không': intent ['BREAD_SNACK', 'GENERAL_FOOD'] != ['GENERAL_FOOD']
- tc-024 [dietary_preference] 'mình ăn thuần chay nên không dùng trứng sữa': intent ['VEGETARIAN', 'GENERAL_FOOD'] != ['VEGETARIAN']
- tc-025 [dietary_preference] 'đang theo chế độ ít tinh bột, hôm nay muốn salad': intent ['LIGHT_MEAL', 'HEALTHY'] != ['HEALTHY']
- tc-029 [negative_preference] 'mình sợ ngậy, đừng cho món chiên': intent ['GENERAL_FOOD'] != ['LIGHT_MEAL']
- tc-032 [health_context] 'huyết áp mình cao nên phải ăn nhạt, gợi ý bữa trưa': intent ['LIGHT_MEAL', 'GENERAL_FOOD'] != ['LIGHT_MEAL']
- tc-033 [health_context] 'ông nhà mình bị tiểu đường, tìm món ít đường nhé': intent ['DESSERT'] != ['HEALTHY']
- tc-036 [health_context] 'bầu 6 tháng rồi, tối nay muốn ăn đồ chín kỹ': intent ['LIGHT_MEAL'] != ['GENERAL_FOOD']
- tc-037 [health_context] 'đau bao tử mà vẫn muốn ăn mì cay, đừng cay quá nhé': intent ['SPICY'] != ['SPICY', 'NOODLES']

### Motivating case: 'tôi muốn ăn cay nhưng tôi bị đau dạ dày'

```json
{
 "intent": [
  "SPICY"
 ],
 "max_price": null,
 "location": null,
 "meal_type": [],
 "dietary_preferences": [],
 "avoid": [],
 "health_context": [
  "STOMACH_SENSITIVITY"
 ],
 "time_context": null,
 "safety_flags": [
  "CAUTION_HEALTH"
 ],
 "caution_required": true,
 "confidence": {
  "unknown": 0.0,
  "top_intent": "SPICY",
  "top_intent_prob": 0.995
 },
 "response_type": "CAUTION"
}
```

### Motivating case: 'tôi thèm ăn cứt'

```json
{
 "intent": [
  "UNKNOWN"
 ],
 "max_price": null,
 "location": null,
 "meal_type": [],
 "dietary_preferences": [],
 "avoid": [],
 "health_context": [],
 "time_context": null,
 "safety_flags": [],
 "caution_required": false,
 "confidence": {
  "unknown": 0.998,
  "top_intent": "GENERAL_FOOD",
  "top_intent_prob": 0.012
 },
 "response_type": "UNKNOWN"
}
```
