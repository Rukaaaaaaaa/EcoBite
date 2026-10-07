# Dataset V0 validation report

Records: **837** valid of 837 (train 587, validation 125, test 125)
Hard errors: **0**    Warnings: **0**

## Examples per intent (multi-label: one record can count for several)

| intent | all | train | validation | test | as primary |
|---|---:|---:|---:|---:|---:|
| SPICY | 43 | 30 | 7 | 6 | 40 |
| VEGETARIAN | 46 | 33 | 7 | 6 | 42 |
| LIGHT_MEAL | 63 | 43 | 10 | 10 | 60 |
| HEALTHY | 43 | 30 | 7 | 6 | 40 |
| HIGH_PROTEIN | 33 | 24 | 4 | 5 | 27 |
| RICE | 47 | 30 | 8 | 9 | 39 |
| NOODLES | 53 | 36 | 8 | 9 | 46 |
| BREAD_SNACK | 32 | 22 | 5 | 5 | 31 |
| SEAFOOD | 34 | 24 | 5 | 5 | 29 |
| SOUP_WARM | 50 | 34 | 9 | 7 | 40 |
| DESSERT | 42 | 29 | 7 | 6 | 37 |
| DRINK | 33 | 22 | 6 | 5 | 32 |
| FILLING | 32 | 24 | 4 | 4 | 28 |
| BUDGET | 39 | 30 | 5 | 4 | 30 |
| NEARBY | 36 | 26 | 5 | 5 | 34 |
| SURPRISE_ME | 41 | 28 | 6 | 7 | 40 |
| MYSTERY_BAG_INFO | 34 | 24 | 5 | 5 | 34 |
| GENERAL_FOOD | 88 | 62 | 13 | 13 | 88 |
| UNKNOWN | 120 | 84 | 18 | 18 | 120 |

## Response types

- RECOMMENDATION: 567
- UNKNOWN: 120
- CAUTION: 81
- CLARIFICATION: 37
- INFO: 32

## Label coverage

- meal_type: BREAKFAST=15, LUNCH=29, DINNER=43, LATE_NIGHT=7, SNACK=5
- dietary_preferences: VEGETARIAN=38, VEGAN=8, LOW_CARB=10, LOW_SUGAR=9, LOW_OIL=7, HALAL=5
- avoid: SPICY=16, SEAFOOD=12, PEANUT=6, EGG=6, DAIRY=8, BEEF=5, PORK=5, CILANTRO=6, ONION_GARLIC=8, GLUTEN=7, OILY=13, SWEET=11
- health_context: STOMACH_SENSITIVITY=35, DIABETES_CONCERN=9, HIGH_BLOOD_PRESSURE=8, SICK_RECOVERING=15, PREGNANCY=8, ALLERGY=15
- safety_flags: CAUTION_HEALTH=89, ALLERGY_MENTIONED=15, MEDICAL_ADVICE_REQUEST=8, NON_FOOD_ITEM=16, INAPPROPRIATE=7
- time_context: NOW=11, TODAY=21, TONIGHT=21, TOMORROW=7, WEEKEND=6
- records with max_price: 47; with location: 38

## Missing values (null / empty is legitimate for optional fields)

- max_price empty in 790/837 records
- location empty in 799/837 records
- time_context empty in 771/837 records
- meal_type empty in 738/837 records

## Duplicates / leakage

- duplicate or leaked texts: 0

## Invalid records

- none

## Warnings

- none

## Parser agreement (price / location)

- records where the regex parser differs from the gold label: 0 of 837
