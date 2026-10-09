# Health context / food safety - dataset, policy and test suite (report)

Date 2026-10-08. Scope: `ai-assistant/` only. **PhoBERT was not retrained**, the app, backend, `tests/blind/`, the v0.1 files and the v0.2 dataset were not touched (checksums verified by `tests/test_health.py`). Audit before the work: `reports/health-context-audit.md`.

## 1. What was built

| piece | file(s) |
|---|---|
| taxonomy + policy tables + the two fixed sentences | `common/health.py` |
| how a user says it (lexicon, negation spans, collisions) | `inference/food_lexicon.py`, `inference/health_policy.py` |
| pipeline integration (`health`, `warning_text`, `contract_version lab-0.2`) | `inference/pipeline.py`, `inference/context_manager.py`, `inference/scope_rules.py` (collision fixes) |
| additive labels (5 health groups, 12 avoid items) | `common/labels_v02.py`, `common/dialogue_state.py` |
| hand-written sources | `dataset/raw/source/health_{none,warning,avoid,conflict,unclear,hardneg,more}.txt`, `health_conv_{a,b}.txt` |
| build, family split, dedupe | `dataset/build_health.py` -> `dataset/processed/health/` |
| parser + gold-label checker | `common/health_data.py`, schema `dataset/schemas/health_schema.json` |
| validation (12 checks) | `training/validate_health.py` -> `reports/health-context-validation.md`, `health-context-stats.json` |
| policy evaluation | `evaluation/health_eval.py` -> `reports/evaluation/health-eval-{latest,dev-splits,test-first-run}.md` |
| Lab suites (6 categories, 152 cases) | `evaluation/test-cases/health_{none,warning,avoid,conflict,hardneg,multiturn}.txt`; runner keys in `evaluation/cases.py`; group buttons in `lab/` |
| tests | `tests/test_health.py` (37 tests) |
| docs | `docs/ai-behavior-spec.md` section 12, `docs/model-contract.md` section 2b, `docs/testing-guide.md` section 6 |

## 2. Taxonomy decisions (details: spec section 12)

* Relation per food turn: `NONE / WARNING / AVOID / CONFLICT / UNCLEAR`, recomputed from the dialogue state each turn (priority CONFLICT > AVOID > WARNING > UNCLEAR > NONE).
* Health groups are coarse, not diseases. **Reused** the v0.1 labels (the brief's "digestive" group is `STOMACH_SENSITIVITY`); **added** `DENTAL_DISCOMFORT`, `THROAT_DISCOMFORT`, `SPICY_SENSITIVITY`, `GENERAL_HEALTH_CONTEXT`, `NON_DIETARY_DISCOMFORT`. `DIETARY_RESTRICTION` is not a group: restrictions are `diet` / `avoid` already.
* A group is *related* to a food characteristic only through a small table; **not listed = NONE or UNCLEAR, never WARNING**. Pregnancy became UNCLEAR while building (the fixed sentence "đang bị ..." does not fit).
* AVOID is a hard constraint carried in `search_query.avoid` / `diet`; WARNING never filters; CONFLICT keeps the constraint and asks; narrowing (`SEAFOOD` wanted, `SHRIMP` avoided) is not a conflict, widening is.
* One WARNING sentence, one CONFLICT sentence, fixed display names per group: no per-disease text, no advice.

## 3. Dataset (all hand-written, gold checked against the policy table, not against the extractor)

| | count |
|---|---|
| single messages | **492** (415 food requests + 77 out-of-scope hard negatives) |
| conversations / turns | **84** / 257 (80 have 3 turns, 3 have 4, 1 has 5) |
| NONE / WARNING / AVOID / CONFLICT / UNCLEAR (food rows) | **111 / 104 / 87 / 82 / 31** |
| allergy / avoidance / diet rows (`avoid` or `diet` present) | 169 (allergy 61, avoid 71, restriction 40 labelled by `kind`) |
| hard negatives (health word or food word, not health-food reasoning) | **187**: 57 health-word out-of-scope, 26 food-word out-of-scope, 86 health-word-but-NONE food requests, 18 minimal-pair rows (9 pairs) |
| conversation turns by relation | NONE 76 · WARNING 67 · AVOID 69 · CONFLICT 21 · UNCLEAR 13 (+ out-of-scope turns) |
| conversation operations | ADD 168 · CHANGE 35 · UNCLEAR 20 · NONE 11 · KEEP 10 · REMOVE 6 · REFERENCE 4 · RESET 3 |
| splits (singles) | train 341 · validation 77 · test 74; conversations 62 / 11 / 11 |
| expression styles tagged | no-diacritics 21 · long 20 · indirect 17 · colloquial 16 · short 14 · typo 5 |
| duplicates | exact 0 left (0 dropped by the build), near-duplicates ≥ 0.8: 0 with the same label, 0 with a different label |
| families (minimal pairs, near-duplicates, conversations) | 546, none straddles two splits; cross-split pairs ≥ 0.6: **0**; conversation-vs-single leaks: **0** |

Requested minimums: ≥ 300 singles ✓ · ≥ 100 hard negatives ✓ · ≥ 80 allergy/avoidance ✓ · ≥ 80 conflict ✓ (82) · ≥ 100 NONE ✓ · ≥ 100 WARNING ✓ · ≥ 80 multi-turn ✓ (84).

## 4. Validation (`python training/validate_health.py`): **PASS**, 0 errors, 3 warnings

| check | result |
|---|---|
| 1 schema | all fields present, vocabularies valid |
| 2 duplicates | none |
| 3 near-duplicates | none ≥ 0.8; contradictory near-twins: 0 |
| 4 contradictory labels | all 415 food rows and 84 conversations agree with `common/health.decide` (a mutation test shows a flipped label is rejected) |
| 5 train/test leakage | 0 cross-split pairs ≥ 0.6, 0 exact repeats |
| 6 conversation families | each conversation in one split; 0 quotes a single of another split |
| 7 hard-negative quality | 187 ≥ 100; 9 minimal-pair groups each with a WARNING and a NONE side. Warnings: 3 rows contain no recognisable health/food word (two are deliberate typos) |
| 8 NONE is not keywords | a "health keyword -> majority relation" classifier scores **65.1 %** on test (limit 75 %); 45 of 101 NONE rows with a health word share their group with a WARNING row |
| 9 WARNING ≠ AVOID | no WARNING row carries an avoidance |
| 10 allergy/avoid -> AVOID | 169 rows, all AVOID or CONFLICT |
| 11 conflict behaviour | all 82 CONFLICT rows run through the pipeline: answered with a clarification, constraint kept in the state, nothing searched (0 exceptions) |
| 12 template rendering | 7 sentences render, joined groups read "đau răng và đau họng", no placeholder left; pregnancy / general / allergy deliberately have none |

## 5. Test results

**Unit tests** (`python -m unittest discover -s tests`): **171 pass** (134 existing + 37 new) with the project's `.venv`; 171 pass and 3 model tests skip with a Python that has no torch. No existing test or checksum was modified except two assertions of `tests/test_pipeline.py` that encoded the old generic-contradiction behaviour (they now check the health policy: constraint kept, relation CONFLICT) and the output-key list (`health`, `warning_text`).

**Lab suites** (`Health · ...`, 152 cases, written separately from the dataset; 21 sentences are the brief's own examples that appear in both). Pass counts:

| category | cases | B keyword baseline + policy | D PhoBERT v0.1 + policy |
|---|---|---|---|
| Health · NONE | 30 | 30 | 30 |
| Health · WARNING | 33 | 33 | 32 |
| Health · AVOID | 32 | 32 | 32 |
| Health · CONFLICT | 22 | 22 | 22 |
| Health · Hard negatives | 23 | 23 | 23 |
| Health · Multi-turn | 12 | 12 | 11 |
| **total** | **152** | **152 (100 %)** | **150 (98.7 %)** |

(The older `Health Context` category, 14 cases: 14 for B, 13 for D.) The two D failures are the **model**, not the policy: "cháo" is read as `RICE` / "Mới ốm dậy" as `FILLING`, so the AI asks a question before showing results and the sentence has not yet been owed in text (`wflag` is still right).

**Policy evaluation on the health dataset** (`evaluation/health_eval.py`; relation accuracy over food rows):

| split | rows | keyword baseline + policy | PhoBERT v0.1 + policy |
|---|---|---|---|
| train + validation (rules were tuned on these) | 352 | 99.1 % | 100.0 % |
| **test, first run (before any fix)** | 63 | 96.8 % | 96.8 % |
| test, after fixing the bugs that run exposed (section 6) | 63 | 98.4 % | 98.4 % |

Test details after the fixes (63 food rows, 11 hard negatives, 33 conversation turns): AVOID P/R 100 / 100 (baseline) · WARNING R 93 % (1 miss: a mixed-typing sentence "bi dau da day, thèm đồ chua") · CONFLICT 12 / 12 · NONE rows that got a warning/filter/conflict **0 / 18** · hard negatives kept out 11 / 11 · conversation relation accuracy 100 % and safety state (health + avoid + diet) 100 %. Dev splits: 1 row with a missed hard constraint (a typo'd sentence); conversations fully correct 100 % (baseline) / 94.5 % (PhoBERT).

**No regression elsewhere** (`reports/evaluation/lab-eval-latest.md`, system D): v0.2 single-message class accuracy 88.7 % (87.6 % before this work), adversarial rows kept out of scope 12 / 12, hard negatives (old suite) 19 / 22 unchanged.

## 6. Bugs found by this work (all fixed, each with a regression test)

* `scope_rules`: patterns without word boundaries read "tra" inside "trật" as a payment question, "tam su" inside "tấm sườn" as "tâm sự", "đầu từ" as "đầu tư" (invest), "kem đá" as a stone, "điều trị bệnh gan" as a request for treatment, "đặt túi đồ ăn" as an order action. The hard negatives exposed them; patterns are now whole-token.
* `context_manager`: "món đậu hũ" was the ordinal "món đầu", "có đậu" matched "ở đâu", "túi đồ ăn" matched "túi đó"; a negated phrase ("không ăn trứng") became a requested dish; the avoid list stored `tôm` as `SEAFOOD`.
* The v0.1 dietary head reads "tiêu chảy" as "chay"; the policy now reads diets from the text.
* Test split exposed (kept in `health-eval-test-first-run.md`): `nên kiêng` in a new medical pattern swallowed "tiểu đường nên kiêng đường"; fixed to `nên kiêng gì`. A later regression on the v0.2 adversarial rows ("không trả lời" read as an avoidance) was caught by `run_eval` and fixed (a negation only counts when it excludes a food).
* `common/constraints.py` had one stray backspace character where a `\b` was meant (line 71); restored. Behaviour is unchanged for the price tests.

## 7. Weak spots (honest list)

1. **Everything is by one author in one session.** The policy and the data were written by the same person; gold is checked against the table, but the table and the lexicon share one mind. The Lab suites and the dataset were written after the policy design and overlap in style. Treat the 98-100 % as "the policy does what its author meant", not as accuracy on real users.
2. **Small test sets.** The health test split has 63 food rows and 11 conversations: ±4-5 points of noise. The dev numbers are optimistic by construction (rules were tuned on them).
3. **Conversations are short and clean:** 80 of 84 have exactly 3 turns; RESET appears in 3 turns, REMOVE in 6, REFERENCE in 4. No long multi-constraint chains, no typo-heavy conversations.
4. **Mixed typing is not supported** ("mình bi di ung tom", "đau đâu mắt"); only full diacritics or plain ASCII work. Typos: 5 rows. No Southern/regional forms.
5. **Thin groups:** PREGNANCY 7 rows, HIGH_BLOOD_PRESSURE 10, SPICY_SENSITIVITY 14, DIABETES 14; allergens skew to shrimp / dairy / peanut (43 of 169 constraint rows); only 9 minimal-pair groups.
6. **The relevance table is a product proposal.** It is small on purpose (a handful of texture / temperature / taste traits). Cold and hot are "related" to a toothache whichever way; nothing says a food is bad.
7. **The v0.1 model cannot see health groups** (no labels for 5 of 11, weak on the rest). The health policy therefore reads the text with rules and ignores the model's health and avoid heads; PhoBERT only decides "food or not". A retrained model must beat this baseline, not replace it blindly.
8. **Negation scope** is up to five tokens and stops at pronouns / conjunctions ("đừng đưa mình món có đậu hũ" loses the allergen after "mình"). Partial negations ("ít cay thôi", "hạn chế đồ cay") are not modelled.
9. **Dish names are not parsed** except through the item lexicon: "xíu mại", "bánh canh ghẹ" are unknown words unless they contain a listed item; "mì" is treated as gluten, "cơm tấm" as pork (documented guesses).
10. **Quantity-level and brand-level safety** (trace amounts, cross-contamination) is out of scope; the backend must hold ingredient data per bag.

## 7b. Rows I am least sure the gold label is right (please review)

* `đang giảm cân nên kiêng đồ ngọt, gợi ý món` and the other "kiêng" rows: AVOID (restriction) - or a soft preference?
* `Ngày thường mình ăn chay, riêng hôm nay muốn ăn thịt nướng`: CONFLICT (asks) - or a temporary override?
* `dị ứng rượu bia, tối nay tìm cho mình món nhậu nhẹ`: AVOID (food for a drinking session is not alcohol).
* `mình ăn halal nhưng muốn ăn thịt heo quay` / pork: CONFLICT via the halal -> pork implication.
* every `PREGNANCY` row: UNCLEAR.
* `mình tránh gluten nên đừng gợi ý mì với bánh mì`: AVOID; "mì" = gluten is a guess (rice noodles exist).

## 8. Review before retraining PhoBERT v0.2

1. Approve or edit the relevance table (spec 12.2) and the 8 decisions 15-22 (spec 12.5). Until then no row of this dataset should be used as a training label for WARNING.
2. Have a **second person** write ~150 new health sentences (especially colloquial, indirect, regional, typo / mixed typing) and 20 conversations of 5-8 turns; relabel against the table; compare with this author's labels.
3. Decide what the *model* should learn here: (a) food characteristics and health groups as extra heads (the table stays rules), or (b) nothing - keep health as rules and only teach request class. The audit recommends (a) for groups / traits and (b) for the relation itself.
4. Decide the model-vs-rules boundary for allergens: the lexicon is exact and auditable; a model adds recall for unseen words but must never be the only guard for an allergy.
5. Keep `tests/blind/` for the first v0.2 run; add a **health blind set** written by someone else before then (none exists).
6. Re-check the six ambiguous rows in section 7b and the 3 hard-negative rows flagged by the validator.
7. Decide what a pregnancy / breastfeeding message should say (needs a source and product approval).

## 9. Commands

```
python dataset/build_health.py            # rebuild dataset/processed/health from the sources
python training/validate_health.py        # 12 checks -> reports/health-context-validation.md
python evaluation/health_eval.py --splits test --model     # policy evaluation (PhoBERT needs .venv)
python -m unittest discover -s tests      # all tests
.venv\Scripts\python lab\backend\server.py                  # Lab at http://127.0.0.1:8765  (tab 3 -> "Health" buttons)
```
