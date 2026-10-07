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
