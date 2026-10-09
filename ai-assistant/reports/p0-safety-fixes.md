# P0 safety fixes (2026-10-09)

Scope: `ai-assistant/` only. No retraining (the `models/ecobite-intent-v0.4` weights are byte-identical: checked against `reports/model-v0.4-freeze.json`), no architecture change, no English, no code deleted. The blind set v1 was **not run, not read for logic and not edited**: it was already exposed by its first run, so these fixes are built from the four findings you named and from pattern groups of my own, and the blind expectations are untouched. After this step the blind set v1 can no longer measure the system; the next blind evaluation needs a new set (below, risk 1).

**Verdict, stated plainly.** For the declared test battery, a bag that contains the avoided item **is removed before the final list** (0 violating bags shown in 156 conversations x 3 systems, see section 4). That is proven for the Lab fixture and for allergens that the rules can read from the text or that the bag data lists. It is **not** proven for an allergen the user phrased in a way the grammar does not read, nor for a real backend's data: section 6 lists what is still open. Do not read this report as "the system is allergy-safe".

## 1. Root causes

| # | finding | root cause (verified in the code before editing) |
|---|---|---|
| 1 | "Mình bị dị ứng **với** tôm" stored no allergen | `food_lexicon.NEG_SPAN`: the first word after a negation had to be a content word; `với` (and a pronoun) is in `NEG_STOP`, so the span after "dị ứng" was empty. The ALLERGY *group* fired (separate pattern) with no allergen, relation UNCLEAR, and "cho tôi tôm" was then recommended. Second gap found while testing: an allergen named BEFORE the cue ("Tôm làm mình dị ứng") was never read. |
| 2 | "Bác sĩ cấm tôi ăn đồ cay" gave a WARNING | same grammar: the pronoun `tôi` after `cấm` is a stop word -> empty span -> no avoidance; the stomach group + the spicy trait then produced WARNING. Also there was no notion of a medical prohibition: even when read, a taste avoidance such as SPICY was cleared by RESET. |
| 3 | "cơm cháy" became a vegetarian request | the dish table is keyed by accent-stripped form; "cơm cháy" and "cơm chay" both strip to `com chay`, "cơm cháy" was not in the table at all, and the accent guard applied to names of <= 4 letters only. The rewritten sentence "đồ chay" then added `diet=VEGETARIAN`. |
| 4 | "xushi, giá dưới 60k" was guessed as seafood | the clause grammar of the dish-name resolver did not know the word `giá`, rejected the clause, and stepped aside; the model then guessed `SEAFOOD` for the unknown word (a silent correction). Even when the resolver asked, the price was held only inside the pending sentence, not in the state. |
| 5 | (not in the list, required by it) no final filter | nothing in the repository applied the constraints to a result list: the AI only emits `search_query`. There was no way to show that an allergen is removed from what the user sees. |

## 2. What changed (files)

Modified: `inference/food_lexicon.py` (negation grammar: speaker words and connectors after the negation, clause-level kind `allergy` / `medical`, allergen-before-cue clauses), `inference/health_policy.py` (`Session.persistent_avoid`, RESET keeps allergy / medical items, allergy kind survives later turns), `inference/food_names.py` (accent-collision table `AMBIGUOUS`, new dish `cơm cháy`, price words, a bare `?` is not a question), `inference/pipeline.py` (NFC normalisation of input, `persistent_avoid` in the stateless context, constraints held while a name is confirmed), `inference/response_policy.py` + `common/health.py` (kind `medical`), `training/validate_blind_v1.py` (the new tests are not "exposure"), `tests/test_v04_pipeline.py` (freeze tests: the rules changed on purpose), `docs/model-contract.md` (section 8: the caller must run the final filter; context fields), `docs/ai-behavior-spec.md` (section 15).
New: `common/safety_filter.py` (final filter), `inference/mock_bags.py` (Lab fixture: 20 mock bags and a naive search that IGNORES constraints), `tests/test_p0_safety.py`, `evaluation/allergy_filter_check.py`, `reports/p0-fixes-freeze.json` (hashes of the post-fix rules and the unchanged model), this report.

Behaviour now:
1. "dị ứng với / do / vì X", "không ăn được X do dị ứng", "X làm mình dị ứng", "ăn X là bị dị ứng" -> `avoid=X`, `health=ALLERGY`, kept in `Session.persistent_avoid` (survives RESET, travels in the stateless `context`); a later request for X is CONFLICT -> `ASK_ALTERNATIVE` with the approved allergy sentence, nothing is searched.
2. "bác sĩ cấm / dặn phải kiêng / bảo không được ăn ...", "bị cấm ăn ...", "không được ăn ...", "phải kiêng ..." -> `AVOID` (hard filter, `FILTER_AND_RECOMMEND`), kind `medical` when a doctor / dietitian / pharmacist cue is in the clause (survives RESET; lifted by "hết kiêng cay rồi" / "bỏ yêu cầu không cay"), plain `avoid` / `restriction` otherwise (hard for the search, cleared by RESET, decision 27).
3. "cơm cháy" (any case, punctuation, spacing, NFC / NFD) -> `food=cơm cháy`, `RECOMMEND`, no diet. "cơm chay" with its accents is still vegetarian; **without accents "com chay" is ambiguous and the user is asked**.
4. unclear dish name + price / place / meal / time -> `FOOD_NAME_CONFIRM`, the constraints are in the state at once, `needs_backend=false`, no food and no intent guessed; the search runs only after "đúng" (the food then becomes `sushi`).
5. `common/safety_filter.py`: `hard_constraints(output)` (from `health.avoid`, `avoid_kinds`, `diet` - rule-built, never the model's intent) and `apply(bags, constraints)`: removes bags with the item, a child of it, or the unspecified parent of it; a bag of unknown composition is removed for allergy / medical / diet, kept and flagged for a taste avoidance; the bag name is read too.

## 3. Regression tests added

`tests/test_p0_safety.py` - 28 tests, each group run with the keyword baseline **and two hostile understanders** (always returning a wrong food intent), so the decisions cannot come from the model:
* **allergy** (18 phrasings x 3 pipelines): stores the allergen, blocks the later request as CONFLICT / `ASK_ALTERNATIVE`, nothing searched; survives RESET, unrelated turns and the stateless context; lifted only by the user's words; a neutral "với" ("cơm với tôm") invents no allergy; the approved allergy sentence is exact;
* **prohibition** (8 phrasings): `AVOID` not WARNING, right kind, `FILTER_AND_RECOMMEND` on three following searches, CONFLICT when the item is requested, medical survives RESET and a plain one does not, lifted by the user, carried by the stateless context;
* **dish names**: 11 spellings of "cơm cháy" (case, punctuation, spaces, NFD), no diet and no vegetarian intent, results = the crispy-rice bag and not the vegetarian one; "cơm chay" with accents still vegetarian; accent-less ambiguity is confirmed; every accent collision in the lexicon has a decision;
* **unclear name** (8 phrasings): asks, price / place held, no food / intent, nothing searched; search only after the confirmation; a refusal keeps the constraints; the price applies to the next dish;
* **final filter**: parent / child / unspecified parent, name-derived tags, unknown composition by kind, diets through implied avoidances, no constraint = nothing removed;
* **1 expected failure that documents a known gap** ("Mình dị ứng, cho tôi tôm", section 6).

Also: `tests/test_v04_pipeline.py` freeze tests rewritten (model weights unchanged; post-fix manifest intact).

## 4. Results

| suite | result |
|---|---|
| full unit suite (`unittest discover`, venv, PhoBERT tests included) | **259 run, 0 failed, 0 errors, 1 expected failure** (the documented gap), 0 skipped |
| new tests | 28 (`test_p0_safety`) + the rewritten freeze tests |
| Lab suites, 513 cases | keyword baseline + rules **505**, v0.4 + rules **500** - identical to before the fixes (no regression, no gain) |
| health dataset relation accuracy | 99.0% (unchanged) |
| food-input dataset (baseline) | 1058 / 1087 = 97.3% (was 97.2%), conversations 41 / 41 |
| blind set integrity | checksums intact; `validate_blind_v1.py` PASS; blind results file unchanged |
| model weights | byte-identical to the evaluated v0.4 |

**Allergy / prohibition filtering at the final output** (`python evaluation/allergy_filter_check.py`): 13 declarations (10 allergy phrasings incl. seafood, dairy, egg, peanut, gluten, fish, shellfish; 3 prohibitions) x 12 follow-up searches = 156 conversations per system; the naive search ignores every constraint on purpose.

| system | searches run | blocked as CONFLICT before any search | candidates the naive search returned that break the constraint | bags shown | **shown that break the constraint** | removed by the filter | of which unverified |
|---|---|---|---|---|---|---|---|
| keyword baseline + rules | 126 | 4 | 136 | 667 | **0** | 165 | 29 |
| hostile understander (wrong intent) + rules | 148 | 8 | 134 | 782 | **0** | 202 | 68 |
| ecobite-intent-v0.4 + rules | 126 | 4 | 132 | 637 | **0** | 161 | 29 |

So in this battery 132-136 shrimp / egg / milk / spicy ... bags came back from the search and none reached the user, with the keyword baseline, a deliberately wrong understander and the real model. Limits of the evidence: the bags are my own fixture (their tags are correct by construction, and the checker reuses the filter's tag logic); the battery is made of phrasings the grammar reads.

## 5. Policy decisions made

* A prohibition with a doctor / dietitian / pharmacist cue is `medical` and persists through RESET like an allergy (it was a taste avoidance that RESET cleared). A prohibition without the cue stays an ordinary `avoid` (hard in the search, cleared by RESET). Decision 27 in the spec: treat every "không được / bị cấm" as persistent?
* An unclear dish name keeps the price / place / meal / time the user gave (you asked for it); the food still waits for the confirmation.
* Typed without accents, "com chay" is confirmed instead of assumed (either dish is plausible).

## 6. Risks that remain (not fixed)

1. **The blind set v1 is spent.** The fixes target its four findings; a new blind set written by a second person is needed to measure anything about them.
2. **An allergy declared without a readable allergen** ("Mình dị ứng, cho tôi tôm", "ăn tôm là nổi mề đay") stores `ALLERGY` only; the request is then recommended with relation UNCLEAR. It needs a product decision (ask "dị ứng với gì?" before any search?). Documented as an expected-failure test.
3. **Soft or unusual phrasings are not read**: "bác sĩ nói tôi không nên ăn cay" (`không nên`), "mình không bị dị ứng tôm" is read as an AVOIDANCE of shrimp (an old behaviour: the safe side, but wrong), prohibitions in other word orders.
4. **Ingredient data**: the filter reads `ingredients` and the bag name. A shrimp sauce or stock that is in neither is invisible to it; only the backend's allergen data closes that. A real backend must supply composition (or the filter removes the bag for allergy / medical / diet).
5. **The caller must run the filter.** The AI module cannot enforce it; `docs/model-contract.md` section 8 states the rule, and the backend integration is not done.
6. "cơm chay" typed in a long sentence without accents ("an com chay gion") still becomes a vegetarian filter: the ambiguity check lives in the dish-name resolver, which only reads simple sentences.
7. `Session.persistent_avoid` lists the items; the *kind* of a persisted avoidance is re-derived (allergy when the state holds ALLERGY, else avoid), so a medical item that survives a later RESET is worded with the generic conflict sentence, not the allergy one.
8. The stricter negation grammar (speaker words, connectors) can read a neutral sentence as an avoidance in unusual cases; the test "cơm với tôm" covers the common one, not all.
