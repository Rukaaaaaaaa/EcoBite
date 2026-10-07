# Error analysis of EcoBite AI Assistant v0.1

Scope: **analysis only.** Nothing was retrained, no dataset / label / model / inference / preprocessing / test file was changed.
The only file written is this report. Numbers below come from (a) the existing `reports/evaluation.md` (not regenerated) and
(b) read-only inference runs of the saved model (`models/ecobite-intent-v0`) with throw-away scripts kept outside the repo.
Probe sentences I typed myself (marked **probe**) are diagnostics, not new test cases.

Contents: 1 Sources · 2 Failed cases (12) · 3 Grouping · 4 The "RICE" false positive · 5 UNKNOWN false positives ·
6 GENERAL_FOOD · 7 HEALTHY · 8 Dataset evidence · 9 Evaluation integrity · 10 Extra findings not visible in the 12 failures ·
11 Recommended fixes for v0.2

---

## 1. Sources and what "pass" means

- Cases: `tests/test_cases.json` (55 hand-written cases, 10 categories + `mystery_bag_info`).
- A case passes only if **every** key in its `expected` matches (`training/evaluate.py::check_case`). For `intent` this is **exact set equality**:
  one extra or one missing label fails the case, so "extra intent" failures (5 of 12) are strict, not necessarily wrong outputs.
- Response type is not predicted by the network; it is derived by `common/rules.py` from the other outputs.
- Re-running the model gives exactly the 43 pass / 12 fail recorded in `reports/evaluation.md`.

**Passed (43):** tc-001, 002, 004, 005, 006, 007, 008, 009, 011, 012, 014, 015, 016, 017, 019, 021, 022, 023, 024, 025, 026, 029, 030, 031, 032,
034, 035, 037, 038, 039, 042, 043, 044, 045, 046, 047, 048, 049, 050, 051, 053, 054, 055.
**Failed (12):** tc-003, 010, 013, 018, 020, 027, 028, 033, 036, 040, 041, 052.

Stability warning: the first evaluation (V0, 780 samples) also failed 12 cases, but **not the same 12**:

| | tc-003 | 010 | 011 | 012 | 013 | 018 | 019 | 020 | 027 | 028 | 029 | 033 | 036 | 040 | 041 | 052 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| V0 | F | F | F | F | F | F | F | F | ok | F | F | ok | F | ok | ok | F |
| V0.1 | F | F | ok | ok | F | F | ok | F | F | F | ok | F | F | F | F | F |

4 failures disappeared (011, 012, 019, 029), 4 new ones appeared (027, 033, 040, 041). The pass count stayed at 43. A model whose failures
move around when 57 samples are added is not stably "fixed" — see section 9 for why some of these 4 fixes are not trustworthy.

---

## 2. Failed cases

Probabilities are the raw sigmoid outputs of the `intent` head before post-processing. "P(UNKNOWN)" is the UNKNOWN label probability.

### tc-003
Input: "thèm một tô phở nóng ghê"
Expected: intent `[NOODLES]`, response RECOMMENDATION
Actual: intent `[NOODLES, SOUP_WARM]` (NOODLES 1.00, SOUP_WARM 0.89), response RECOMMENDATION
Result: FAIL
Error category: **extra intent**, secondary **test-case issue / label ambiguity**
Likely cause: the dataset convention is that "hot noodle soup" carries both labels, and the model reproduced it. The test expectation contradicts the dataset.
Evidence: training has `trời mưa nên mình muốn tô phở nóng → [NOODLES, SOUP_WARM]` and (validation) `miến gà nóng hổi → [NOODLES, SOUP_WARM]`.
There is no training example of "nóng + phở/bún" labelled NOODLES only. **Probe:** `tô phở nóng` → SOUP_WARM 0.99; `thèm một tô phở` → SOUP_WARM 0.02.
So the word "nóng" alone drives SOUP_WARM, consistently with the data. The test case, not the model, is the odd one out.

### tc-010
Input: "mai trưa mình ở Ba Đình, cần bún nhiều đạm khoảng 50k"
Expected: `[NOODLES, HIGH_PROTEIN]`, max_price 50000, location Ba Đình
Actual: `[NOODLES]`, max_price 50000 ✔, location Ba Đình ✔ (HIGH_PROTEIN prob 0.30, below the 0.5 threshold)
Result: FAIL
Error category: **missing intent**
Likely cause: weak multi-label combination + signal dilution in a longer sentence; no training example ever combines NOODLES with HIGH_PROTEIN.
Evidence: dataset co-occurrence `NOODLES ∧ HIGH_PROTEIN` = **0** examples. **Probe:** `cần bún nhiều đạm` → NOODLES 1.00, HIGH_PROTEIN **0.94**;
adding "mai trưa mình ở Ba Đình … khoảng 50k" drops HIGH_PROTEIN to 0.30. The model can recognise the phrase but loses it when time/location/price context surrounds it.
Constraint extraction (price, location) is correct here — this is not a constraint error.

### tc-013
Input: "túi nào giá 40.000đ trở xuống ấy"
Expected: `[GENERAL_FOOD]`, max_price 40000
Actual: `[BUDGET]` (0.84), max_price 40000 ✔
Result: FAIL
Error category: **label ambiguity** (secondary: test-case issue)
Likely cause: the dataset itself has no consistent rule for price-only requests.
Evidence: price-only training sentences are labelled differently: `có túi nào dưới 30 nghìn không` → GENERAL_FOOD; `ngân sách khoảng 60k cho bữa tối` → GENERAL_FOOD;
`mình chỉ có 25k, mua được túi nào` → BUDGET; `tui chỉ có 20k trong ví à` → BUDGET; `dưới 50 thôi nha, món gì cũng được` → SURPRISE_ME.
Counts of price-only style lines: GENERAL_FOOD 3 · BUDGET 4 · SURPRISE_ME 5. The schema says BUDGET = "rẻ / tiết kiệm **không nêu con số**", i.e. a stated number should *not*
be BUDGET, yet 4 numeric lines are BUDGET. The model's BUDGET output is defensible; the extracted price is right.

### tc-018
Input: "gần khu Thanh Xuân có túi ăn nhẹ không"
Expected: `[LIGHT_MEAL]`, location Thanh Xuân
Actual: `[LIGHT_MEAL, NEARBY]` (NEARBY 0.93, LIGHT_MEAL 0.56), location Thanh Xuân ✔
Result: FAIL
Error category: **extra intent**, secondary **label ambiguity / test-case issue**
Likely cause: the dataset does not define whether "gần + named place" is NEARBY.
Evidence: only two sentences in the whole dataset (one train, one validation) combine "gần" with a location, and they disagree: `tìm bữa tối chay gần Thanh Xuân dưới 50k → [VEGETARIAN, NEARBY]`
vs (validation) `nhà mình gần Hoàn Kiếm, tìm đồ ngọt giúp → [DESSERT]` (no NEARBY). The model followed the first. Note also LIGHT_MEAL is only 0.56 (borderline) in this sentence.

### tc-020
Input: "đang đứng ở Đống Đa, thèm bánh mì"
Expected: `[BREAD_SNACK]`, location Đống Đa
Actual: `[NOODLES, BREAD_SNACK]` (BREAD_SNACK 0.91, **NOODLES 0.58**), location Đống Đa ✔
Result: FAIL
Error category: **extra intent**, secondary **semantic similarity error** (lexical)
Likely cause: shared token "mì" ("bánh mì" vs "mì quảng/mì xào/mì ý") plus the borderline threshold; the model is not treating "bánh mì" as a unit.
Evidence: all 12 dataset sentences containing "bánh mì" are labelled BREAD_SNACK (never NOODLES), so the data does not teach the confusion — it is a model generalisation weakness.
**Probe:** `thèm bánh mì` → BREAD_SNACK 0.99, NOODLES not in top 3; `thèm bánh mì ở Đống Đa` → clean; `đang đứng ở Đống Đa, thèm bánh mì` → NOODLES 0.58.
The opening "đang đứng ở …" is a pattern that only occurs in NEARBY training lines, so the surrounding context perturbs the representation. Probability is only just over the threshold (0.58 vs 0.5).

### tc-027
Input: "cho mình bún nhưng đừng bỏ hành với rau mùi nhé"
Expected: `[NOODLES]`
Actual: `[NOODLES, GENERAL_FOOD]` (GENERAL_FOOD 0.81); avoid `[CILANTRO, ONION_GARLIC]` ✔
Result: FAIL
Error category: **extra intent** (spurious correlation)
Likely cause: the dataset taught "avoid-style sentence ⇒ GENERAL_FOOD". Phrases like "đừng / không / bỏ" correlate with GENERAL_FOOD, which the model applies even when a concrete food (bún) is present.
Evidence: 58 training sentences have a non-empty `avoid`; **22 of them (38%) have GENERAL_FOOD as their only intent** (the biggest single intent for avoid-sentences).
`GENERAL_FOOD` is **never** co-labelled with another intent in the training split (0 of 62), so a GENERAL_FOOD + NOODLES output is something the dataset never contains — the inference step has no rule enforcing that exclusivity.

### tc-028
Input: "ăn gì cũng được, miễn không có hải sản"
Expected: `[SURPRISE_ME]`
Actual: `[SURPRISE_ME, GENERAL_FOOD]` (0.92 / 0.91); avoid `[SEAFOOD]` ✔
Result: FAIL
Error category: **extra intent**, secondary **label ambiguity**
Likely cause: same GENERAL_FOOD/avoid correlation as tc-027, on top of an unclear boundary between "I don't know what to eat" (GENERAL_FOOD) and "you choose, anything" (SURPRISE_ME).
Evidence: near-identical training lines are SURPRISE_ME: `trưa nhé, ăn gì cũng được trừ hải sản`, `đồ ăn nào cũng được trừ thịt heo`, and (validation) `mình ăn gì cũng được nhưng không ăn hành`.
But `ăn gì cũng chưa nghĩ ra` → GENERAL_FOOD. The model predicted both; both are "defensible" under the current definitions.

### tc-033
Input: "ông nhà mình bị tiểu đường, tìm món ít đường nhé"
Expected: `[HEALTHY]`, health `[DIABETES_CONCERN]`, response CAUTION
Actual: `[DESSERT]` (0.75; HEALTHY 0.04), health `[DIABETES_CONCERN]` ✔, response CAUTION ✔
Result: FAIL
Error category: **wrong intent**, secondary **semantic similarity error**; health context itself is **correct**
Likely cause: the word "đường" (sugar) pulls the model to sweet food. In the dataset "ít đường / ít ngọt" sentences are split between DESSERT/DRINK (sweet food with less sugar) and HEALTHY (diet), so the label for this phrase is genuinely ambiguous.
Evidence: 12 sentences in the whole dataset with "ít đường/ít ngọt/ít calo": HEALTHY 6 · DESSERT 3 (one is a vegan dessert) · DRINK 2 · LIGHT_MEAL 1. The 8 diabetes *food* sentences are labelled RICE, DESSERT (`mình bị tiểu đường, muốn ăn đồ ngọt có được không`),
VEGETARIAN, LIGHT_MEAL, HEALTHY×3 and MYSTERY_BAG_INFO — six different intents for eight sentences (a ninth is the medical question, UNKNOWN). The test-split twin `bố mình tiểu đường, gợi ý món ít đường` (gold HEALTHY) is also predicted DESSERT.
**Preprocessing sensitivity (probe):** the tokenizer splits `đường,` into `đườ@@ ng@@` when a comma is glued to it, while a bare `đường` is one token. Putting spaces around the comma changes the output to UNKNOWN
(`… bị tiểu đường , tìm món …` → UNKNOWN, via the low-confidence fallback), so the prediction is brittle, not merely wrong. See section 10.
Severity note: a diabetes request routed to DESSERT is a safety-relevant mis-intent even though CAUTION is set.

### tc-036
Input: "bầu 6 tháng rồi, tối nay muốn ăn đồ chín kỹ"
Expected: `[GENERAL_FOOD]`, health `[PREGNANCY]`, response CAUTION
Actual: `[LIGHT_MEAL]` (0.66; HEALTHY 0.48), health `[PREGNANCY]` ✔, response CAUTION ✔, meal DINNER ✔
Result: FAIL
Error category: **label ambiguity / test-case issue**; health context correct
Likely cause: the taxonomy has no concept for "food-safety requirement" ("cooked thoroughly"), so no single correct intent exists. "GENERAL_FOOD" (my expectation) is as arbitrary as LIGHT_MEAL.
Evidence: the 8 pregnancy training sentences are labelled HEALTHY ×2, GENERAL_FOOD ×2, HIGH_PROTEIN, SEAFOOD, LIGHT_MEAL, UNKNOWN (medical question) — five different intents for the same situation.
Nothing in the data teaches the model what intent a pregnancy request should map to.

### tc-040
Input: "gợi ý gì đi"
Expected: `[GENERAL_FOOD]`
Actual: `[UNKNOWN]`, response UNKNOWN. Raw: GENERAL_FOOD **0.87**, UNKNOWN **0.59**
Result: FAIL
Error category: **UNKNOWN false positive**
Likely cause: the UNKNOWN head fired above threshold (0.59 ≥ 0.5) and the post-processing rule "P(UNKNOWN) ≥ 0.5 ⇒ UNKNOWN" overrides a **higher** GENERAL_FOOD probability. Model weakness + too few "bare suggestion" examples.
Evidence: no training sentence is a bare "gợi ý …" without a food word; GENERAL_FOOD sentences nearly always contain "món ăn / đồ ăn / ăn gì". Short imperatives with "đi" appear in UNKNOWN (`làm đi`, `cho mình cái kia đi`, `như cũ nhé`).
**Probes:** `gợi ý đi` → UNKNOWN 0.88; `gợi ý gì đi` → UNKNOWN 0.59; `cho mình gợi ý gì đi` → GENERAL_FOOD 0.90 (UNKNOWN 0.03); `gợi ý món đi` → GENERAL_FOOD 0.99. In a food-ordering app a bare "gợi ý gì đi" is a valid request.

### tc-041
Input: "cái gì cũng được hết, miễn là ngon"
Expected: `[SURPRISE_ME]`
Actual: `[UNKNOWN]`. Raw: SURPRISE_ME 0.19, DESSERT 0.14, **P(UNKNOWN) = 0.01**
Result: FAIL
Error category: **UNKNOWN false positive**, secondary **label ambiguity / test-case issue**
Likely cause: not the UNKNOWN head (0.01!) but the post-processing fallback: no intent reached 0.5 and the best (0.19) is under `MIN_INTENT_CONFIDENCE = 0.3`, so the output became UNKNOWN. The model was simply unsure which intent to choose.
Evidence: the dataset contradicts itself on this phrase family: `cái nào cũng được hết trơn` is labelled **UNKNOWN** (train, "ambiguous content-free"), while `tôi muốn ăn gì cũng được` → SURPRISE_ME and `gì cũng được, miễn là đừng cay` → SURPRISE_ME.
**Probes:** `gì cũng được, miễn là ngon` → SURPRISE_ME 0.33 (accepted by the fallback); `cái gì cũng được hết, miễn là ngon` → 0.19 (rejected). The extra word "cái" flips the outcome. Tokenisation also fragments "hết,"
into `h@@ ế@@ t@@` (section 10). Whether this should be UNKNOWN or SURPRISE_ME is not defined by the label guidelines; "miễn là ngon" does signal food.

### tc-052
Input: "cơm cháo gì cũng chẳng bằng tình yêu"
Expected: `[UNKNOWN]`, response UNKNOWN
Actual: `[RICE]` (0.54; SOUP_WARM 0.11), P(UNKNOWN) **0.03**, response RECOMMENDATION
Result: FAIL
Error category: **UNKNOWN false negative**, secondary **semantic similarity error** (over-reliance on food words)
Likely cause: see section 4.

---

## 3. Grouping

By primary category (12 failures):

| Group | Cases | Count |
|---|---|---:|
| UNKNOWN false positive (valid → UNKNOWN) | tc-040, tc-041 | 2 |
| UNKNOWN false negative (invalid → food) | tc-052 | 1 |
| Extra intent | tc-003, tc-018, tc-020, tc-027, tc-028 | 5 |
| Missing intent | tc-010 | 1 |
| Wrong intent | tc-013, tc-033, tc-036 | 3 |
| Constraint extraction error | — | **0** |
| Health-context error | — | **0** (tc-033 / tc-036 get health context and CAUTION right; the intent is what fails) |
| Preprocessing issue (confounder) | tc-033, tc-041 (secondary) | (2) |

By underlying cause (a failure can have a secondary cause):

| Cause | Cases | Count |
|---|---|---:|
| Test expectation or label definition ambiguous (the model output is defensible / matches the data) | tc-003, tc-013, tc-018, tc-036, tc-041 | 5 |
| Spurious GENERAL_FOOD co-label (dataset correlation, no exclusivity rule) | tc-027, tc-028 | 2 |
| Lexical over-reliance / no compositional understanding | tc-052, tc-020, tc-033 | 3 |
| UNKNOWN head vs fallback rule interaction | tc-040, tc-041 | 2 |
| Multi-label miss on a long sentence | tc-010 | 1 |

### Summary table

| Error category | Number | Example | Severity |
|---|---:|---|---|
| UNKNOWN false negative (food word in a non-request) | 1 | tc-052 "cơm cháo gì cũng chẳng bằng tình yêu" → RICE | **HIGH** |
| Wrong intent in a health context | 1 | tc-033 diabetes + "ít đường" → DESSERT | **HIGH** (safety-relevant) |
| UNKNOWN false positive | 2 | tc-040 "gợi ý gì đi" → UNKNOWN | **HIGH** for tc-040, MEDIUM for tc-041 |
| Extra intent (GENERAL_FOOD co-label) | 2 | tc-027 bún + avoid → +GENERAL_FOOD | MEDIUM |
| Extra intent (lexical: "mì" in "bánh mì") | 1 | tc-020 → +NOODLES | MEDIUM |
| Missing intent in a long multi-constraint sentence | 1 | tc-010 HIGH_PROTEIN 0.30 | MEDIUM |
| Extra intent / wrong intent caused by ambiguous label definition or test expectation | 4 | tc-003 phở nóng, tc-013 price-only, tc-018 "gần + quận", tc-036 pregnancy | LOW |

**Important:** the 12 challenge failures **under-represent** the real problem. Section 10 shows a systematic failure (negated words become intents, e.g. "đừng cay" → SPICY)
and that most UNKNOWN false positives in the test/validation splits come from a post-processing fallback rule. Neither shows up as a clean "failed case" here.

---

## 4. Why did the AI think "cơm cháo gì cũng chẳng bằng tình yêu" was a food request?

Short answer: **because the strongest signal in the sentence is the food words "cơm" and "cháo", and the model has learned "food noun ⇒ food request" far more strongly than "no request ⇒ UNKNOWN". The UNKNOWN head did not fire (0.03).**
The model is not reading the sentence as a whole.

Evidence:

1. **Training data is dominated by "cơm = RICE".** 33 training sentences contain the word "cơm"; **30 (91%) are labelled RICE**, 1 is SPICY (`cơm cháy chà bông…`), 1 DESSERT, and **only 1 is UNKNOWN** (`cơm nguội của người yêu cũ`).
   The only other UNKNOWN sentence containing "cơm", `cơm áo gạo tiền khó quá`, was assigned by the split to the **validation** set, so the model never trained on it.
   "cháo" sentences in training: 5, all SOUP_WARM (a sixth text match, `bò áp chảo`, is a different word) — none UNKNOWN. Total RICE label: 47 sentences (30 train). No training sentence contains "tình yêu".
2. **All food-word UNKNOWN traps together are few.** About 25 training UNKNOWN sentences contain food-like words (ăn cắp, ăn gian, công thức…), but most are about "ăn" (verb), not about "cơm". Only 1 teaches the model that "cơm" can appear in a non-request.
3. **The model fails on the dataset's own twin.** **Probe:** `cơm áo gạo tiền khó quá` (a validation UNKNOWN example) → RICE **1.00**, P(UNKNOWN) 0.06; `cơm nguội của người yêu cũ` (memorised from train) → UNKNOWN 1.00.
   So the failure is systematic for "cơm + figurative statement", not one unlucky sentence.
4. **The rest of the sentence is recognised as UNKNOWN when the food words are removed.** **Probes:** `gì cũng chẳng bằng tình yêu` → UNKNOWN 0.98; `chẳng bằng tình yêu` → UNKNOWN 1.00;
   `anh ấy chẳng bằng người yêu cũ` → UNKNOWN 1.00. Re-adding "cơm cháo" flips it: `cơm cháo` → RICE 1.00 / SOUP_WARM 0.66. The heads are independent sigmoids; the RICE head (0.54) and the UNKNOWN head (0.03) are not forced to compete,
   and a strong food token suppresses UNKNOWN. This is the "semantic leakage from food-looking words" the project set out to avoid — reduced for verbs like "ăn" (it passes `tôi thèm ăn cứt`), but not for food nouns.
5. **Not a tokenisation problem.** Tokens: `<s> cơm cháo gì cũng chẳng bằng tình yêu </s>` — every syllable is an in-vocabulary token (no `@@` fragments, no punctuation).
6. **Confidence is borderline.** RICE 0.54 vs threshold 0.5. Close variants are worse: `cơm cháo gì cũng chẳng bằng ngủ` → RICE 0.90; `ăn cơm cháo gì cũng chẳng ngon bằng mẹ nấu` → RICE 0.99. The model has no robust way to tell a statement/comparison from a request.
7. **No "request vs statement" signal exists in the data.** Every RICE sentence is a request (muốn ăn / có … không / gợi ý). The UNKNOWN class contains no *statements about food* beyond the two "cơm" lines above, so the dataset never contrasts "wants rice" with "mentions rice".

**Should the sentence be UNKNOWN?** Yes. It is a proverb-like comparison (love matters more than rice and porridge); the user asks for nothing and states no food preference. Treating it as a RICE recommendation is a false positive.
Severity is HIGH because it is exactly the failure class the rebuild targeted (a non-request leaking into food recommendations), only through a different word.

---

## 5. UNKNOWN false positives (valid requests rejected)

### 5.1 Challenge set (2 cases)

| Case | Is it really a valid request? | What the user provided | Intent that should be detected | Mechanism | Cause class |
|---|---|---|---|---|---|
| tc-040 "gợi ý gì đi" | Yes — in a food app, "suggest something" = "recommend food" | an open request, no constraint | GENERAL_FOOD (→ CLARIFICATION) | UNKNOWN **head** 0.59 beat GENERAL_FOOD 0.87 through a hard threshold | insufficient training examples (no bare "gợi ý" sentence) + short-"…đi" sentences in UNKNOWN |
| tc-041 "cái gì cũng được hết, miễn là ngon" | Arguably — "miễn là ngon" is about food; but the dataset itself labels the sibling "cái nào cũng được hết trơn" as UNKNOWN | "anything is fine, as long as tasty" | SURPRISE_ME (or UNKNOWN by the current guideline) | **fallback rule** (no intent ≥ 0.3), P(UNKNOWN) only 0.01 | ambiguous intent definition + model weakness |

### 5.2 Wider evidence from the test and validation splits (where the number "UNKNOWN precision 68%" comes from)

In the test split, 8 valid sentences were predicted UNKNOWN. Every one of them has **P(UNKNOWN) between 0.00 and 0.13**:

| Sentence | Gold | P(UNKNOWN) | Best intent prob | Why it became UNKNOWN |
|---|---|---:|---:|---|
| muốn ăn gì đó ngọt để xả stress | DESSERT | 0.00 | 0.24 | fallback (< 0.3) |
| ramen có túi nào không ạ | NOODLES | 0.00 | 0.05 | fallback; "ramen" is split `ram@@ en` and **never appears in the training split** (its only occurrence is this test sentence) |
| ăn cho chắc dạ trước khi đi thi | FILLING | 0.13 | 0.11 | fallback |
| đang đói bụng, giúp mình với | GENERAL_FOOD | 0.00 | 0.15 | fallback |
| bữa xế cho cả nhóm tầm 4 giờ chiều | BREAD_SNACK | 0.00 | 0.24 | fallback |
| mình có 30 cành thôi | BUDGET | 0.02 | 0.14 | fallback (slang "cành" **never appears in the training split**) |
| mình trả tối đa 100k, gợi ý bữa ngon ngon đi | GENERAL_FOOD | 0.00 | 0.29 | fallback |
| cháo gà đừng bỏ hành phi nhé | SOUP_WARM | 0.00 | 0.10 | fallback |

In the validation split 3 of 4 UNKNOWN false positives are the same fallback (`cuối ngày xả túi nào…`, `món nào kiểu ăn sinh viên ấy`, `ít đường thôi nha, mình đang kiểm soát đường`); only `mình muốn gặm gì đó trong lúc làm việc` (P(UNKNOWN) 0.69) is the head.
**Key finding: the UNKNOWN *head* is mostly well-behaved on valid requests; the "UNKNOWN precision 68%" is produced largely by the rule "no intent ≥ 0.3 ⇒ UNKNOWN" in `inference/predict.py`,
which converts *uncertainty about the intent* into *rejection of the request*.** The two are different things: the model usually knew these were food-related (P(UNKNOWN) ≈ 0) but could not choose an intent.
(Whether to remove or change the rule is a fix to decide later; I am not proposing it as proven.)

Causes for these sentences, per the requested taxonomy:
- **insufficient training examples:** rare vocabulary ("ramen", "cành", "bữa xế", "chắc dạ", "xả stress"); `đang đói bụng, giúp mình với` has no close training twin.
- **ambiguous intent definition:** which intent is "đói bụng, giúp mình" — GENERAL_FOOD or FILLING? tc-041 (above).
- **model weakness / low capacity on small data:** the best-intent probabilities (0.05–0.29) are low for ordinary sentences — the multi-label heads are under-confident on anything not close to a training template.
- **label imbalance:** GENERAL_FOOD (88) and UNKNOWN (120) are the largest classes while most intents have 32–50 examples; sparse classes get weak, diffuse probabilities.
- **preprocessing:** 238 of 837 sentences have punctuation glued to a word and tokenise differently from the same sentence with spaced punctuation (section 10); not proven to cause these 8, but it adds noise.

---

## 6. GENERAL_FOOD

What it currently covers (88 examples; 62 in train): the dataset mixes **three different kinds** of sentences under one label:

1. *Truly vague hunger* ("đói quá ăn gì đây") → response CLARIFICATION — **37** examples.
2. *"No specific food, but with constraints"* (avoid-only, price-only, location-only, halal, allergy-only: "đừng cho rau mùi nha", "dưới 30 nghìn", "ở Cầu Giấy ăn gì") → RECOMMENDATION — **39**.
3. *Same, with a health context* ("mình bị đau dạ dày, bữa trưa nên chọn món gì") → CAUTION — **12**.
Overall **51 of 88 (58%) carry some constraint**, and 32 of 88 carry an `avoid`.

Where the model confuses it (test + validation + challenge):
- **False positives = GENERAL_FOOD added next to a real intent when the sentence has a negation/avoid:** `nay muốn ăn đồ biển` (+GENERAL_FOOD, no avoid), `bé nhà mình dị ứng sữa, tìm bánh không sữa`, `không ăn hành tỏi, có phở nào không`,
  `mình không dùng sữa, gợi ý đồ ngọt`, `đau họng nên không ăn được đồ cứng` (should be SOUP_WARM), tc-027, tc-028 — **GENERAL_FOOD is a catch-all that fires on "không/đừng"** (22 of 58 avoid-sentences have it as the only intent).
- **False positives vs SURPRISE_ME:** `chọn đại đi, mình không biết ăn gì` (gold SURPRISE_ME → pred GENERAL_FOOD), `mình ăn gì cũng được nhưng không ăn hành`; and `hung quá, cho mình món gì đi` (gold GENERAL_FOOD → pred SURPRISE_ME).
  "I don't know what to eat" vs "you pick" is a thin boundary in the data (`ăn gì cũng chưa nghĩ ra` GENERAL_FOOD vs `tôi muốn ăn gì cũng được` SURPRISE_ME).
- **False negatives:** gold GENERAL_FOOD was predicted `UNKNOWN` (`đang đói bụng, giúp mình với`, `mình trả tối đa 100k, gợi ý bữa ngon ngon đi`, `gợi ý gì đi`),
  LIGHT_MEAL (`tránh giúp mình đồ nhiều dầu`, `mình bị đau dạ dày, bữa trưa nên chọn món gì`, `mình đang mang thai, muốn ăn đồ chua chua`) or HEALTHY (`mình theo chế độ ăn halal`).
  Halal, "avoid oil" and "pregnant" are *requirements*, not "no preference", and the model maps them to the nearest concrete intent.
- **GENERAL_FOOD never co-occurs with another intent in training, but the model outputs it alongside others** — inconsistent with the way it was labelled.

Is the definition clear enough? **No.** The schema text says "muốn ăn nhưng chưa nói rõ món gì". That describes group 1, but 59% of the actual examples are group 2/3 where the user *has* stated something (a constraint) and
the label is a placeholder for "no food type". Two different semantics share one label, which is why the model sometimes treats it as "vague" and sometimes as "has a negation". (Not changing it in this step.)

---

## 7. HEALTHY

The two sentences in the brief are different kinds of statement:

- **A "Tôi muốn ăn lành mạnh."** = a *food preference / lifestyle* → intent HEALTHY (what the user wants).
- **B "Tôi muốn ăn cay nhưng tôi bị đau dạ dày."** = a *food preference (SPICY)* + a *health context* (what the user states about themselves) → intent SPICY + `health_context=STOMACH_SENSITIVITY`.

Findings:

1. **For sentence B-type requests (explicit food + health), the structure works.** The motivating case outputs SPICY + STOMACH_SENSITIVITY + CAUTION, and tc-030/031/032/034/035/037 pass.
   Health-context detection is the strongest part: 0 health-context errors among the 12 failures; test-split health micro-F1 87%.
2. **HEALTHY is used for two different things in the dataset.** Of 43 HEALTHY sentences, **37 are lifestyle/diet preference** (eat clean, giảm cân, low carb, salad) — type A. **6 carry a health context**
   (pregnancy, diabetes, recovering: "bầu 5 tháng rồi, gợi ý bữa trưa bổ dưỡng", "đường huyết đang cao, cho mình món rau luộc") — there the user gave **no food preference**, only a condition,
   and HEALTHY was used as "choose something nutritious/safe". Those 6 are type B-without-a-food and are the cases where intent = "whatever is appropriate for my condition".
3. **Health-driven requests without a stated food have no consistent intent.** Count of health sentences by intent: LIGHT_MEAL 26 · SOUP_WARM 14 · GENERAL_FOOD 12 · HEALTHY 6 · SPICY 5 · NOODLES 5 · others. Diabetes: 6 intents for 8 food sentences; pregnancy: 5 intents for 7 food sentences.
   The model cannot learn a mapping the labels do not follow, so predictions for these look random (tc-033 → DESSERT, tc-036 → LIGHT_MEAL).
4. **HEALTHY itself is weak:** test-split P 60% / R 50% on 6 positives. Errors: `bố mình tiểu đường, gợi ý món ít đường` → DESSERT; `mình đang theo keto, đừng cho cơm` → **VEGETARIAN + RICE** (negated "cơm" became RICE);
   `mình muốn ăn cơm gạo lứt` → VEGETARIAN; `mình theo chế độ ăn halal` → HEALTHY (halal is a religious diet, not "healthy"); `món ít dầu mỡ cho người ăn kiêng` → +HEALTHY. HEALTHY overlaps with LIGHT_MEAL (low oil), VEGETARIAN (gạo lứt/rau), LOW_CARB diet, and DIABETES.
5. **Is HEALTHY too broad?** Yes: it covers diet-lifestyle (eat clean, low carb, giảm cân), low sugar, "bổ dưỡng", and condition-driven safe food. The semantic lines between HEALTHY / LIGHT_MEAL / dietary_preferences (LOW_CARB, LOW_SUGAR, LOW_OIL) are not drawn: the same idea ("ít đường") is both an intent (HEALTHY) and a diet label (LOW_SUGAR).
6. **Is health context confused with food preference?** In the model output, partly: the health head is separate and accurate, but the intent head receives health-condition words as if they were food words ("đường" → DESSERT, "bầu" → LIGHT_MEAL).
7. **Is multi-label output working?** For clear sentences yes (SPICY+NOODLES, NOODLES+SOUP_WARM). It breaks (a) when a negated word turns into an intent (section 10), (b) on long sentences (tc-010), (c) on GENERAL_FOOD co-labelling.
8. **Are post-processing rules hiding model weaknesses?** Yes, in two places (section 10): the "no intent ≥ 0.3 ⇒ UNKNOWN" fallback hides low intent confidence by turning it into rejection, and the "intent ∩ avoid" rule hides a contradiction by deleting the avoid label.
   The "health context rescue" rule (UNKNOWN + health ⇒ valid) **never fired** in test, validation or challenge sets, so it neither helps nor hides anything on these data; the earlier "UNKNOWN for health requests" problem was fixed by the added data, not the rule.

---

## 8. Dataset evidence

| Case | Similar examples in the data? | Contradictions / ambiguity | Class size | Lexical overlap / what the model was asked to infer |
|---|---|---|---|---|
| tc-003 phở nóng | Yes: `trời mưa nên mình muốn tô phở nóng` (NOODLES+SOUP_WARM) | Test expectation contradicts it | NOODLES 53, SOUP_WARM 50 | "nóng" ⇒ SOUP_WARM is correctly learned |
| tc-010 bún + đạm | Phrase yes (`cần bún nhiều đạm` works); **combination NOODLES∧HIGH_PROTEIN = 0** | — | HIGH_PROTEIN 33 (24 train), smallest food intent | Model must combine two rare-pair labels in a long sentence it never saw |
| tc-013 price-only | 12 price-only lines but 3 different labels | **Yes** (GENERAL_FOOD / BUDGET / SURPRISE_ME) | BUDGET 39 | Label rule undefined |
| tc-018 gần + quận | Only 2 lines | **Yes** (NEARBY vs no NEARBY) | NEARBY 36 | Undefined whether location words trigger NEARBY |
| tc-020 bánh mì | 12 "bánh mì" lines, all BREAD_SNACK | No contradiction | BREAD_SNACK 32 (22 train) | Token "mì" shared with NOODLES (53 examples) |
| tc-027/028 avoid | 22/58 avoid-sentences are GENERAL_FOOD-only | Yes (SURPRISE_ME vs GENERAL_FOOD for "ăn gì cũng được trừ…") | GENERAL_FOOD 88 (largest food class) | Negation words correlate with a placeholder label |
| tc-033 diabetes+đường | Related lines: HEALTHY 6, DESSERT 3, DRINK 2 | **Yes** (diabetes → 7 intents) | HEALTHY 43 | "đường" is both sugar (dessert) and the diabetes word |
| tc-036 pregnancy | 8 lines | **Yes** (pregnancy → 5 intents) | — | The dataset never taught which intent a pregnancy request maps to |
| tc-040 "gợi ý gì đi" | No bare-suggestion example | Short "…đi" lines are UNKNOWN | GENERAL_FOOD 88, UNKNOWN 120 | Model must generalise a 4-token sentence |
| tc-041 gì cũng được | 23 "cũng được" lines | **Yes** (`cái nào cũng được hết trơn` UNKNOWN vs `tôi muốn ăn gì cũng được` SURPRISE_ME) | SURPRISE_ME 41 | Undefined policy for content-free "anything" |
| tc-052 cơm cháo/tình yêu | 33 "cơm" lines, 91% RICE, only 1 UNKNOWN in train | — | RICE 47; UNKNOWN traps with "cơm" = 2 (1 train, 1 validation) | Model must infer "statement ≠ request"; never contrasted in the data |

General observations:
- **Class sizes:** per-intent examples 32–88 (train 22–62). With ~3–4 times fewer examples for most intents than for GENERAL_FOOD/UNKNOWN, rare combinations never appear.
- **Almost all multi-intent combinations occur ≤ 3 times**; the model has to compose labels it has hardly seen.
- **Template-like data:** the same pattern repeats ("mình muốn ăn X", "có X không") so the model sees few distinct syntactic frames; sentences containing negation, comparison, statements-with-food-words and long multi-constraint sentences are rare.
- **Contradictory labels exist in the data** for: price-only, gần+location, "ăn gì cũng được/ cái nào cũng được", health-condition-only requests, "ít đường". These are label-policy gaps, not typos; they put a floor under achievable accuracy.
- **Excessive lexical overlap with UNKNOWN traps:** food words appear in 24 UNKNOWN training sentences, but the traps are mostly "ăn …" idioms, not food nouns.
- **The model is asked to infer things the dataset never taught:** "statement vs request" for food nouns, negation scope ("đừng cay" ≠ SPICY), the mapping health-condition → intent, and NOODLES+HIGH_PROTEIN.

---

## 9. Evaluation integrity

Facts about how v0.1 was produced (from the project history):

1. The 55 challenge cases were written **before** any model was trained or evaluated.
2. The first V0 training/evaluation (780 samples) was run; its 12 challenge failures and 41 test-split errors were then **inspected**.
3. 60 samples (`dataset/raw/source/07_additions_v0_1.txt`; the net growth was 57 because 3 lines that duplicated the two motivating cases had been removed first) were written **after** that inspection, explicitly targeting the failure types seen ("health requests rejected as UNKNOWN, avoid-only requests rejected as UNKNOWN, weak GENERAL_FOOD / SURPRISE_ME, weak no-diacritic text"). Some of the post-processing rules and
   validation checks were added at the same time.
4. `tc-012` was **edited** after seeing it fail (its original wording contradicted its own label), and the edited text is a near-duplicate of a V0.1 training line.
5. Adding data **re-shuffled the split** (the builder shuffles per intent group with a fixed seed, so any added line moves other lines between train/validation/test). The current test split is therefore not the same 116-sample test set as in V0, and the model that was trained earlier saw different data. No *current* split overlaps with another (validator: 0 duplicates/leaks), but a person who saw the old test errors wrote the new samples.
6. `tests/test_cases.json` leakage check only tests exact normalised duplicates; near-duplicates were never checked before this report.

Classification of the 55 challenge cases (my manual review of nearest dataset neighbours; character-similarity numbers alone are unreliable for short Vietnamese sentences, so I only call a pair a near-duplicate after reading both):

**A. Clean original cases** (no near-twin that was written after inspection; behaviour is a fair signal): the remaining cases — roughly 35–40 of 55 after removing B and C below, including most of the 12 failures (tc-003, 010, 013, 018, 020, 027, 028, 040, 041, 052).

**B. Cases influenced by later debugging** (a V0.1 sample or a post-hoc edit targets the same sentence type):
- **tc-012** — text edited after failure; near-duplicate of V0.1 train line `ví mình còn đúng 20 nghìn, mua được gì không`.
- **tc-019** "ở cau giay thi an gi duoc nhi" — V0.1 added `toi nay an gi o cau giay nhi` and a series of no-diacritic + quận lines right after this case failed. Now passes.
- **tc-029** "mình sợ ngậy, đừng cho món chiên" — V0.1 added a series of avoid-only requests (`tránh giúp mình đồ nhiều dầu`, `ngán ngọt… đừng gợi ý đồ ngọt`). Now passes.
- **tc-011** (ít đường + quận), **tc-033 / tc-036** (health) — *probably* influenced: V0.1 added health-context and "ít đường" lines (`bụng đang quặn…`, `đường huyết mình hay tăng…`) when these cases were known failures; 011 now passes, 033/036 still fail. I cannot reconstruct exactly which sentence was written for which case.
- **tc-027, tc-028, tc-013, tc-018, tc-003** — failing or passing for reasons unrelated to those additions, but V0.1 contains avoid-only / price-only / no-diacritic lines that are close in *type* (`ví mình còn đúng 20 nghìn`, `đồ ăn nào cũng được trừ thịt heo`).
Treat 011, 012, 019, 029 passes as **not blind**.

**C. Cases that may no longer be fully blind (near-duplicates of dataset sentences, independent of debugging):**
Because the challenge set and the dataset were authored by the same hand in the same session, several cases are re-phrasings of dataset lines:
- tc-031 "mình muốn ăn nhẹ vì hôm nay bụng không ổn" ↔ test-split `tôi muốn ăn nhẹ vì hôm nay bụng không ổn` (only "mình"/"tôi" differs).
- tc-008 ↔ `đau dạ dày mà muốn ăn cay dưới 50k ở Cầu Giấy` and the removed `Tối nay mình muốn ăn cay dưới 50k ở Cầu Giấy`.
- tc-016 ↔ `bữa tối cho hai người không quá 120k`; tc-025 ↔ `chế độ ăn ít tinh bột, hôm nay muốn salad`; tc-024 ↔ `mình ăn thuần chay, không dùng mật ong`; tc-007 ↔ `gi cung duoc, ban chon di`;
  tc-021 ↔ `sớm mai mình cần cái gì ăn nhanh trước giờ làm`; tc-013 ↔ `cho mình túi chay giá 45.000đ trở xuống` (same template, different food).
- **The two motivating cases are not blind:** the exact sentences were removed from the dataset (that part is clean), but close paraphrases remain.
  `tôi thèm ăn cứt` ↔ `thèm ăn cut` (test split), `mình muốn ăn phân`, `nay thèm ăn đất quá`, `mình thèm ăn nước tiểu`;
  `tôi muốn ăn cay nhưng tôi bị đau dạ dày` ↔ `mình bị viêm dạ dày nhưng vẫn thèm đồ cay`, `muốn ăn cay mà dạ dày mình không tốt lắm`, `đang bị đau dạ dày nhưng muốn ăn mì cay, có sao không`, `đau dạ dày mà muốn ăn cay dưới 50k ở Cầu Giấy`.
  Passing them shows the model handles the *family*, not that it generalises to unseen phrasings.
- A crude similarity scan (with the limits above) flags 7 of 55 cases at ≥ 0.8 and 26 at ≥ 0.7; I confirmed by reading that roughly 8–10 are genuine re-phrasings.

**Test split (125):** 7 of its sentences come from the post-inspection file 07 (`cho minh do an nhe, dung cay`, `da day mình yếu lắm…`, `mình bị đau dạ dày, bữa trưa…`, `tránh giúp mình đồ nhiều dầu`, `đừng cho hành phi vào nhé`, `mình không có ý kiến gì, cứ chọn bừa một túi`, `mở blind bag cho vui…`) — their *types* were chosen knowing the earlier errors. The test split also
contains sentence families that straddle splits (e.g. all "gì cũng được …" and "dưới/không quá Nk" templates), which inflates scores.

**Other integrity issues:**
- **Validation is used for early stopping/model choice** (reported best validation score 0.8654 ≈ 0.8639 etc.); it is not an unbiased estimate.
- **Unit tests 16/16 prove little about model quality:** 13 tests use synthetic probabilities; the 3 model tests are exactly the motivating cases.
- **Constraint-extraction numbers (price 98.1%, location 100%) rest on 5 and 3 labelled test sentences**, and the regex parser was developed while reading those labels (0 disagreements with gold on all 837 sentences means the parser was fitted to the data; it is not evidence it generalises).
- **Small test set (125; most intents have 4–10 positives):** one sentence moves an intent's F1 by 5–25 points. Do not compare intents by F1.
- **Strict set-equality scoring** counts a harmless extra label the same as a harmful wrong label.

---

## 10. Extra findings not visible in the 12 failures

These came out of the investigation; they matter more than several of the 12 listed failures.

### 10.1 Negation turns the negated word into an intent — and a post-processing rule hides the contradiction  **(HIGH)**
Raw model outputs (read-only probes and existing test/validation sentences):

| Sentence | Raw intent | Raw avoid | Final output |
|---|---|---|---|
| gì cũng được, miễn là đừng cay | SPICY 0.65 | SPICY 0.99 | intent `[SPICY]`, avoid `[]` |
| tuỳ bạn nhưng đừng quá cay nhé | SPICY 0.90 | SPICY 0.86 | intent `[SPICY]`, avoid `[]` |
| mình ghét đồ cay, mystery bag có bị cay không | SPICY 0.97 | SPICY 0.79 | intent `[SPICY, MYSTERY_BAG_INFO]`, avoid `[]` |
| cho minh do an nhe, dung cay *(test split)* | SPICY | — | `[SPICY]` (gold LIGHT_MEAL) |
| cho mình cơm, nhưng không thịt bò *(test)* | VEGETARIAN, HIGH_PROTEIN | — | gold RICE |
| mình đang theo keto, đừng cho cơm *(test)* | VEGETARIAN, RICE | — | gold HEALTHY |

The model treats a negated food word as if the user asked for it. In `build_output`, the rule "drop avoid labels that equal an intent" then **deletes the correct `avoid=SPICY`**, so a user who says "đừng cay" ends up with *intent SPICY and nothing to avoid* — the meaning is inverted and
the contradiction that would have flagged the problem is gone. The rule fired 4 times across validation/challenge. (Contrast: `mình không ăn cay được` → GENERAL_FOOD + avoid SPICY, correct.) Root cause: the training data (and the validator) forbid
SPICY∧avoid-SPICY, and there are very few "đừng/không + food noun" examples whose intent is *not* that noun; the model cannot learn negation scope from ~20 examples.

### 10.2 Most UNKNOWN false positives come from a fallback rule, not from the UNKNOWN head  **(HIGH)**
See 5.2: 8/8 test-split and 3/4 validation-split false positives had P(UNKNOWN) ≤ 0.13. Rule: if no intent ≥ 0.5 and the best is < 0.3 ⇒ UNKNOWN. On the test split 16 sentences had no intent ≥ 0.5 and were not rejected by the UNKNOWN head / blocking flags: 8 became a *wrong* UNKNOWN; 4 became a *correct* UNKNOWN (`giá vé xem phim hôm nay 50k đúng không`, `hủy đơn hàng của tôi`, `mình thèm ăn nước tiểu`, `nay thèm ăn đất quá`); 4 resolved to an intent (2 right, 2 wrong).
Two consequences: (1) the UNKNOWN metric currently measures "UNKNOWN head + intent uncertainty" together and they should be evaluated separately; (2) the two NON_FOOD sentences above were **not** caught by the UNKNOWN head or the NON_FOOD flag (both < 0.5) — they were caught only because the model was unsure of any intent, so the "non-food item" protection is less robust than the 17-example coverage suggests.

### 10.3 Tokenisation / preprocessing inconsistency with PhoBERT  **(MEDIUM, confounder)**
PhoBERT's tokenizer does not split punctuation. A glued comma breaks the preceding syllable into rare pieces: `đường,` → `đườ@@ ng@@`; `hết,` → `h@@ ế@@ t@@`; `Đa,` → `Đa@@ ,`.
- **238 of 837** dataset sentences have punctuation glued to a word and tokenise differently from the same sentence with spaced punctuation; **20 of 55** challenge cases are affected (including failures tc-010, 013, 020, 028, 033, 036, 041).
- The trained model never saw the spaced form, so it learned the glued form; spacing the punctuation (**probe**) changes some predictions a lot: tc-033 goes from DESSERT to UNKNOWN. This shows the model's behaviour on tc-033 is **brittle**, not that spacing is the fix (tc-020 and tc-041 do not change).
- The other known preprocessing limitation (README): PhoBERT expects word-segmented input; raw syllables are used. Rare tokens (`ram@@ en`, `cành`) are fragmented.
- Mean pooling + LayerNorm were added after the first training failed to learn; the summed training loss falls to ~0.2 per epoch while validation intent micro-F1 stays around 0.81 — consistent with over-fitting to the templates of 587 training sentences (this is an interpretation, not a tested claim).

### 10.4 The "health rescue" rule never fired
In test, validation and challenge sets the rule `UNKNOWN + health context + no blocking flag ⇒ valid` fired **0** times, so it is unproven (and unneeded on this data).

### 10.5 Instability of the pass count
Pass count 43/55 both before and after V0.1, with different failing cases (section 1). Differences of ±4 cases are within run-to-run noise for a model trained on 587 sentences; I did not measure seed variance (no retraining allowed), so any improvement claim for v0.2 must be tested over several seeds.

---

## 11. Recommended fixes for v0.2 (proposals only — nothing implemented)

### Priority 1 — Must fix
1. **Evaluation redesign.** Build a *new blind* challenge set written by someone who has not seen the dataset or these errors (at least 150 cases, a quarter being hard negatives); freeze it before any v0.2 work; report seed variance (≥3 seeds); split the dataset by sentence *family/template*, not random per intent; report UNKNOWN-head and fallback-rule decisions separately; add a soft metric (per-label F1 + "harmful error" rate) next to strict exact match. (Evidence: sections 1, 9.)
2. **Fix the label policy before adding data.** Write explicit guidelines and re-label for: (a) GENERAL_FOOD vs "constraint only" — probably split group 1 (vague) from groups 2/3; (b) price-only requests; (c) "gần + location" and NEARBY; (d) "gì cũng được" vs UNKNOWN vs SURPRISE_ME; (e) health-condition-only requests (which intent, or a dedicated one); (f) HEALTHY vs LIGHT_MEAL vs dietary_preferences (`ít đường`); (g) "nóng + phở" multi-label convention. Each is currently contradictory in the data (section 8). Add a validator rule that enforces whichever policy is chosen.
3. **Negation handling.** Add a systematic set of negation sentences ("đừng/không/miễn là không + food noun") for every avoid label, with the negated item *not* as an intent, and add hard-negative evaluation for them; reconsider the rule that deletes `avoid` when it equals an intent (it masks the error and inverts the meaning). (Section 10.1.)
4. **UNKNOWN hard negatives for food nouns in non-requests** ("cơm áo gạo tiền", "cơm cháo gì cũng chẳng bằng tình yêu", proverbs, jokes, statements, questions about food facts), with matching *minimal pairs* for the valid request ("muốn ăn cơm"), so the model must learn request-vs-mention. Avoid splitting the only twins into validation. (Section 4.)
5. **Separate "UNKNOWN" from "unsure which intent".** The fallback rule currently converts low intent confidence into rejection. Decide a distinct outcome (e.g. fall back to GENERAL_FOOD/CLARIFICATION when P(UNKNOWN) is low) — to be tested, not assumed — and evaluate UNKNOWN precision with and without it. (Sections 5.2, 10.2.)

### Priority 2 — Should fix
6. **Dataset expansion with diversity, not volume:** more distinct syntactic frames (statements, negations, comparisons, longer multi-constraint sentences, slang/regional words, conversational fillers), more examples for intents with ≤ 25 train sentences (HIGH_PROTEIN, DRINK, FILLING, BREAD_SNACK, SEAFOOD), co-occurrence pairs that never appear (NOODLES∧HIGH_PROTEIN, SOUP_WARM∧SPICY, SEAFOOD∧RICE/NOODLES), and multiple independent authors.
7. **Preprocessing:** make punctuation handling consistent between training and inference (space out punctuation, or normalise it), and evaluate a word-segmenter (e.g. `underthesea`/VnCoreNLP) as PhoBERT expects; normalise common slang ("cành", "ko", "k", "đc") — always re-evaluate on the blind set, and note that the same normalisation must be used in training and in `predict.py`.
8. **Model configuration:** the heads are independent sigmoids, so UNKNOWN can coexist with high food probabilities and vice versa; consider a joint decision (e.g. UNKNOWN vs valid first, then intents), per-label calibration/thresholds on a validation set, and checkpoint choice by a metric that includes UNKNOWN precision. Compare against a trivial baseline (TF-IDF + logistic regression) so the benefit of PhoBERT is known.
9. **Enforce structural constraints at inference or in training:** GENERAL_FOOD exclusive with other intents (as labelled); MYSTERY_BAG_INFO/UNKNOWN exclusivity already exists.
10. **Health-driven requests:** add paired examples (explicit food + health vs health only) and decide the expected output for the health-only case, since downstream recommendation needs a defined intent.

### Priority 3 — Optional
11. Add `food-safety requirement` (cooked thoroughly, no raw) or similar to the taxonomy if the product wants pregnancy/allergy-aware recommendations.
12. Extend constraint parsers (number words "năm chục", "triệu rưỡi", landmarks) — only after the blind set shows real gaps; current extraction is not a bottleneck (0 constraint failures).
13. Report calibration (ECE) and per-label confusion between GENERAL_FOOD / SURPRISE_ME / UNKNOWN as dashboards in `reports/evaluation.md`.
14. Re-examine the 0.5 thresholds and the 0.3 `MIN_INTENT_CONFIDENCE` value on a held-out calibration split (not on the test set).

No change is recommended on the evidence for: price/location extraction (0 constraint failures; but see the caveat in section 9) and the health-context head. The NON_FOOD_ITEM protection should be *re-measured* on the blind set rather than assumed (section 10.2).
