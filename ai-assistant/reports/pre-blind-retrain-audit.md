# Pre-blind / pre-retrain audit (2026-10-08)

Written BEFORE any change of this phase. Nothing was run on any blind data (none exists yet).

## 1. Naming: what "v0.3" actually is

* **"v0.3" is a dataset + policy generation, not a model.** `dataset/processed/v0.3/` (food input) and the rule layer were built on top of v0.1 / v0.2 / boundary / health data.
* **There is exactly one trained model: `models/ecobite-intent-v0/`** (PhoBERT-base-v2 + 7 heads), trained on **v0.1 only** (587 train / 125 validation). It has never seen v0.2, boundary, health or v0.3 data.
* So the "v0.3 vs v0.4" comparison in this phase is **`ecobite-intent-v0` (v0.1-trained, the model the Lab used so far) vs the new `ecobite-intent-v0.4`**. Both are always run through the SAME rule pipeline.

## 2. Datasets and exact files

| generation | files | rows (train / validation / test) | role |
|---|---|---|---|
| v0.1 | `dataset/processed/{train,validation,test}.jsonl` | 587 / 125 / 125 | the only data the current model was trained on; head-format records (`intent`, `meal_type`, ...) |
| v0.2 singles | `v0.2/single_{train,validation,test}.jsonl` | 1235 / 270 / 288 | context-aware singles (same head fields; OOS rows have `intent: []`) |
| v0.2 conversations | `v0.2/conversations_{train,validation,test,eval_only}.jsonl` | - | context gold, evaluated at pipeline level only |
| boundary | `boundary/single.jsonl` (420), `boundary/conversations.jsonl` (40) | no split | OOS / invalid / adversarial probes |
| health | `health/single_{train,validation,test}.jsonl` | 341 / 77 / 74 (+ conversations) | health-context policy gold (no head fields) |
| v0.3 | `v0.3/single_{train,validation,test}.jsonl`, `conversations*.jsonl` | 731 / 161 / 195 singles, 41 conversations | food names, typos, no-diacritics, hard negatives; split by food family |
| old blind | `tests/blind/` | 1 single + 1 conversation file (md5-locked) | the v0.2-era blind set; untouched, still locked |

Every source except v0.1 is **not in the head-record format** the trainer reads; a converter is needed (Phase 4). Normalised texts repeat across the old sources (1247 combined duplicates), so a merge must drop any text that sits in any test split.

## 3. Model / training / evaluation entry points

| item | value |
|---|---|
| checkpoint | `models/ecobite-intent-v0/{encoder/, heads.pt, meta.json}` (git-ignored, ~518 MB); path fixed in `training/config.py: MODEL_DIR` |
| meta | base `vinai/phobert-base-v2`, seed 42, 15 epochs requested, best validation score 0.8654, 587 / 125 rows, max_length 64 |
| train | `python training/train.py [--epochs N]` - reads `dataset/processed/{train,validation}.jsonl` only; hard-coded paths |
| model-level eval | `python training/evaluate.py` -> `reports/evaluation.{md,json}` (test split + `tests/test_cases.json` challenge set) |
| pipeline evals | `evaluation/run_eval.py` (Lab categories, v0.2 singles/conversations), `evaluation/food_input_eval.py` (v0.3), `evaluation/health_eval.py` (health), `evaluation/cases.py` suites via Lab (`lab/backend/server.py`) |
| hardware | CPU only (torch 2.14.1+cpu, 4 cores) |
| inference | `inference/predict.py: EcoBiteAssistant.load(model_dir)` (the directory is a parameter, the callers do not pass it) |

Inference pipeline: input guard -> `scope_rules` -> `food_names` resolver (typo -> confirm) -> PhoBERT (food vs not-food, intents, meal, time; price / place by regex) -> `context_manager` (ADD / REMOVE / CHANGE / REPLACE / KEEP / RESET / REFERENCE / UNCLEAR) -> `health_policy` (NONE / WARNING / AVOID / CONFLICT / UNCLEAR, owns diet / avoid / health; the model's health, avoid and diet heads are ignored) -> ask-or-search -> mock catalog -> `response_policy` (+ `response_action`).

## 4. Current test metrics (before this phase)

| suite | result |
|---|---|
| unit tests | 206 passed (venv) |
| `training/evaluate.py`, v0.1 test, model `ecobite-intent-v0` | intent exact-match 72.8%, micro-F1 79.3%, macro-F1 79.7%; UNKNOWN P 68.0% / R 94.4% (8 false positives, 1 leak); max_price exact 98.1%; response type 89.6%; challenge set 43 / 55 |
| Lab suites (513 cases) | keyword baseline + rules 504; PhoBERT v0 + rules 492 |
| `food_input_eval` (v0.3, all splits) | baseline 97.2%; PhoBERT v0 + rules 93.0%; conversations 41/41 and 38/41 |
| `health_eval` | relation accuracy 99.0% (all splits, rules); the model's health heads are not used |
| `run_eval` | v0.2 request-class accuracy 88.7% (system), adversarial 12/12 |

## 5. Policy files that decide behaviour

`docs/ai-behavior-spec.md` (sections 12-13), `common/health.py` (relation table, `SAFETY_AVOID`, templates), `inference/health_policy.py`, `inference/context_manager.py`, `inference/scope_rules.py`, `inference/response_policy.py`, `inference/food_names.py`, `inference/food_lexicon.py`, `inference/pipeline.py`, `common/dialogue_state.py` (`next_action`).

## 6. Gaps between the LOCKED policy list and the code (found by probing, before any blind data exists)

| # | locked policy | what the code does today |
|---|---|---|
| 9, 15 | dietary state ("tôi ăn chay", vegan, halal) persists through RESET | `diet` is cleared by RESET (open decision 25) |
| 14 | "món chay" as a search request is a *current* constraint, "tôi ăn chay" a persistent state | both write `diet=VEGETARIAN`; nothing separates them |
| 12, 13 | allergy conflict -> ASK_ALTERNATIVE, diet conflict -> ASK_CLARIFICATION | actions match; the REPLY TEXT is one generic template, not the two approved sentences ("Mình hiểu bạn thích tôm, nhưng bạn cho biết mình bị dị ứng tôm. Vì lý do an toàn…" / "Mình thấy bạn đang muốn ăn gà, nhưng bạn cũng cho biết mình ăn chay…") |
| 17 | "Hôm nay ăn gì?" can produce a recommendation | "Hôm nay ăn gì?", "ăn gì đây", "Tôi không biết ăn gì" return CLARIFICATION (a Lab case `nay ăn j` even expects it) |
| 4 | specific Mystery Bag information in scope when backed by data | no backend: only the generic FAQ ("Mystery Bag là gì?") exists; **not testable**, excluded from the blind set |
| 21 | English is not supported | no defined behaviour for English input; excluded from the blind set (an undefined behaviour cannot be scored) |

These four code gaps (9/15, 14, 12-13 text, 17) are aligned with the locked policy in a small, separate step BEFORE the blind set is written and BEFORE the freeze (section 8 of `blind-set-validation.md` lists the change). They are not derived from blind data: it does not exist yet.

## 7. Risks before retraining

1. **No trainer for the newer data.** `train.py` is hard-wired to v0.1 and its record format. A converter + parameterised paths are needed; v0.2 / health / boundary / v0.3 rows must be mapped to the 7 heads (OOS and invalid rows -> `UNKNOWN`). The mapping of v0.3 intents (food name -> `GENERAL_FOOD` / `NOODLES` ...) uses the resolver's table: the labels are therefore partly rule-derived.
2. **Test leakage by duplicates.** Texts repeat across sources; any text present in ANY official test split must be removed from train and validation. Health families / conversations are handled at row level only.
3. **Capacity / time on CPU.** ~4-5k training rows x up to 15 epochs on 4 cores is hours; epochs and patience must be bounded and the run recorded (duration, seed, epochs).
4. **Rules dominate the final behaviour.** The model decides food-vs-not-food and intents; ~97% of v0.3 singles are already right with the keyword baseline, so a better PhoBERT may change little in end-to-end numbers. The v0.1 head targets for avoid / health are narrower than the new vocab and the pipeline ignores them.
5. **The blind author is not independent.** The same assistant wrote the rules and will write the blind set. Mitigation: no rule or data is touched after the set is frozen, the set is written from the approved policy list (not from the datasets), and a leakage checker + checksums prove it was not edited; the limitation stays in every blind report.
6. **Defined-but-untestable behaviours** (Mystery Bag specifics, English) are left out on purpose, not forgotten.
7. **Old blind set** (`tests/blind`) was already shown a v0.2-era model; it is not used as the new blind set and stays locked.

## 8. Addendum (written after the work, 2026-10-08)

* The four policy gaps of section 6 were aligned before the blind set existed: persistent diets (`Session.persistent_diets`), the two approved conflict sentences, open-ended "ăn gì?" (`FN.open_request`), and an allergy kind that survives RESET. Three Lab cases that expected a slot interview for "ăn gì?" were updated; 12 + 1 unit tests were added (`tests/test_policy_lock.py`, `tests/test_v04_pipeline.py`). The unit suite went from 206 to 230 tests.
* Training took 7092 s (10 epochs, ~12 min per epoch on 4 CPU threads) as predicted in risk 3; the trainer gained `--data-dir`, `--model-dir`, `--patience`, `--seed`, `--threads`, `--version` and refuses to overwrite the default model with custom data. `training/evaluate.py` gained `--data-dir`, `--model-dir`, `--out`, `--source`; `ECOBITE_MODEL_DIR` selects a model for every script that loads the default one.
* Risk 5 (author independence) materialised: six of the 35 first-run failures were mistakes in the blind expectations and three came from a scorer vocabulary bug of the harness (see `blind-v1-error-analysis.md`).

