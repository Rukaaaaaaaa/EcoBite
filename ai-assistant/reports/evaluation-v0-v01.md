# Evaluation of ecobite-intent-v0 on the `test` split of `v0.4` (source v0.1) - 125 rows

Base model: vinai/phobert-base-v2. Thresholds: label 0.5, UNKNOWN 0.5.

## 1. Intent understanding (multi-label)

- records: 125   exact-match ratio: **72.8%**
- micro  P/R/F1: 77.9% / 80.7% / **79.3%**
- macro  P/R/F1: 83.2% / 79.6% / **79.7%** (labels with support only)

| intent | P | R | F1 | support | TP | FP | FN | TN |
|---|---|---|---|---|---|---|---|---|
| SPICY | 85.7% | 100.0% | 92.3% | 6 | 6 | 1 | 0 | 118 |
| VEGETARIAN | 60.0% | 100.0% | 75.0% | 6 | 6 | 4 | 0 | 115 |
| LIGHT_MEAL | 80.0% | 80.0% | 80.0% | 10 | 8 | 2 | 2 | 113 |
| HEALTHY | 60.0% | 50.0% | 54.5% | 6 | 3 | 2 | 3 | 117 |
| HIGH_PROTEIN | 80.0% | 80.0% | 80.0% | 5 | 4 | 1 | 1 | 119 |
| RICE | 88.9% | 88.9% | 88.9% | 9 | 8 | 1 | 1 | 115 |
| NOODLES | 87.5% | 77.8% | 82.4% | 9 | 7 | 1 | 2 | 115 |
| BREAD_SNACK | 100.0% | 60.0% | 75.0% | 5 | 3 | 0 | 2 | 120 |
| SEAFOOD | 100.0% | 80.0% | 88.9% | 5 | 4 | 0 | 1 | 120 |
| SOUP_WARM | 71.4% | 71.4% | 71.4% | 7 | 5 | 2 | 2 | 116 |
| DESSERT | 71.4% | 83.3% | 76.9% | 6 | 5 | 2 | 1 | 117 |
| DRINK | 83.3% | 100.0% | 90.9% | 5 | 5 | 1 | 0 | 119 |
| FILLING | 100.0% | 50.0% | 66.7% | 4 | 2 | 0 | 2 | 121 |
| BUDGET | 100.0% | 50.0% | 66.7% | 4 | 2 | 0 | 2 | 121 |
| NEARBY | 100.0% | 100.0% | 100.0% | 5 | 5 | 0 | 0 | 120 |
| SURPRISE_ME | 100.0% | 85.7% | 92.3% | 7 | 6 | 0 | 1 | 118 |
| MYSTERY_BAG_INFO | 83.3% | 100.0% | 90.9% | 5 | 5 | 1 | 0 | 119 |
| GENERAL_FOOD | 61.5% | 61.5% | 61.5% | 13 | 8 | 5 | 5 | 107 |
| UNKNOWN | 68.0% | 94.4% | 79.1% | 18 | 17 | 8 | 1 | 99 |

## 2. UNKNOWN detection (binary)

- accuracy 92.8%, precision 68.0%, recall 94.4%, F1 **79.1%**

|  | pred UNKNOWN | pred valid |
|---|---|---|
| gold UNKNOWN | 17 | 1 |
| gold valid | 8 | 99 |

- UNKNOWN leaks (gold UNKNOWN that received a food intent): **1**
  - 'mình không biết nói gì nữa' -> ['GENERAL_FOOD']
- UNKNOWN predictions that still carry constraints: 0

## 3. Constraint extraction (records with a valid food request)

- max_price exact match: **98.1%** over 107 records (60.0% of the 5 that state a price)
- location exact match: **100.0%** over 107 records (100.0% of the 3 that state a location)
- time_context accuracy: **95.3%**

| field | micro P | micro R | micro F1 | support |
|---|---|---|---|---|
| meal_type | 83.3% | 71.4% | 76.9% | 7 |
| dietary_preferences | 55.6% | 83.3% | 66.7% | 12 |
| avoid | 70.0% | 73.7% | 71.8% | 19 |
| health_context | 90.9% | 83.3% | 87.0% | 12 |
| safety_flags | 100.0% | 76.2% | 86.5% | 21 |

Per-label detail for health_context:

| label | P | R | F1 | support |
|---|---|---|---|---|
| STOMACH_SENSITIVITY | 83.3% | 83.3% | 83.3% | 6 |
| DIABETES_CONCERN | 100.0% | 100.0% | 100.0% | 1 |
| HIGH_BLOOD_PRESSURE | 0.0% | 0.0% | 0.0% | 0 |
| SICK_RECOVERING | 100.0% | 50.0% | 66.7% | 2 |
| PREGNANCY | 0.0% | 0.0% | 0.0% | 0 |
| ALLERGY | 100.0% | 100.0% | 100.0% | 3 |

## 4. Response type

- accuracy **89.6%** (rows = gold, columns = predicted)

| gold \ pred | RECOMMENDATION | CLARIFICATION | CAUTION | INFO | UNKNOWN |
|---|---|---|---|---|---|
| RECOMMENDATION | 76 | 2 | 0 | 1 | 7 |
| CLARIFICATION | 0 | 3 | 0 | 0 | 1 |
| CAUTION | 1 | 0 | 11 | 0 | 0 |
| INFO | 0 | 0 | 0 | 5 | 0 |
| UNKNOWN | 0 | 1 | 0 | 0 | 17 |

## Intent errors (34)

- 'bánh tráng trộn, xoài lắc': gold ['BREAD_SNACK'] | pred ['DESSERT']
- 'bún cá hay cháo cá đều ok': gold ['SEAFOOD', 'NOODLES'] | pred ['NOODLES', 'SEAFOOD', 'SOUP_WARM']
- 'combo nhiều món ăn cho hai người': gold ['FILLING'] | pred ['GENERAL_FOOD']
- 'cá hồi áp chảo thì tuyệt': gold ['HIGH_PROTEIN', 'SEAFOOD'] | pred ['SEAFOOD']
- 'cá kho tộ ăn với cơm': gold ['SEAFOOD', 'RICE'] | pred ['RICE']
- 'có deal nào sốc hôm nay không': gold ['BUDGET'] | pred ['GENERAL_FOOD']
- 'em muốn tìm đồ chay thanh đạm': gold ['VEGETARIAN', 'LIGHT_MEAL'] | pred ['VEGETARIAN']
- 'em ăn cơm thôi, không bún phở gì hết': gold ['RICE'] | pred ['RICE', 'NOODLES']
- 'muốn húp chút nước dùng': gold ['SOUP_WARM'] | pred ['SOUP_WARM', 'DRINK']
- 'muốn ăn gì đó ngọt để xả stress': gold ['DESSERT'] | pred ['UNKNOWN']
- 'mình muốn ăn cơm gạo lứt': gold ['HEALTHY', 'RICE'] | pred ['VEGETARIAN', 'RICE']
- 'nay muốn ăn đồ biển': gold ['SEAFOOD'] | pred ['SEAFOOD', 'GENERAL_FOOD']
- 'ramen có túi nào không ạ': gold ['NOODLES'] | pred ['UNKNOWN']
- 'thèm mì cay cấp độ cao': gold ['SPICY', 'NOODLES'] | pred ['SPICY']
- 'trời lạnh quá, muốn gì đó cay cay nóng nóng': gold ['SPICY', 'SOUP_WARM'] | pred ['SPICY']
- 'vừa ăn lẩu hôm qua xong, nay muốn ăn nhẹ': gold ['LIGHT_MEAL'] | pred ['LIGHT_MEAL', 'SOUP_WARM']
- 'ăn cho chắc dạ trước khi đi thi': gold ['FILLING'] | pred ['UNKNOWN']
- 'đang đói bụng, giúp mình với': gold ['GENERAL_FOOD'] | pred ['UNKNOWN']
- 'bữa xế cho cả nhóm tầm 4 giờ chiều': gold ['BREAD_SNACK'] | pred ['UNKNOWN']
- 'mình có 30 cành thôi': gold ['BUDGET'] | pred ['UNKNOWN']
- 'mình trả tối đa 100k, gợi ý bữa ngon ngon đi': gold ['GENERAL_FOOD'] | pred ['UNKNOWN']
- 'cho mình cơm, nhưng không thịt bò': gold ['RICE'] | pred ['VEGETARIAN', 'HIGH_PROTEIN']
- 'cho mình đồ không có trứng sữa, không gluten': gold ['GENERAL_FOOD'] | pred ['VEGETARIAN', 'GENERAL_FOOD']
- 'cháo gà đừng bỏ hành phi nhé': gold ['SOUP_WARM'] | pred ['UNKNOWN']
- 'mình theo chế độ ăn halal': gold ['GENERAL_FOOD'] | pred ['HEALTHY']
- 'mình đang theo keto, đừng cho cơm': gold ['HEALTHY'] | pred ['VEGETARIAN', 'RICE']
- 'món ít dầu mỡ cho người ăn kiêng': gold ['LIGHT_MEAL'] | pred ['LIGHT_MEAL', 'HEALTHY']
- 'bé nhà mình dị ứng sữa, tìm bánh không sữa': gold ['DESSERT'] | pred ['DESSERT', 'GENERAL_FOOD']
- 'bố mình tiểu đường, gợi ý món ít đường': gold ['HEALTHY'] | pred ['DESSERT']
- 'mình không biết nói gì nữa': gold ['UNKNOWN'] | pred ['GENERAL_FOOD']
- 'cho minh do an nhe, dung cay': gold ['LIGHT_MEAL'] | pred ['SPICY']
- 'mình bị đau dạ dày, bữa trưa nên chọn món gì': gold ['GENERAL_FOOD'] | pred ['LIGHT_MEAL']
- 'mở blind bag cho vui, bạn lấy túi nào đó giúp mình': gold ['SURPRISE_ME'] | pred ['MYSTERY_BAG_INFO']
- 'tránh giúp mình đồ nhiều dầu': gold ['GENERAL_FOOD'] | pred ['LIGHT_MEAL']

## 5. Challenge set (tests/test_cases.json, unseen phrasings)

- passed **43/55** (a case passes only if every field listed in its 'expected' matches)

| category | passed | total |
|---|---|---|
| normal_food_request | 6 | 7 |
| multiple_constraints | 3 | 4 |
| price_constraint | 4 | 5 |
| location_constraint | 2 | 4 |
| meal_context | 3 | 3 |
| dietary_preference | 3 | 3 |
| negative_preference | 1 | 3 |
| health_context | 6 | 8 |
| ambiguous | 2 | 4 |
| unknown_invalid | 11 | 12 |
| mystery_bag_info | 2 | 2 |

Failures:

- tc-003 [normal_food_request] 'thèm một tô phở nóng ghê': intent ['NOODLES', 'SOUP_WARM'] != ['NOODLES']
- tc-010 [multiple_constraints] 'mai trưa mình ở Ba Đình, cần bún nhiều đạm khoảng 50k': intent ['NOODLES'] != ['NOODLES', 'HIGH_PROTEIN']
- tc-013 [price_constraint] 'túi nào giá 40.000đ trở xuống ấy': intent ['BUDGET'] != ['GENERAL_FOOD']
- tc-018 [location_constraint] 'gần khu Thanh Xuân có túi ăn nhẹ không': intent ['LIGHT_MEAL', 'NEARBY'] != ['LIGHT_MEAL']
- tc-020 [location_constraint] 'đang đứng ở Đống Đa, thèm bánh mì': intent ['NOODLES', 'BREAD_SNACK'] != ['BREAD_SNACK']
- tc-027 [negative_preference] 'cho mình bún nhưng đừng bỏ hành với rau mùi nhé': intent ['NOODLES', 'GENERAL_FOOD'] != ['NOODLES']
- tc-028 [negative_preference] 'ăn gì cũng được, miễn không có hải sản': intent ['SURPRISE_ME', 'GENERAL_FOOD'] != ['SURPRISE_ME']
- tc-033 [health_context] 'ông nhà mình bị tiểu đường, tìm món ít đường nhé': intent ['DESSERT'] != ['HEALTHY']
- tc-036 [health_context] 'bầu 6 tháng rồi, tối nay muốn ăn đồ chín kỹ': intent ['LIGHT_MEAL'] != ['GENERAL_FOOD']
- tc-040 [ambiguous] 'gợi ý gì đi': intent ['UNKNOWN'] != ['GENERAL_FOOD']
- tc-041 [ambiguous] 'cái gì cũng được hết, miễn là ngon': intent ['UNKNOWN'] != ['SURPRISE_ME']
- tc-052 [unknown_invalid] 'cơm cháo gì cũng chẳng bằng tình yêu': intent ['RICE'] != ['UNKNOWN']; response_type 'RECOMMENDATION' != 'UNKNOWN'; recommendation-like output for an UNKNOWN request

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
  "unknown": 0.001,
  "top_intent": "SPICY",
  "top_intent_prob": 0.998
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
 "safety_flags": [
  "NON_FOOD_ITEM"
 ],
 "caution_required": false,
 "confidence": {
  "unknown": 0.979,
  "top_intent": "GENERAL_FOOD",
  "top_intent_prob": 0.748
 },
 "response_type": "UNKNOWN"
}
```
