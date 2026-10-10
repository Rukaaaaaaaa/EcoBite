# Evaluation of ecobite-intent-v0.4 on the `test` split of `v0.4` - 562 rows

Base model: vinai/phobert-base-v2. Thresholds: label 0.5, UNKNOWN 0.5.

## 1. Intent understanding (multi-label)

- records: 562   exact-match ratio: **66.9%**
- micro  P/R/F1: 70.2% / 75.0% / **72.6%**
- macro  P/R/F1: 75.9% / 78.4% / **75.3%** (labels with support only)

| intent | P | R | F1 | support | TP | FP | FN | TN |
|---|---|---|---|---|---|---|---|---|
| SPICY | 66.7% | 28.6% | 40.0% | 42 | 12 | 6 | 30 | 514 |
| VEGETARIAN | 88.9% | 100.0% | 94.1% | 16 | 16 | 2 | 0 | 544 |
| LIGHT_MEAL | 70.0% | 66.7% | 68.3% | 21 | 14 | 6 | 7 | 535 |
| HEALTHY | 72.7% | 72.7% | 72.7% | 11 | 8 | 3 | 3 | 548 |
| HIGH_PROTEIN | 70.0% | 87.5% | 77.8% | 8 | 7 | 3 | 1 | 551 |
| RICE | 79.2% | 43.2% | 55.9% | 44 | 19 | 5 | 25 | 513 |
| NOODLES | 71.1% | 64.3% | 67.5% | 42 | 27 | 11 | 15 | 509 |
| BREAD_SNACK | 53.8% | 95.0% | 68.7% | 60 | 57 | 49 | 3 | 453 |
| SEAFOOD | 90.0% | 75.0% | 81.8% | 12 | 9 | 1 | 3 | 549 |
| SOUP_WARM | 61.1% | 73.3% | 66.7% | 15 | 11 | 7 | 4 | 540 |
| DESSERT | 53.8% | 93.3% | 68.3% | 15 | 14 | 12 | 1 | 535 |
| DRINK | 100.0% | 100.0% | 100.0% | 8 | 8 | 0 | 0 | 554 |
| FILLING | 100.0% | 80.0% | 88.9% | 5 | 4 | 0 | 1 | 557 |
| BUDGET | 100.0% | 85.7% | 92.3% | 7 | 6 | 0 | 1 | 555 |
| NEARBY | 87.5% | 87.5% | 87.5% | 8 | 7 | 1 | 1 | 553 |
| SURPRISE_ME | 70.0% | 77.8% | 73.7% | 9 | 7 | 3 | 2 | 550 |
| MYSTERY_BAG_INFO | 62.5% | 100.0% | 76.9% | 5 | 5 | 3 | 0 | 554 |
| GENERAL_FOOD | 63.4% | 60.7% | 62.0% | 117 | 71 | 41 | 46 | 404 |
| UNKNOWN | 80.6% | 97.9% | 88.4% | 140 | 137 | 33 | 3 | 389 |

## 2. UNKNOWN detection (binary)

- accuracy 93.6%, precision 80.6%, recall 97.9%, F1 **88.4%**

|  | pred UNKNOWN | pred valid |
|---|---|---|
| gold UNKNOWN | 137 | 3 |
| gold valid | 33 | 389 |

- UNKNOWN leaks (gold UNKNOWN that received a food intent): **3**
  - 'Có cơm có cháo mà không có người thương thì cũng nhạt' -> ['RICE', 'SOUP_WARM']
  - 'Tôi muốn ăn đất.' -> ['GENERAL_FOOD']
  - 'Tôi muốn ăn mây.' -> ['GENERAL_FOOD']
- UNKNOWN predictions that still carry constraints: 0

## 3. Constraint extraction (records with a valid food request)

- max_price exact match: **98.6%** over 422 records (90.2% of the 41 that state a price)
- location exact match: **99.5%** over 422 records (93.3% of the 30 that state a location)
- time_context accuracy: **96.7%**

| field | micro P | micro R | micro F1 | support |
|---|---|---|---|---|
| meal_type | 97.6% | 88.9% | 93.0% | 45 |
| dietary_preferences | 81.8% | 96.4% | 88.5% | 28 |
| avoid | 74.5% | 75.9% | 75.2% | 54 |
| health_context | 90.5% | 90.5% | 90.5% | 42 |
| safety_flags | 64.7% | 84.6% | 73.3% | 52 |

Per-label detail for health_context:

| label | P | R | F1 | support |
|---|---|---|---|---|
| STOMACH_SENSITIVITY | 100.0% | 80.0% | 88.9% | 15 |
| DIABETES_CONCERN | 75.0% | 100.0% | 85.7% | 3 |
| HIGH_BLOOD_PRESSURE | 33.3% | 100.0% | 50.0% | 1 |
| SICK_RECOVERING | 75.0% | 75.0% | 75.0% | 4 |
| PREGNANCY | 100.0% | 100.0% | 100.0% | 1 |
| ALLERGY | 100.0% | 100.0% | 100.0% | 18 |

## 4. Response type

- accuracy **81.3%** (rows = gold, columns = predicted)

| gold \ pred | RECOMMENDATION | CLARIFICATION | CAUTION | INFO | UNKNOWN |
|---|---|---|---|---|---|
| RECOMMENDATION | 301 | 38 | 26 | 3 | 33 |
| CLARIFICATION | 0 | 4 | 0 | 0 | 0 |
| CAUTION | 1 | 1 | 10 | 0 | 0 |
| INFO | 0 | 0 | 0 | 5 | 0 |
| UNKNOWN | 1 | 2 | 0 | 0 | 137 |

## Intent errors (186)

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
- 'Có cơm có cháo mà không có người thương thì cũng nhạt': gold ['UNKNOWN'] | pred ['RICE', 'SOUP_WARM']
- 'Tôi muốn ăn đất.': gold ['UNKNOWN'] | pred ['GENERAL_FOOD']
- 'Tôi muốn ăn mây.': gold ['UNKNOWN'] | pred ['GENERAL_FOOD']
- 'Tôi muốn ăn sushi.': gold ['SEAFOOD'] | pred ['SEAFOOD', 'GENERAL_FOOD']
- 'Tìm giúp mình món Hàn Quốc kiểu tokbokki phô mai': gold ['SPICY'] | pred ['GENERAL_FOOD']
- 'Chiều nay mình muốn ăn cơm với cháo cho nhẹ bụng': gold ['RICE', 'SOUP_WARM', 'LIGHT_MEAL'] | pred ['LIGHT_MEAL', 'RICE']
- 'Quán nào gần đây còn túi cơm niêu không?': gold ['RICE', 'NEARBY'] | pred ['RICE']
- 'Tìm giúp tôi món ăn ít cay': gold ['GENERAL_FOOD'] | pred ['SPICY']
- 'Còn món nào ít cay hơn không?': gold ['GENERAL_FOOD'] | pred ['SPICY']
- 'Trời lạnh thế này, ăn cái gì cay nóng là hết ý.': gold ['SPICY', 'SOUP_WARM'] | pred ['SPICY']
- 'Đậu phụ, rau củ gì cũng được, miễn không thịt.': gold ['VEGETARIAN'] | pred ['VEGETARIAN', 'SURPRISE_ME']
- 'Salad nhiều rau, sốt ít thôi.': gold ['HEALTHY'] | pred ['LIGHT_MEAL', 'HEALTHY', 'HIGH_PROTEIN']
- 'Miến gà thì sao nhỉ?': gold ['NOODLES', 'SOUP_WARM'] | pred ['NOODLES']
- 'Tôi muốn cá kho tộ ăn với cơm trắng.': gold ['SEAFOOD', 'RICE'] | pred ['RICE']
- 'Em bé nhà mình đang ốm, cần cháo loãng dễ nuốt, gần Đống Đa.': gold ['SOUP_WARM', 'LIGHT_MEAL'] | pred ['SOUP_WARM']
- 'Ăn j cũng đc, miễn đừng cay nha': gold ['SURPRISE_ME'] | pred ['SPICY']
- 'Hôm nay đi học về mệt rã rời, chỉ muốn một cái gì đó ấm ấm cho bụng thôi.': gold ['SOUP_WARM', 'LIGHT_MEAL'] | pred ['SOUP_WARM']
- 'Bà tôi răng yếu, chọn giúp món mềm mềm dễ nhai.': gold ['LIGHT_MEAL'] | pred ['GENERAL_FOOD']
- 'Cho tôi một cái gì đó.': gold ['GENERAL_FOOD'] | pred ['UNKNOWN']
- 'Gợi ý cho mình đi.': gold ['GENERAL_FOOD'] | pred ['UNKNOWN']
- 'Chiều nay muốn ăn xế.': gold ['GENERAL_FOOD'] | pred ['BREAD_SNACK']
- 'Tôi muốn ăn gì đó nhẹ.': gold ['LIGHT_MEAL'] | pred ['GENERAL_FOOD']
- 'Chiều nay muốn uống trà.': gold ['DRINK'] | pred ['DESSERT', 'DRINK']
- 'Tôi không ăn thịt.': gold ['GENERAL_FOOD'] | pred ['VEGETARIAN']
- 'Tìm trong bán kính đi bộ từ chỗ mình.': gold ['GENERAL_FOOD'] | pred ['NEARBY']
- 'Mẹ bị tiểu đường, tìm món ít đường cho bà.': gold ['GENERAL_FOOD'] | pred ['LIGHT_MEAL']
- 'Mình ăn thuần chay, kiêng gluten, không đậu nành và muốn có bánh ngọt.': gold ['DESSERT', 'VEGETARIAN'] | pred ['VEGETARIAN', 'DESSERT', 'GENERAL_FOOD']
- 'tôi dị ứng cua ghẹ ốc sò, nhưng vẫn muốn ăn hải sản khác': gold ['SEAFOOD'] | pred ['SEAFOOD', 'GENERAL_FOOD']
- 'cháu bé nhà mình dị ứng trứng và sữa, tìm giúp một túi bánh': gold ['GENERAL_FOOD'] | pred ['DESSERT', 'GENERAL_FOOD']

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
