# AI Lab - current state (inspected before any change)

Date: 2026-10-07. Scope of this inspection: everything under `ai-assistant/`. Nothing outside it was touched, no model was trained.

## 1. Directory structure (before the Lab work)

```
ai-assistant/
  common/      labels.py (v0.1) · labels_v02.py (extensions) · constraints.py (price/location regex)
               dialogue_state.py (state ops + ask-or-search rule) · conversation.py (replay) · v02_data.py · model.py · rules.py
  dataset/     raw/source/*.txt (hand-written, one line = one example) · build_*.py · schemas/ · processed/{v0.1 files, boundary/, v0.2/}
  training/    config.py · train.py · evaluate.py · validate_*.py · probe_v01_on_boundary.py
  inference/   predict.py (PhoBERT + post-processing -> v0.1 structure) · response_policy.py (controlled texts, OOS escalation)
  models/      ecobite-intent-v0/ (PhoBERT encoder + heads, git-ignored)
  tests/       94 unit tests · test_cases.json (55 v0.1 challenge cases) · blind/ (frozen, never used for training or tuning)
  reports/     evaluation, error analysis v0.1, boundary + v0.2 dataset design/validation
```

## 2. Dataset files

| file | content |
|---|---|
| `dataset/processed/{train,validation,test}.jsonl` | v0.1: 837 single messages, 19 intents (frozen, md5-checked) |
| `dataset/processed/boundary/` | 420 singles + 40 policy-only conversations (OUT_OF_SCOPE / INVALID_FOOD / NO_MATCH) |
| `dataset/processed/v0.2/single*.jsonl` | 1,827 singles: FOOD 1,253 · OOS 473 · INVALID 101; split train 1,235 / val 270 / test 288 / pending 34 |
| `dataset/processed/v0.2/conversations*.jsonl` | 176 conversations (136 with dialogue state, 504 turns) |
| `tests/blind/` | 134 singles + 28 conversations, frozen by checksum |

## 3. Current model

`vinai/phobert-base-v2` + mean pooling + LayerNorm + 7 heads, trained on the **v0.1 train split only** (587 rows). It is the only trained model. It has never seen the boundary or v0.2 data.
It outputs *v0.1 things*: 19 multi-label intents (one of them `UNKNOWN`), meal, diet, avoid, health, safety flags, time. It does **not** output request class (FOOD / INVALID / OUT_OF_SCOPE), OOS subtype, context operation or reference.

## 4. Current labels

* Model heads: see `common/labels.py` (INTENTS 19, MEAL_TYPES 5, DIETARY 6, AVOID 12, HEALTH 6, SAFETY_FLAGS 5, TIME 5).
* Deterministic: `max_price`, `location` (regex / gazetteer).
* Dataset-level (v0.2, no model yet): `request_class`, `subtype`, `scenario`, `expected_action`, dialogue-state ops, action codes.
* `response_policy.decide()` maps request_class -> FOOD_MATCH / NO_MATCH / INVALID_FOOD / OUT_OF_SCOPE with escalating text.

## 5. Current evaluation (v0.1, from `reports/evaluation.md`)

* intent micro-F1 79.3 %, macro-F1 79.7 %; UNKNOWN precision 68 %, recall 94 %.
* max_price 98 % exact on the 107 valid test rows, but only 5 of them state a price (3 hit); location: 3 rows state one.
* 43 / 55 hand-written challenge cases. These 55 were later used for the error analysis, so they are now a regression set, not a blind set.
* No evaluation of: request class, conversation state, context operations, response policy end-to-end, adversarial pass rate. The v0.2 blind set has never been run.

## 6. Known weaknesses

1. Negation becomes an intent ("đừng cay" -> SPICY). HIGH severity (error analysis 10.1).
2. False UNKNOWN comes from the "no intent >= 0.3" fallback rule, not from the UNKNOWN head.
3. The model has no notion of conversation: "Không cay." alone has no meaning to it.
4. Keyword traps ("Tôi đang viết bài về món cơm") are only covered by the new boundary data, which the model has not been trained on.
5. All data is synthetic, written by one author.
6. Product decisions still open (greeting reply, Mystery Bag info in/out of scope, contradictions, "không cay nữa" semantics, ...).

## 7. What can be reused as is

`common/*`, `response_policy.py`, `dialogue_state.py` (state grammar + ask-or-search rule), `constraints.py`, all datasets, validators, the 55 + blind sets, `build_output` post-processing.

## 8. What needs to be reorganised / added

The project is already organised by *pipeline stage* (common / dataset / training / inference / tests / reports). Moving files to the target tree in the brief would break 94 passing tests and the frozen checksums for no benefit, so the structure is **adapted, not replaced**:

| brief | here | action |
|---|---|---|
| `docs/` | new `docs/` | add 4 documents |
| `data/{raw,processed,...}` | `dataset/...` (existing) | keep; mapping documented in README |
| `model/{training,inference}` | `training/`, `inference/` | keep |
| `evaluation/{test-cases,reports,metrics}` | new `evaluation/` (test cases + runner), reports in `reports/evaluation/` | add |
| `lab/{backend,frontend}` | new `lab/` | add |
| `tests/{unit,integration,adversarial,conversations}` | flat `tests/` + `evaluation/test-cases/` (categories) | keep, add pipeline tests |
| missing component | context manager (turn -> state ops) and an end-to-end pipeline | add `inference/context_manager.py`, `inference/scope_rules.py`, `inference/pipeline.py` |
