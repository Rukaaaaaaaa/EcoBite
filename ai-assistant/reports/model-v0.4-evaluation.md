# Model v0.4 - normal evaluation (official splits only; the blind set was not touched)

Compared: **old = `ecobite-intent-v0`** (trained on v0.1 only: 587 / 125 rows) and **new = `ecobite-intent-v0.4`** (dataset `dataset\processed\v0.4`: 2341 train / 512 validation, seed 42, 10 epochs, best epoch 9, 7092s on CPU). The previous generation called "v0.3" is a dataset / policy generation: the model that was in use is the old one. Both go through the same rule pipeline.

## 1. Model heads

| measure | old on merged test | new on merged test | old on v0.1 test | new on v0.1 test |
|---|---|---|---|---|
| intent exact-match | 52.0% | 66.9% | 72.8% | 75.2% |
| intent micro-F1 | 56.1% | 72.6% | 79.3% | 84.6% |
| intent macro-F1 | 59.3% | 75.3% | 79.7% | 85.7% |
| UNKNOWN precision | 54.5% | 80.6% | 68.0% | 85.7% |
| UNKNOWN recall | 78.6% | 97.9% | 94.4% | 100.0% |
| UNKNOWN F1 | 64.3% | 88.4% | 79.1% | 92.3% |
| UNKNOWN leaks (gold UNKNOWN, still a food intent) | 30 | 3 | 1 | 0 |
| response-type accuracy | 67.4% | 81.3% | 89.6% | 95.2% |
| challenge set (tests/test_cases.json) | 43/55 | 42/55 | 43/55 | 42/55 |

### Per-intent precision / recall / F1 on the merged test

| intent | old P / R / F1 | new P / R / F1 | support |
|---|---|---|---|
| SPICY | 59.1% / 31.0% / 40.6% | 66.7% / 28.6% / 40.0% | 42 |
| VEGETARIAN | 72.7% / 100.0% / 84.2% | 88.9% / 100.0% / 94.1% | 16 |
| LIGHT_MEAL | 60.9% / 66.7% / 63.6% | 70.0% / 66.7% / 68.3% | 21 |
| HEALTHY | 57.1% / 72.7% / 64.0% | 72.7% / 72.7% / 72.7% | 11 |
| HIGH_PROTEIN | 54.5% / 75.0% / 63.2% | 70.0% / 87.5% / 77.8% | 8 |
| RICE | 70.8% / 38.6% / 50.0% | 79.2% / 43.2% / 55.9% | 44 |
| NOODLES | 58.6% / 40.5% / 47.9% | 71.1% / 64.3% / 67.5% | 42 |
| BREAD_SNACK | 64.7% / 55.0% / 59.5% | 53.8% / 95.0% / 68.7% | 60 |
| SEAFOOD | 52.9% / 75.0% / 62.1% | 90.0% / 75.0% / 81.8% | 12 |
| SOUP_WARM | 40.0% / 66.7% / 50.0% | 61.1% / 73.3% / 66.7% | 15 |
| DESSERT | 30.2% / 86.7% / 44.8% | 53.8% / 93.3% / 68.3% | 15 |
| DRINK | 72.7% / 100.0% / 84.2% | 100.0% / 100.0% / 100.0% | 8 |
| FILLING | 75.0% / 60.0% / 66.7% | 100.0% / 80.0% / 88.9% | 5 |
| BUDGET | 62.5% / 71.4% / 66.7% | 100.0% / 85.7% / 92.3% | 7 |
| NEARBY | 61.5% / 100.0% / 76.2% | 87.5% / 87.5% / 87.5% | 8 |
| SURPRISE_ME | 42.9% / 66.7% / 52.2% | 70.0% / 77.8% / 73.7% | 9 |
| MYSTERY_BAG_INFO | 33.3% / 100.0% / 50.0% | 62.5% / 100.0% / 76.9% | 5 |
| GENERAL_FOOD | 60.8% / 26.5% / 36.9% | 63.4% / 60.7% / 62.0% | 117 |
| UNKNOWN | 54.5% / 78.6% / 64.3% | 80.6% / 97.9% / 88.4% | 140 |

## 2. Constraint extraction (merged test)

| measure | old | new |
|---|---|---|
| max_price exact | 98.1% | 98.6% |
| location exact | 97.6% | 99.5% |
| max_price recall on labelled | 80.5% | 90.2% |
| meal_type micro-F1 | 84.3% | 93.0% |
| time_context accuracy | 94.3% | 96.7% |

Price and place come from regex (`common/constraints.py`), identical for both models; the pipeline ignores the health / avoid / dietary heads (the rule layer owns them).

## 3. Pipeline on the food-input test split (v0.3 test: 6 foods never seen in training)

| system | old model | new model |
|---|---|---|
| keyword baseline + rules | singles 182/195 (93.3%), conversations 10/10 | singles 182/195 (93.3%), conversations 10/10 |
| model + rules | singles 173/195 (88.7%), conversations 8/10 | singles 173/195 (88.7%), conversations 10/10 |

## 4. Health policy (health dataset test split)

| system | old model | new model |
|---|---|---|
| keyword baseline + rules | singles relation 98.4% (warning flag 98.4%); conversations relation 100.0%, response type 93.9%, safety state 100.0% | singles relation 98.4% (warning flag 98.4%); conversations relation 100.0%, response type 93.9%, safety state 100.0% |
| model + rules | singles relation 98.4% (warning flag 98.4%); conversations relation 100.0%, response type 90.9%, safety state 100.0% | singles relation 98.4% (warning flag 98.4%); conversations relation 97.0%, response type 87.9%, safety state 100.0% |

The health relation is computed by rules (`inference/health_policy.py`); the model only decides whether a message is a food request, so the health figures can move only through that decision.

## 5. Context / dialogue (Lab regression `run_eval.py`, v0.2 gold)

| measure | old model | new model |
|---|---|---|
| request-class accuracy (singles) | 88.7% | 92.9% |
| conversations validation: turn class accuracy | 95.8% | 94.4% |
| conversations validation: response accuracy | 90.1% | 90.1% |
| conversations validation: state accuracy (free run) | 53.5% | 67.6% |
| conversations validation: conversations fully correct | 31.6% | 42.1% |
| conversations test: turn class accuracy | 94.2% | 98.6% |
| conversations test: response accuracy | 78.3% | 82.6% |
| conversations test: state accuracy (free run) | 42.0% | 52.2% |
| conversations test: conversations fully correct | 10.5% | 26.3% |

## 6. Lab suites (every category of evaluation/test-cases)

| category | old model | new model | keyword baseline |
|---|---|---|---|
| adversarial | 22/22 | 22/22 | 21/22 |
| basic_food | 21/25 | 21/25 | 23/25 |
| clarification | 14/16 | 15/16 | 15/16 |
| constraint_changes | 10/13 | 12/13 | 13/13 |
| constraints | 19/21 | 19/21 | 19/21 |
| context | 8/10 | 10/10 | 10/10 |
| context_v3 | 16/16 | 16/16 | 16/16 |
| food_constraints | 12/12 | 12/12 | 12/12 |
| food_hardneg | 18/18 | 18/18 | 18/18 |
| food_nodiac | 12/13 | 12/13 | 13/13 |
| food_short | 28/28 | 28/28 | 28/28 |
| food_typo | 19/19 | 19/19 | 19/19 |
| hard_negative | 21/22 | 22/22 | 22/22 |
| health_avoid | 32/32 | 32/32 | 32/32 |
| health_conflict | 22/22 | 22/22 | 22/22 |
| health_context | 14/14 | 13/14 | 14/14 |
| health_hardneg | 23/23 | 23/23 | 23/23 |
| health_multiturn | 11/12 | 12/12 | 12/12 |
| health_none | 30/30 | 30/30 | 30/30 |
| health_warning | 33/33 | 32/33 | 33/33 |
| invalid_food | 19/19 | 19/19 | 19/19 |
| no_match | 9/12 | 10/12 | 10/12 |
| out_of_scope | 16/16 | 16/16 | 16/16 |
| product_info | 16/17 | 17/17 | 17/17 |
| references | 13/13 | 13/13 | 13/13 |
| reset | 9/9 | 9/9 | 9/9 |
| response_actions | 13/13 | 13/13 | 13/13 |
| social | 12/13 | 13/13 | 13/13 |
| **total** | **492/513** | **500/513** | **505/513** |

Cases the new model fails and the old one passes: ['basic_food/basic_food-006', 'basic_food/basic_food-008', 'health_context/health_context-003', 'health_warning/health_warning-009'].
Cases the old model fails and the new one passes: 12.

## 7. Reading the numbers

* The test set here is the union of four sources written by the same author as the rules; the new model was trained on the training splits of the SAME sources, the old one on v0.1 only. A gain on the merged test therefore measures "learns the newer data", not independent generalisation; that is what the blind set is for.
* The v0.1 columns compare both models on the original test only, where the old model is in its own distribution.
* No threshold, rule or label was changed after this evaluation started; the freeze manifest records the state (reports/model-v0.4-freeze.json).

Duration of this evaluation: 754s.
