# Health context / food safety - audit before changes

Date 2026-10-08. Scope: `ai-assistant/` only. Written **before** any file of this task was created or edited. Nothing is retrained.

## 1. What the project already has

| area | what exists | where |
|---|---|---|
| health labels | 6 v0.1 labels: `STOMACH_SENSITIVITY` (đau dạ dày, bụng không ổn, tiêu chảy, đầy hơi), `DIABETES_CONCERN`, `HIGH_BLOOD_PRESSURE`, `SICK_RECOVERING`, `PREGNANCY`, `ALLERGY`. A neural head is tied to this list | `common/labels.py` |
| safety flags | `CAUTION_HEALTH`, `ALLERGY_MENTIONED`, `MEDICAL_ADVICE_REQUEST`, `NON_FOOD_ITEM`, `INAPPROPRIATE` | `common/labels.py`, `predict.build_output` |
| response type | v0.1 `CAUTION` = "any health context present" (`derive_response_type`); the Lab response types do **not** have it (`FOOD_MATCH`, `CLARIFICATION`, ...) | `common/rules.py`, `inference/pipeline.py` |
| avoidance | 12 v0.1 `AVOID` labels + `MEAT` (v0.2) in the dialogue state (`avoid`) and in `search_query` | `common/labels_v02.py`, `common/dialogue_state.py` |
| diet | `VEGETARIAN VEGAN LOW_CARB LOW_SUGAR LOW_OIL HALAL` in state `diet` | `common/labels.py` |
| negation lexicon | `context_manager.negated_avoids` (không / đừng / tránh / kiêng / dị ứng + keyword) | `inference/context_manager.py` |
| medical advice | "uống thuốc gì / chữa thế nào" -> `OUT_OF_SCOPE/MEDICAL_ADVICE` (deterministic) | `inference/scope_rules.py` |
| contradiction | 3 regexes ("chay nhưng có thịt", "cay nhưng không cay", "rẻ nhưng sang") -> CLARIFICATION; state unchanged | `inference/pipeline.py` |
| data | v0.2 singles: **113** with a health label (STOMACH 43, ALLERGY 22, SICK 20, DIABETES 11, BLOOD_PRESSURE 10, PREGNANCY 8), **153** with an avoid label; 13 conversations tagged `health` | `dataset/processed/v0.2/` |
| tests | `evaluation/test-cases/health_context.txt` (14 cases), `tests/test_inference.py`, v0.2 dataset tests | |
| Lab | category mechanism (`evaluation/cases.py` + `/api/run-category`), UI category dropdown, RUN CATEGORY / RUN ALL | `lab/` |
| splits / blind | v0.2 train/validation/test by family; `tests/blind/` frozen (md5) and never read by Lab code | |

## 2. What can be reused

* The dialogue state (`health`, `avoid`, `diet`) and its op grammar: relation can be **recomputed from the state on every turn**, which makes multi-turn work for free.
* `negated_avoids` (extended, see below), the family-split method of `build_v02.py`, the `validate_*` pattern, the case-file format and runner, the Lab category mechanism.
* The v0.1 health labels (kept as they are; the model head stays untouched).

## 3. What is missing

1. **No notion of relation.** Every health mention became `CAUTION`: 105 of the 105 food rows with a health label have `response_type = CAUTION`, so the data teaches "health word => caution". There is no NONE (health unrelated to the request), no WARNING vs AVOID split and no CONFLICT.
2. **No health groups** for dental, throat, spicy sensitivity, non-dietary discomfort (head, back, shoulder...) or "unspecified / not well".
3. **No food characteristics** (soft, hard/crunchy, spicy, sweet, cold, hot, oily, salty, sour, raw). Without them "đau răng + cháo" and "đau răng + cơm" cannot differ.
4. **No hard-constraint kind**: `avoid` mixes "dị ứng tôm", "không ăn hành" and "ăn chay"; nothing says which the backend must filter.
5. **Allergen granularity.** `tôm` is stored as `SEAFOOD` (v0.1 convention), so "thích hải sản nhưng dị ứng tôm" cannot be told from "dị ứng hải sản". No `SHRIMP`, `SHELLFISH`, `FISH`, `CHICKEN`, `SOY`, `TREE_NUT`...
6. **Conflict detection** exists only for three non-allergy phrases; "thích tôm nhưng dị ứng tôm" is silently accepted.
7. **No warning template** and no policy that appends it after the results; the Lab prints nothing about health.
8. **No health-reasoning dataset**, no minimal pairs, no hard negatives that contain health words but ask for something else, no health multi-turn set (REMOVE "thôi bỏ chuyện đau răng đi" is not covered).
9. Weak spots already known: the v0.1 health head scores micro-F1 87 % on the old test split and 89.7 % on the v0.2 test rows (`reports/evaluation/lab-eval-latest.md`), but it has no label for the new groups, so the Lab's health policy cannot rely on it.
10. `ALLERGY_MENTIONED` is a flag only; "bị dị ứng thì sơ cứu thế nào" is a v0.1 row labelled health/UNKNOWN (medical advice) - keep, but it must not be mistaken for a food request.

## 4. Files to add or change (all under `ai-assistant/`)

| file | change |
|---|---|
| `common/health.py` (new) | taxonomy: relations, health groups, food traits, relevance table, avoid hierarchy, display names, **response templates** |
| `common/labels_v02.py` | **additive**: new health labels, new avoid labels (`SHRIMP SHELLFISH FISH CHICKEN SOY TREE_NUT ALCOHOL SALTY SOUR COLD RAW HARD_CRUNCHY`). v0.1 lists are not touched |
| `common/dialogue_state.py` | `VOCAB["health"]` accepts the new health labels (additive) |
| `inference/health_policy.py` (new) | extract health/avoid/preference/traits -> relation -> template |
| `inference/context_manager.py` | finer allergen lexicon; remove-health ops |
| `inference/pipeline.py` | call the health policy, add `health` and `warning_text` to the output, `contract_version` `lab-0.2` |
| `inference/scope_rules.py` | collision fix found while writing ("kem đá" is not a stone) |
| `dataset/raw/source/health_*.txt` (new) | hand-written singles and conversations |
| `dataset/build_health.py`, `training/validate_health.py` (new) | build, family split, dedupe, validation |
| `dataset/processed/health/` (new) | `single*.jsonl`, `conversations*.jsonl`, `manifest.json` |
| `evaluation/test-cases/health_*.txt` (new) | Lab test suites; `evaluation/cases.py` gets keys `rel policy warning hg trait` |
| `evaluation/run_eval.py` | health section (relation accuracy etc.) |
| `lab/backend/server.py`, `lab/frontend/index.html` | group runs (RUN HEALTH TESTS, RUN NONE / WARNING / AVOID / CONFLICT / HARD NEGATIVES) and a health panel |
| `tests/test_health.py` (new) | unit tests; no existing test or checksum is modified |
| `docs/`, `reports/` | spec / contract / guide additions, `health-context-dataset-report.md` |

Compatibility: v0.1 files, `tests/blind/`, `tests/v0_1_checksums.json`, `reports/evaluation.md` are not touched. The v0.2 dataset is not rebuilt.

## 5. Final taxonomy (proposal; every table is data in `common/health.py`)

**Relation** (one value per food turn, recomputed from the state): `NONE`, `WARNING`, `AVOID`, `CONFLICT`, `UNCLEAR`; priority `CONFLICT > AVOID > WARNING > UNCLEAR > NONE`. `AVOID` and `WARNING` can hold together (then both apply, relation reports `AVOID`, `warning` stays true).

| relation | meaning | policy |
|---|---|---|
| `NONE` | health information is present but has no stated link to the requested food (or there is none) | recommend normally, **no** health sentence |
| `WARNING` | the health group is *related to a characteristic* of the requested food (policy table) | recommend as asked, then append the fixed template; never filter, never forbid |
| `AVOID` | explicit allergy / "không ăn" / "tránh" / "kiêng" / diet | **hard constraint** in `search_query.avoid`; the backend must exclude; a warning is not a substitute |
| `CONFLICT` | the user asks for X and also excludes X (or a parent of X) | do **not** search; keep the constraint; one short clarification |
| `UNCLEAR` | a health statement with no policy basis (vague "không khỏe", pregnancy, unlisted conditions) | recommend normally, no health sentence, flag it for review; invent nothing |

**Health groups** (reuse v0.1 labels where the project already has them; add only what the brief needs):
reused `STOMACH_SENSITIVITY` (= the brief's digestive group), `DIABETES_CONCERN`, `HIGH_BLOOD_PRESSURE`, `SICK_RECOVERING`, `PREGNANCY`, `ALLERGY`; new `DENTAL_DISCOMFORT`, `THROAT_DISCOMFORT`, `SPICY_SENSITIVITY`, `GENERAL_HEALTH_CONTEXT` (not well / unlisted condition), `NON_DIETARY_DISCOMFORT` (head, back, shoulder, eyes, sleep...: never related). `DIETARY_RESTRICTION` is **not** a health group: restrictions are already `diet` / `avoid` in the state.

**Food traits** (what the user asked for, neutral): `SPICY SOFT_LIGHT HARD_CRUNCHY SWEET COLD HOT_TEMP OILY SALTY SOUR RAW`.

**Relevance table** (which group is related to which trait - a *relevance* statement, not medical advice, deliberately small): stomach: spicy, oily, sour, cold, soft/light, raw · dental: hard/crunchy, sweet, cold, hot, soft/light · throat: spicy, cold, hot, hard/crunchy, soft/light · spicy sensitivity: spicy · diabetes: sweet · blood pressure: salty · sick/recovering: soft/light, spicy, oily, cold · pregnancy: **none -> UNCLEAR (decided while building: the template "đang bị ..." does not fit)** · general: none (-> UNCLEAR) · non-dietary: none (-> NONE). **Anything not in the table is NONE or UNCLEAR, never WARNING.** The table needs your review before it is final.

**Template** (the only health sentence; fixed): `Vì bạn đang bị {health_context}, bạn có thể cân nhắc những món mình vừa gửi bên trên nhé.` Display names are fixed per group (`đau răng`, `đau họng`, `vấn đề về tiêu hóa`, ...). Pregnancy and "not well" have none because the sentence does not fit them (-> UNCLEAR).

**Avoid items** extend the v0.1 list with finer allergen/trait labels and a parent map (`SHRIMP, SHELLFISH, FISH -> SEAFOOD`; `BEEF, PORK, CHICKEN -> MEAT`). Narrowing is not a conflict (`SEAFOOD` wanted, `SHRIMP` avoided); widening is (`SHRIMP` wanted, `SEAFOOD` avoided; `CHICKEN` wanted, vegetarian).

## 6. Risks to keep in mind

* The extractor and the dataset are written by the same author in the same session. Gold labels are hand-written **before** the extractor, the table is the spec, rules are tuned on train/validation only, and test numbers are reported once; they are still not independent evidence.
* The relevance table is a product decision, not medicine. It is limited to obvious texture / temperature / taste traits and must be approved before the model is retrained on it.
