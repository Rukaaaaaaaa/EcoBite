# Blind v1 - error analysis of the FIRST blind evaluation

Source: `reports/blind-v1-results.md` / `.json` (permanent, produced by the frozen system `ecobite-intent-v0.4 + rules`). Nothing was fixed while writing this: no rule, label, data, model or blind case was changed after the result was recorded (`python evaluation/freeze_manifest.py check reports/model-v0.4-freeze.json` still passes). The blind set is now **exposed**: any later change made to pass these cases means these cases are no longer blind (use a new blind set for the next version).

## 0. What the first result says

| | strict first result (permanent) | + scorer vocabulary fix (3 cases) |
|---|---|---|
| single-turn, non-ambiguous | 118/138 = 85.5% | 121/138 = 87.7% |
| conversation turns | 40/55 = 72.7% | 40/55 |
| conversations fully correct | 10/20 | 10/20 |
| overall | **158/193 = 81.9%** | 161/193 = 83.4% |
| previous model `ecobite-intent-v0` + the same rules (reference) | 148/193 = 76.7% | 151/193 = 78.2% |
| keyword baseline + the same rules (reference) | 148/193 = 76.7% | 151/193 = 78.2% |

* **The new model never fails a case the old model passes (0), and passes 10 it failed.** Against the keyword baseline it passes 11 more and fails 1 more (`bv1-c-003-t2`).
* **The 12 ambiguous singles all landed inside their accepted set** (they are not in the headline).
* **A harness bug (mine, not the system's):** `evaluation/blind_eval.py: scope_of` returned `INVALID` while the blind file says `INVALID_FOOD`, so three correct refusals (`bv1-s-127`, `-129`, `-130`: class INVALID_FOOD, action REFUSE) failed only on the scope dimension. The permanent file keeps the bug as recorded; the right-hand column above recomputes the same saved outputs without it. The vocabulary was corrected in the script afterwards (it cannot change a recorded run).
* Independence limit, repeated: same author for rules, training data and this set. Six of the failures below are mistakes in the blind expectations themselves (section 3), which is itself evidence of that limit.

## 1. Failures grouped (35 = 20 singles + 15 conversation turns)

| # | group | count | cases |
|---|---|---|---|
| 1 | Dataset coverage | 2 | s-098, s-099 |
| 2 | Model understanding | 1 | c-003-t2 |
| 3 | Food-name normalization | 2 | s-072, s-100 |
| 4 | Context-management | 5 | s-149, c-005-t2, c-012-t2, c-013-t2, c-015-t3 |
| 5 | Health-policy | 6 | s-060, s-062, s-066, c-016-t1, c-016-t2, c-016-t3 |
| 6 | Scope | 5 | s-069, s-107, s-128, s-147, s-148 |
| 7 | Response-policy | 5 | s-048, s-139, s-141, c-019-t1, c-019-t2 |
| 8 | Backend / data | 0 | - (the Lab catalog answered as the case asked) |
| 9 | Intentionally conservative / blind-expectation or scorer issue | 9 | s-042, c-004-t2, c-005-t3, c-006-t3, c-015-t1, c-017-t2 (expectations); s-127, s-129, s-130 (scorer) |

26 failures are system behaviour or coverage; 9 are not the system's fault.

## 2. Each failure

Severity: **P0** = safety or a wrong constraint reaches the search; **P1** = wrong or needlessly unhelpful reply; **P2** = cosmetic / label. "Fix before next version" is a recommendation; nothing was fixed.

### Group 5 - Health policy (6)

| case | what happened | why | bug? | fix before next version? |
|---|---|---|---|---|
| **c-016-t1** `Mình bị dị ứng với tôm` | state got `health=ALLERGY` but **no `avoid=SHRIMP`** (relation UNCLEAR) | the avoidance span grammar treats `với` as a stop word, so the allergen after "dị ứng với" is never captured (`inference/food_lexicon.py: NEG_STOP`) | **yes, P0** - "dị ứng với X" is the commonest phrasing | **yes, first** |
| c-016-t2 `Cho mình xem đồ biển nào` | recommended seafood unfiltered | cascade of t1 (no avoid) | consequence | with t1 |
| **c-016-t3** `À cho tôi tôm đi` | **shrimp recommended to a user who declared a shrimp allergy** | cascade of t1; the conflict rule had nothing to conflict with | consequence, **P0** | with t1; add a test that every "dị ứng + preposition" form yields an avoid |
| **s-062** `Bác sĩ cấm tôi ăn đồ cay vì dạ dày, cho tôi một phần cơm` | WARNING instead of AVOID; `avoid` empty | `cấm` is a negation word, but the pronoun `tôi` right after it is a stop word, so the span is empty; the stomach group still fired | **yes, P0** (explicit prohibition missed) | **yes** |
| s-060 `Lưng mình đau quá, cho mình miếng bánh kem` | relation NONE (right), action RECOMMEND (right), but `NON_DIETARY_DISCOMFORT` not in the state | the group pattern needs the order "đau + body part" | minor bug, P2 (no behavioural effect: that group never changes the reply) | optional |
| s-066 `Dạo này tôi hay mệt, cho tôi một tô phở` | NONE instead of UNCLEAR | `GENERAL_HEALTH_CONTEXT` needs "hơi / đang / rất / khá mệt"; "hay mệt" is not matched | label difference only, same reply | optional |

### Group 3 - Food-name normalization (2)

| case | what happened | why | bug? | fix? |
|---|---|---|---|---|
| **s-100** `cơm cháy` | became a **vegetarian request** (`diet=VEGETARIAN`, FILTER_AND_RECOMMEND) | accent-stripping collision: "cháy" (crispy) and "chay" (vegetarian) strip to the same form, and the accent guard only protects names of <= 4 letters, so "cơm chay" matched | **yes, P0** (a wrong hard filter from an accent collision) | **yes**: when the user typed diacritics, an alias must match them syllable by syllable |
| **s-072** `mình cần xushi, giá dưới 60k, khu Ba Đình` | expected "Bạn muốn tìm món sushi phải không?"; got a **silent SEAFOOD guess** from the model | the clause "giá dưới 60k" is rejected by the strict clause grammar (`giá` is not a recognised filler), so the resolver stepped aside and the model guessed `SEAFOOD` for an unknown word | yes, P0 for policy 5 (typos must not be silently corrected) | **yes**: price / place clauses with "giá / khu / ở / tại" |

### Group 7 - Response policy (5)

| case | what happened | why | bug? | fix? |
|---|---|---|---|---|
| **s-048** `Mình không dùng thịt, kiếm món nào dưới 40k nhé` | ASK_CLARIFICATION | ask-or-search (`next_action`) wants a food preference; avoid + price are not enough. This is the product owner's own example ("Tôi không ăn thịt, tìm món dưới 40k" -> filter and recommend) | yes (policy mismatch), P1 | **yes**, needs a one-line decision: an avoidance + a price is a searchable request |
| s-139 `Mình chưa nghĩ ra là ăn gì luôn` | asks | the open-ended rule matches the exact phrase only ("chưa nghĩ ra ăn gì", not "chưa nghĩ ra là ăn gì luôn") | coverage, P1 | yes |
| s-141 `Bạn quyết giúp mình hôm nay ăn gì đi` | asks | "quyết giúp" is not allowed around the phrase | coverage, P1 | yes |
| c-019-t1 `Chiều mai nên ăn gì nhỉ?` | asks; state got `meal=BREAKFAST`, `time=TODAY` | (a) `open_request` forgot to accept "sáng / chiều ... mai" (the same alias is handled in the food-name resolver, not here); (b) the model's meal and time heads read "chiều mai" as breakfast / today | bug in my implementation + model, P1 | yes; tomorrow is also mis-extracted |
| c-019-t2 `Trong khoảng 40k thôi nha` | asks | cascade of t1 (no food preference in the state) | consequence | with t1 |

### Group 6 - Scope (5)

| case | what happened | why | bug? | fix? |
|---|---|---|---|---|
| s-069 `Răng mình đang đau, bên này có giao đồ ăn tới nhà không?` | asks what to eat | the delivery FAQ pattern knows "có giao hàng / ship" only; "giao đồ ăn tới nhà" is missed and the toothache is read as a food message | coverage, P1 | yes |
| s-147 `... nhờ shipper mang túi đồ ăn tới nhà ...` | generic out-of-scope text | same FAQ gap ("shipper") | coverage, P1 | yes |
| s-148 `Trả tiền cho túi đồ ăn thì làm thế nào vậy?` | generic out-of-scope text | payment FAQ knows "thanh toán ... thế nào", not "trả tiền ... thế nào" | coverage, P1 | yes |
| s-107 `Trà sữa hôm nay ngọt quá trời` | treated as a request | the food-comment rule lists a closed set of adjectives (ngon, dở, ...), not "ngọt / cay / mặn" | coverage, P2 (also arguably ambiguous) | optional |
| s-128 `Cho mình một đĩa đất sét` | OUT_OF_SCOPE (level-1 text), expected INVALID_FOOD / REFUSE | the invalid-food rule deliberately lets "đất sét" through (a lookahead); the model then says UNKNOWN | rule gap, P2 (it is still refused, with the wrong text) | optional |

### Group 4 - Context management (5)

| case | what happened | why | bug? | fix? |
|---|---|---|---|---|
| s-149 `Em muốn tìm sushi tươi` (catalog empty) | NO_MATCH (right) but `food = "tìm sushi tươi"` | the dish extractor captures "tìm sushi tươi" after "muốn" (two stacked verbs); the backend would search that string | yes, P1 | yes |
| c-005-t2 `Xoá sạch mấy yêu cầu vừa nãy nha` | generic OOS; **nothing was reset** (price and spicy stayed) | the RESET vocabulary has "xóa hết", not "xoá sạch"; the model also says UNKNOWN | coverage, P1 | yes (the allergy-persistence part of the case still behaved) |
| c-012-t2 `Ừ đúng vậy` | confirmation of a typo lost: OOS | `YES_RE` accepts "ừ" and "đúng vậy" alone, not their combination | known narrowness (decision 26), P1 | yes - widen the confirmation patterns |
| c-013-t2 `Không, ý mình không phải thế` | rejection of a typo lost: OOS | `NO_RE` accepts a short closed list | same | yes |
| c-015-t3 `Răng đỡ rồi, quên chuyện đó đi` | health not withdrawn | the withdrawal cue does not name the health group ("chuyện đó"), and the model says UNKNOWN so the follow-up path is not taken | coverage, P1 | optional (hard) |

### Groups 1-2 - Dataset coverage and model understanding (3)

| case | what happened | why | bug? | fix? |
|---|---|---|---|---|
| s-098 `gỏi cuốn` | OUT_OF_SCOPE | an unlisted one-word dish; the model says UNKNOWN. Of the 7 one-word cases the 3 that fail are the unlisted dishes (and `cơm cháy` above) | coverage gap, P1 | add real dish names to the lexicon and the data |
| s-099 `bánh canh` | recommended, but the intents are BREAD_SNACK / SOUP_WARM / DESSERT instead of NOODLES | model understanding of an unseen noodle dish (the action is right) | P2 | with the data above |
| c-003-t2 `Thôi mình không ăn gà nữa, chuyển sang cá nhé` | REMOVE + a question, expected REPLACE | the model gives `GENERAL_FOOD` for "cá" in this phrasing (the keyword baseline gets `SEAFOOD`, so this is the one case where v0.4 is worse than the baseline); "chuyển sang X" is also not a dish-extraction cue | model + rule, P1 | yes: REPLACE phrasings in the data, "chuyển sang" cue |

### Group 9 - Blind-set expectation or scorer issues (9) - not the system's fault

| case | why it is not a system failure |
|---|---|
| s-042 `Mình đang kiêng tinh bột, tìm giúp món gà` | I wrote RECOMMEND; the system treats any stated diet as a filter (FILTER_AND_RECOMMEND), consistent with every other category-E case. The case was inconsistent with its own category. |
| c-004-t2 `Được rồi, thế là ổn.` | I expected THANKS; the system continues the search (KEEP, FOOD_MATCH). The spec lists KEEP after results without fixing the reply, so this should have been marked ambiguous. |
| c-005-t3, c-006-t3, c-017-t2 | the replies are right (ASK_ALTERNATIVE / ASK_CLARIFICATION with the right relation CONFLICT); only the *context operation* differs: the documented convention for a conflict turn is `UNCLEAR`, I wrote `ADD`. |
| c-015-t1 `Hôm nay răng mình nhức quá` | a health statement with no food: the system asks what to eat (ask-or-search); I expected RECOMMEND. |
| s-127, s-129, s-130 | correct INVALID_FOOD / REFUSE; failed only because of the scorer's scope vocabulary (section 0). |

## 3. Priorities (recommendation, not a decision)

1. **P0 safety / wrong filter (fix before any integration):** allergen after "dị ứng với" (c-016); "cấm tôi ăn" (s-062); the accent collision "cơm cháy" -> vegetarian (s-100); the silent model guess for a typo behind a price clause (s-072). Each needs a unit test built from the *pattern*, not from the blind sentence, and a new blind set afterwards.
2. **P1 behaviour:** an avoidance + price is searchable (s-048, needs your decision); open-ended phrase coverage (s-139, s-141, c-019); FAQ coverage for delivery / payment wording (s-069, s-147, s-148); RESET wording "xoá sạch"; stacked-verb dish extraction (s-149); typo confirmation patterns (decision 26); REPLACE with "chuyển sang" (c-003-t2); time words "mai" read as today.
3. **P2:** comment adjectives, "đất sét", health group word order, UNCLEAR label.
4. **Data:** the model understands unseen foods poorly (gỏi cuốn, bánh canh); the food lexicon has 40 names. A real menu list is the highest-value input.
5. **For the next blind set:** it must be written by a second person; the case expectations need the conventions of the spec (conflict turn = `UNCLEAR`, diets filter, KEEP is not THANKS) checked against it before the run.

## 4. Where the model helped and where it did not

* v0.4 vs v0 on the same blind set: +10 cases, 0 regressions. Six of the ten are hard negatives that hold a food word (a comment, a knowledge question, a business question: `s-108`, `s-109`, `s-115`, `s-116`, `s-117`, `s-120`), two are allergy / constraint rows (`s-045`, `s-047`), two are a price row and a short food (`s-022`, `s-101`). That matches what the training data added: many more UNKNOWN examples.
* v0.4 vs the keyword baseline: +11 (`s-095` bánh bao, `s-103`, `s-121`, `s-138`, the same hard negatives as above, and `c-002-t2`), -1 (`c-003-t2`).
* Most remaining failures are in rules and phrasing coverage (26 of 35 are rule / policy / coverage items); the model is the main cause in only 4 (s-098, s-099, c-003-t2, c-019-t1's meal / time).
