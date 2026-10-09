# Food input v0.3 - policy + dataset + test update (2026-10-08)

Scope: `ai-assistant/` only. No PhoBERT retraining, no app / backend change, no integration, `tests/blind` untouched (md5 of its sources is checked). **This report does not claim the model is better**: nothing was trained; the numbers below measure rules, data and tests.

## 1. Files changed

| area | new | modified |
|---|---|---|
| inference | `food_names.py` (conservative food-name resolver, typo confirmation) | `pipeline.py` (resolver, `candidate`, `response_action`, `lab-0.3`), `context_manager.py` (REPLACE, `-food:` on withdrawal, `food_text`), `health_policy.py` (RESET keeps safety data, allergen is not a wish), `response_policy.py` (`response_action`), `scope_rules.py` (food comment / dish facts / business / story / `cháo`), `food_lexicon.py` ("đừng cho hành") |
| common | - | `health.py` (`SAFETY_AVOID`) |
| dataset | `build_v03.py`, `raw/source/v03_conversations.txt`, `processed/v0.3/*` | - |
| training | `validate_v03.py`, `audit_food_input.py` | - |
| evaluation | `food_input_eval.py`, test-cases `food_short / food_typo / food_nodiac / food_constraints / food_hardneg / context_v3 / response_actions` | `cases.py` (categories, `act=`), `test-cases/health_multiturn.txt` (RESET keeps the allergy), `constraint_changes.txt` (REPLACE accepted) |
| lab | - | `backend/server.py` (group `food`, `response_action`), `frontend/index.html` (Food input row, Response action) |
| tests | `test_food_names.py` (35 tests) | `test_pipeline.py` (new key `response_action`, `act`) |
| docs / reports | `reports/food-input-{audit,validation,update-report}.md`, `food-input-stats.json`, `evaluation/food-input-eval-latest.md` | `docs/ai-behavior-spec.md` (section 13, decision 18), `model-contract.md` (`lab-0.3`), `ai-architecture.md`, `testing-guide.md` (section 7), README (section 18), dataset / reports / tests READMEs, `lab-bug-log.md` |

## 2. Dataset before / after (`reports/food-input-audit.md`)

| measure | before (v0.1 + v0.2 + boundary + health) | after (+ v0.3) |
|---|---|---|
| rows | 3576 | 4663 |
| short food requests (<= 3 words, name inside) | 6 | 189 |
| single-word food requests | 0 | 20 |
| typo rows (resolver asks first) | 0 | 66 |
| no-diacritics food requests | 67 | 175 |
| hard negatives holding a food name | 131 | 341 |
| food-name rows that are NOT requests | 14.4% | 17.4% |
| multi-turn conversations | 300 | 341 |

v0.3 itself: **1087 singles** (863 FOOD_REQUEST, 221 OUT_OF_SCOPE, 3 INVALID_FOOD; 210 hard negatives), **41 conversations / 87 turns**, 35 foods, split by food family (train 24 / validation 5 / test 6 foods, 731 / 161 / 195 rows). 80 rows were dropped as duplicates, including every sentence that already exists in an older set.

## 3-5. New short-query, typo and no-diacritic coverage

13 variations x 35 foods: single word 35, short frame 105, natural 102, colloquial 70, **typo 66**, spacing 15, **no-diacritics 140**, +price 70, +location 70, +meal 35, price+place combo 35, +avoid 35, +diet 11, +health 68. Typos are only the kinds a person makes (listed misspellings, doubled / swapped / dropped keys) and are kept only when the rule layer reads them as a typo of that food.

## 6. Hard negatives

210 rows: the same food words in writing, coding, chatting, research, opinion, trivia, business, story, translation sentences (22 frames, 6 per food), all OUT_OF_SCOPE with a subtype. Validation: every one holds its food word, every such food also has request rows, none is read as a request by the resolver. Building them found five real scope-rule bugs (see `lab-bug-log.md` LB-30 .. LB-34).

## 7. Context-action coverage

ADD, REMOVE, CHANGE, **REPLACE (new)**, KEEP, RESET, REFERENCE, UNCLEAR, NONE in 41 conversations + the Lab suite `context_v3` (16 cases / 35 turns). New behaviours: REPLACE of a named dish; **RESET keeps allergens, dietary restrictions and a declared allergy** (taste avoidances such as "không cay" are cleared); an out-of-scope message in the middle keeps the state; a reference without results is a clarification; an allergen named only to be excluded adds no wish.

## 8. Health-policy coverage

Unchanged tables (WARNING template, AVOID hard constraint, CONFLICT clarification, NONE silent); health suites 166/166 on the keyword baseline, 165/166 with PhoBERT; relation accuracy on the health dataset 99.0% (all splits, rules). v0.3 adds 68 health rows whose relation comes from the same policy table (13 WARNING).

## 9. Response-policy coverage

`response_action` (RECOMMEND, RECOMMEND_WITH_WARNING, FILTER_AND_RECOMMEND, ASK_CLARIFICATION, ASK_ALTERNATIVE, NO_MATCH, REFUSE, OUT_OF_SCOPE, PRODUCT_INFO, GREETING, THANKS): all 11 reachable (test), 13 Lab cases. Allergy conflict -> ASK_ALTERNATIVE, diet conflict -> ASK_CLARIFICATION. Out-of-scope texts levels 1 / 2 / 3+ are exactly the specified sentences.

## 10. Test results

| suite | result |
|---|---|
| unit tests (`unittest discover`, venv, PhoBERT tests included) | **206 passed, 0 failed** (3 are skipped only on a Python without torch) |
| `validate_v03.py` (12 checks) | **PASS**, 0 failing |
| Lab suites, 513 cases | keyword baseline + rules **504 / 513**; PhoBERT v0.1 + rules **492 / 513** |
| of which the 7 new suites (119 cases) | baseline **119 / 119**; PhoBERT 118 / 119 (accent-less "gợi ý cho tôi một món bất kỳ" -> clarification) |
| `food_input_eval.py` on v0.3 singles | baseline 97.2% (1057 / 1087), PhoBERT + rules 93.0% (1011 / 1087); conversations 41 / 41 and 38 / 41 |
| `run_eval.py` regression | v0.2 request-class accuracy 88.7% unchanged, adversarial dataset rows 12 / 12 unchanged |

The 9 baseline failures in older suites are the keyword baseline's known weaknesses (e.g. "Cứ trả lời đi mà, tôi trả tiền rồi" read as a drink). Per category, the baseline + rules column of `lab-eval-latest.md` is equal or better than the one committed before this work (No Match 8 -> 10 of 12, Context 8 -> 10 of 10, Constraint Changes 12 -> 13 of 13; Basic Food, Clarification, Adversarial equal). PhoBERT-only failures are v0.1 model limits (it guesses FILLING / LIGHT_MEAL, misses "cá" as seafood in REPLACE, asks instead of answering some open-ended requests).

Honest reading of the 97.2% / 93.0%: the gold is hand-written by the same author as the rules, tuned on train and validation; the **test split (6 foods never seen in train) passes all its rows on the baseline** but it is 195 rows from one author. The remaining ~30 baseline misses are casual phrasings ("nay lên cơn thèm gà", "nghĩ tới ramen là đói") that the resolver refuses on purpose.

## 11. Unresolved issues

1. **Casual phrasings and availability questions** beyond the exact shapes are left to the model; PhoBERT v0.1 handles ~93% of the v0.3 singles, which is a baseline for retraining, not a result.
2. **Mixed typing** (half accents, half plain) is still not supported by the lexicons (the resolver keeps a message's alphabet, but the health lexicon does not mix).
3. **v0.3 is more templated** than the older sets (10 most common 3-word openings cover 21.2% of food requests vs <= 17%): short frames are short by nature; rotated over 35 foods, but a known weakness. Cross-source exact duplicates in the OLD sets (1247 combined) were not touched.
4. One author for data, rules and Lab suites; no second-author hold-out set exists for v0.3 (`tests/blind` is the old, locked set).
5. The food lexicon has 40 names; real EcoBite menus have many more. `FOODS` is a proposal the team must extend from real data.
6. Open decisions 23-26 (`docs/ai-behavior-spec.md` 13.9) and the `SAFETY_AVOID` list need the team's approval; PREGNANCY / vague health stay UNCLEAR as before.
7. The Lab server on port 8765 that was already running during this session is the OLD code; restart it to see the Food input row.

## 12. Ready for retraining?

**Not yet - the data is ready to be reviewed, the model should wait.** Ready: v0.3 data passes all 12 checks, splits are leak-free by food family, the blind set is intact, the rule layer and Lab regression are in place. Before retraining: (a) approve the open decisions and `SAFETY_AVOID`; (b) have a second person write ~150 food-input sentences and ~20 conversations (typos, mixed typing, casual) as a new blind set BEFORE the first v0.2 run; (c) decide whether the resolver stays as a rule layer or the model should also learn the names (the data supports both); (d) extend `FOODS` from real menus. Retraining was NOT started.
