# v0.3 vs v0.4 - concise comparison (normal test only; the blind set was not used)

"v0.3" is the dataset / policy generation the Lab ran on. The model it used is `ecobite-intent-v0` (trained on v0.1 only, 587 rows). "v0.4" is `ecobite-intent-v0.4`: same PhoBERT-base-v2 architecture and heads, trained on `dataset/processed/v0.4` (2341 train / 512 validation rows from v0.1, v0.2, health, v0.3 and boundary), seed 42, 10 epochs (best = epoch 9), 7092 s on 4 CPU threads. Both are evaluated on the SAME official test split (562 rows = union of the v0.1, v0.2, health and v0.3 test splits) and through the same rule pipeline. Full tables: `model-v0.4-evaluation.md`.

| measure (merged test, 562 rows) | v0.3 model | v0.4 model |
|---|---|---|
| intent exact-match | 52.0% | **66.9%** |
| intent micro-F1 / macro-F1 | 56.1% / 59.3% | **72.6% / 75.3%** |
| UNKNOWN precision / recall | 54.5% / 78.6% | **80.6% / 97.9%** |
| UNKNOWN leaks (gold UNKNOWN, still a food intent) | 30 | **3** |
| meal_type micro-F1 | 84.3% | **93.0%** |
| price / location exact | 98.1% / 97.6% | 98.6% / 99.5% |
| response-type accuracy | 67.4% | **81.3%** |
| original v0.1 test (125 rows): intent micro-F1 | 79.3% | **84.6%** |
| challenge set (55 hand-written cases) | 43 / 55 | 42 / 55 (-1) |
| Lab suites (513 cases, model + rules) | 492 | **500** (keyword baseline: 505) |
| request-class accuracy, v0.2 singles (`run_eval`) | 88.7% | **92.9%** |
| conversations fully correct (test / validation) | 10.5% / 31.6% | **26.3% / 42.1%** |
| food-input test singles (rules dominate) | 88.7% | 88.7% (same) |
| health policy relation accuracy (singles) | 98.4% | 98.4% (same: rules own it) |

Regressions to know (not fixed, not tuned): the challenge set lost one case; four Lab cases the old model passed fail with the new one (`basic_food-006`, `basic_food-008`, `health_context-003`, `health_warning-009`); the health-conversation response type is 87.9% vs 90.9%. The keyword baseline + rules still scores higher on the Lab suites (505) than either model.

Honest reading: the gains are mostly "UNKNOWN versus food" and intent labels on data the new model trained on (same-author sources, same distribution). They say the retraining worked mechanically; they do not say how the system behaves on text it has never seen. That is the blind set.
