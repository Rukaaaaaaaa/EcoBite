# tests

- `test_cases.json` — 55 hand-written challenge cases in 10 categories. They are NOT in the training data (checked by the tests).
  Each case lists only the fields that must match (`expected`).
- `test_inference.py` — unit tests: parsers, post-processing rules, dataset integrity / leakage, and (if a model exists) the motivating cases.

Run from `ai-assistant/`:  `python -m unittest discover -s tests -v`
Tests that need the trained model are reported as *skipped* (not passed) when it is missing.

- `test_boundary.py` — boundary layer: exact controlled texts, out-of-scope escalation (L1 → L2 → L3+), return to food, INVALID_FOOD never forwarded, NO_MATCH, keyword traps, repeated-attempt conversations, no leakage of the blind challenge cases, v0.1 files frozen. `v0_1_checksums.json` holds the frozen md5s.

- `test_dialogue_state.py` — dialogue state reducer, the ask-or-search rule, the brief's scenarios replayed turn by turn, and **mutation tests** (a corrupted conversation must be rejected).
- `test_dataset_v02.py` — merged v0.2 data: required sizes, hard negatives per keyword, brief examples, normalised price / location, split integrity (a conversation in one split, 0 near-duplicates across splits), and the blind set (frozen checksums, no leakage, coverage).
- `blind/` — the BLIND test set. Never train on it, never edit it (see `blind/README.md`).

- `test_pipeline.py` — Lab layers with the keyword baseline (no torch needed): scope/safety rules **and their collisions** ("Cầu Giấy" is not paper), context manager, pipeline behaviour (state across turns, escalation, dangling references, contradictions, delivery notice), stateless context round-trip, test-case files, no read of the blind folder, Lab server helpers. The predefined case files live in `evaluation/test-cases/` and are run by the Lab / `evaluation/run_eval.py`.

- `test_health.py` — health-context policy: relation table (NONE / WARNING / AVOID / CONFLICT / UNCLEAR, priority, narrowing vs widening, pregnancy = UNCLEAR), lexicon collisions ("chả", "cua"/"của", "răng"/"rang", "đầu từ"/"đầu tư"), scope collisions, pipeline behaviour (warning only after results, avoid = filter, conflict keeps the constraint, multi-turn ADD/REMOVE/CHANGE/KEEP/RESET), dataset sizes + validator + mutation tests, family split, v0.1 / blind checksums, the Lab suites. Standard library only.

## test_food_names.py (v0.3)

Resolver tên món (exact / typo / từ thường không bị biến thành món), xác nhận gõ sai qua `context.candidate`, ba trường hợp lỗi A/B/C, hard negative quanh tên món, REPLACE, RESET giữ dị ứng, OOS giữa hội thoại, các response action, và hợp đồng dataset (validator chạy PASS, họ món không vượt split, blind không đổi).

## test_policy_lock.py and test_v04_pipeline.py

`test_policy_lock.py`: the locked policy (open-ended "ăn gì?", persistent vs request diets, the two approved conflict sentences). `test_v04_pipeline.py`: training data v0.4 has no text in two splits and the head format, the blind set passes its validator and is in no training file, checksums and the freeze manifest hold, the blind evaluator refuses without a freeze and never overwrites the first result, training never overwrites the default model.

## test_finalization.py (v1.0)

The MVP-critical safety behaviour through the whole chain (text -> pipeline -> response action -> search -> final safety filter), state and output: named / unnamed / denied allergies, doctor prohibitions (hard vs mild), cơm cháy vs cơm chay, unclear dish names with a price, out-of-scope in the middle of a conversation, a final filter fed with injected unsafe candidates, and the same sentences with PhoBERT v0.4 (skipped when the weights are missing). Run: `python -m unittest discover -s tests -p test_finalization.py`.

## test_v1_integration.py (v1.0, integration preparation)

Decisions A-E of the integration brief through the whole chain, all with MOCK or seed data: unknown allergen (question text, held price / place, no bags, the answer becomes the allergen), RESET vs the persistent safety profile, medical vs preference, removal of a saved allergy only after an explicit confirmation (+ audit events), ambiguous medical advice, unknown vs empty vs flagged ingredient data (including the backend's real `FoodBag` shape and, when present, `backend/src/seed/seed-data.json`), product-detail questions, and the fail-safe entry point `run_stateless_safe` (model exception, malformed output, timeout, invalid input, failing backend, malformed candidates). None of it touches a real database. Run: `python -m unittest discover -s tests -p test_v1_integration.py`.
