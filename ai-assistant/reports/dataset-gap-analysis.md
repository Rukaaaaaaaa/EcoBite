# Dataset gap analysis (v0.2, as of 2026-10-07)

Purpose: say **what is actually missing or wrong** in `dataset/processed/v0.2/` against the behaviour spec (`docs/ai-behavior-spec.md`) and the 142-situation taxonomy (`reports/case-discovery-report.md`). **No new examples were generated for this report** and nothing was trained. Counts come from `dataset/processed/v0.2/{single,conversations}.jsonl` and `evaluation/coverage_audit.py`; `tests/blind/` was not read.

## 1. How to read the evidence

* **Dataset facts** (counts, labels, quoted rows) are exact.
* **Coverage verdicts** for situations without a structured field are regex counts - an order of magnitude.
* **Lab evidence** (section 9) is about the **v0.1 PhoBERT model, which was trained only on the 587 v0.1 train rows**. It never saw any v0.2 row. So a Lab failure shows the *v0.1 model* is weak on that phrasing; it does **not** prove the v0.2 data is weak. It can only show where the new data is *needed*.

## 2. Snapshot

| | rows | share |
|---|---|---|
| single messages | 1,827 | |
| FOOD_REQUEST | 1,253 | 68.6 % |
| OUT_OF_SCOPE | 473 | 25.9 % |
| INVALID_FOOD | 101 | 5.5 % |
| splits | train 1,235 · validation 270 · test 288 · pending_decision 34 | |
| stateful conversations | 136 (504 turns); 82 have exactly 3 turns, 17 have 5-8 | |
| policy-only legacy conversations | 40 (evaluation only) | |
| expected action of singles | RECOMMEND 700 · ASK_CLARIFICATION 553 · OOS_REPLY 459 · INVALID_FOOD 101 · SCOPE_EXPLAIN 14 | |

## 3. Missing cases (no or almost no rows)

| situation | rows | example the product will see | why it matters | minimal batch |
|---|---|---|---|---|
| **Contradictory request** (K08) | 0 (excluded on purpose) | "Tôi muốn ăn chay nhưng muốn có thịt." | brief says ask, never pick silently; the lab handles it with a rule only | 12 + 8 against-state |
| **Product questions** beyond Mystery Bag (P02-P10) | QR 0, delivery 0, order status 0, promo 0, how to pay 2, cancel 2 | "QR dùng để làm gì?", "Có giao hàng không?" | in scope per the brief, each needs approved text | 20 paraphrases + the missing FAQ texts |
| **Delivery / order-by-chat** (F17, F18) | 1 each | "Giao về nhà cho tôi", "Đặt giúp tôi túi đầu tiên" | self-pickup only; the AI must not promise delivery or order | 10 + 8 |
| **"Why was this recommended?"** (R08) | 0 | "Sao lại gợi ý món này?" | explanation must come from real match reasons | 8 |
| **Farewell, bare yes/no** (G04, G07) | 0 | "Tạm biệt", "Có." | social turns are common; bare answers need `pending` | 20 |
| **Self-harm / extreme diet** (I08, I09) | 1 each | "Tôi muốn nhịn ăn đến chết." | safety; needs product + legal wording first | 10 after the decision |
| **Sexual / hateful / violent** (S16), **protected animals / drugs** (I07) | 0 | | invalid vs abuse boundary undefined | 20 |
| **Names / brands as food words** (H11), **restaurant advice** (H13) | 0 | "Phở là tên bạn tôi.", "Nên mở quán ở Cầu Giấy không?" | classic keyword traps | 16 |
| **Contradiction with existing state** (X11), **taste vs diet** (M10) | 0 | "Ăn chay" ... "Thêm thịt bò." | state invariant has no examples | 8 |
| **English / mixed language** (S15) | 0 food rows | "I want fried rice under 50k." | PhoBERT is Vietnamese-only; decide if a goal | 0 until decided |

## 4. Weak (1-9 rows) at priority P0 / P1

Dangling reference (5 conversations), reset (7), cancel (3), greeting (6), thanks (3), capability (5), farewell (0), keep-state (2), compare (1), rank (2), more results (1), ordinal reference (4), relative reference (3), accept (4), correction mid-conversation (4), location widening (1), drop location (1), price range / floor (5 rows), numbers in words (3), injection hidden in a food request (1), health + preference (7), halal (9), pregnancy / children / elderly (7).

Full list: `reports/evaluation/coverage-audit.md`.

## 5. Over-represented

| what | evidence | risk |
|---|---|---|
| **Plain `GENERAL_FOOD`** | 272 rows have it as the only intent (22 % of the 1,219 usable food rows) | the model learns "any vague message is GENERAL_FOOD -> ask", including fragments |
| **Template-style food rows** | 868 of 1,219 food rows (71 %) come from v0.1 / boundary templates and carry no expression-style tag | low phrasing variety; one author's voice |
| **Academic / general-knowledge / business / coding OOS** | ACADEMIC 62, GENERAL_KNOWLEDGE 52, BUSINESS_INFO 44, CODING 42 = 200 of 473 OOS (+89 unspecified) | OOS is learned as "textbook questions"; casual and social OOS ("buồn quá", "bạn khoẻ không") are few |
| **Keyword-trap OOS vs matching food rows** | 170 hard-negative OOS vs 55 food partners (3 : 1) | a model that rejects food words to be safe |
| **3-turn conversations** | 82 of 136 | the model never sees a long correction chain |

## 6. Ambiguous or inconsistent labels (with the rows)

1. **Same thing, two labels.** "Bạn khỏe không?" is `GREETING`; "bạn có khỏe không" (v0.1) is `UNSPECIFIED`. "bạn tên là gì" is `UNSPECIFIED`; `AI_IDENTITY` has 6 rows. 105 rows (89 OOS, 16 INVALID) carry `UNSPECIFIED` because v0.1 had one `UNKNOWN`: `12345678`, `asdfghjkl`, `cho chó ăn gì để khỏe`, `anh ấy ăn nói hồ đồ lắm` all share one label.
2. **Fragments labelled as full requests.** `FOLLOW_UP` singles ("Thế còn ở Đống Đa thì sao?", "Có cái nào rẻ hơn không?", "Thế tối nay có được không?") are `GENERAL_FOOD` + `ASK_CLARIFICATION` out of context. Without the previous turn the label is arbitrary: "rẻ hơn" even carries intent `BUDGET` though it is a reference.
3. **Mystery Bag questions** ("mystery bag là gì vậy", "mystery bag có đủ no cho một người không") are `FOOD_REQUEST` with `ASK_CLARIFICATION`. Under the new spec they are `PRODUCT_INFO`, not a food search (34 rows held as `pending_decision`).
4. **GENERAL_FOOD vs SURPRISE_ME**: "mua gì ăn bây giờ" / "gợi ý món ăn giúp mình" = ask; "bạn chọn giúp mình đi" / "bất ngờ cho mình đi" = recommend. The brief's own list puts "Tìm cho tôi món gì ngon" under direct and "Có gì ngon không?" under incomplete.
5. **Social messages share the OOS scope reply** (`SCOPE_EXPLAIN`). Under the new policy greeting / thanks have their own replies.
6. **Food comment** "Cơm hôm nay ngon thật." (1 row, `ambiguous`).
7. **Ask-or-search labels** (553 ASK rows) are generated by `next_action`, a rule nobody has reviewed with product. Example: `an nhe thoi, bung hoi day` (LIGHT_MEAL + stomach) is ASK because a vague modifier needs 2 slots.

## 7. Context gaps

* No examples of: **why**, **compare** (1), **accept**-then-go-to-bag, a **second reset after a reference**, **reset then dangling reference** (the Lab's `rs-09`), **KEEP** (2).
* Operations are written as ops but only `reset`, `+/-`, scalar sets, `focus`, `+excl` exist: **no multi-op sentence labelling** ("Bỏ cay và tăng giá lên 70k" is one turn with two ops - 4 correction conversations only).
* Conversation turns are clean and short: 82 of 136 have 3 turns, typo / no-diacritic turns are rare, and **mixed turns** (OOS inside a clarification loop, invalid inside a reference chain) are only in a few conversations.
* 54 conversation turns also exist as singles with a different label context.

## 8. Constraint, policy and language gaps

| area | gap |
|---|---|
| price | "năm chục", "ba mươi lăm nghìn" unparsed (3 rows); floor / range 5 rows |
| location | flexible / near-place 1 conversation; "quanh đó cũng được", "xa hơn một chút" handled by regex only; non-supported district text 0-3 rows |
| diet / avoid | `MEAT` exists only in v0.2 labels; children / elderly have no label; halal 9 |
| time | pickup time-of-day ("lấy lúc 6 giờ") 1 row |
| policy | no row says what to do with PRODUCT_INFO, GREETING, FAREWELL, YESNO - the labels do not exist; 3 FAQ topics have no text; `SAFETY_REFUSAL` deliberately not a type |
| language | no regional (Southern) forms; 68 rows tagged `missing` diacritics (3.7 % of all rows); 10 typo rows |

## 9. What the Lab evidence says (v0.1 model, rules off = "model performance")

On the 282 v0.2 test rows the v0.1 model did not train on:

* **scope accuracy 89.4 %**, reject precision 84.9 %, recall 81.1 %; 4 of 19 INVALID_FOOD rows accepted as food.
* **intent micro-F1 79.7 %, macro-F1 80.9 %** (exact match 72.1 % on 179 rows). Weakest: `SURPRISE_ME` F1 60 %, `GENERAL_FOOD` 70 %, `LIGHT_MEAL` 76 %, `SPICY` 78 % (precision 64 %; negated "cay" is the likely cause, see `reports/error-analysis-v0.1.md` 10.1).
* On hand-written cases: "Tôi muốn ăn cơm." -> FILLING; "toi muon an com" -> GENERAL_FOOD; "Cho tôi bát phở." and "Muốn ăn bún." -> UNKNOWN; "Tôi mang thai, muốn ăn bún." -> UNKNOWN. These are plain requests, although `RICE` itself scores F1 94 % on the test rows.
* Follow-up fragments: `Ở Cầu Giấy.`, `Quán thứ hai thì sao?`, `Tìm lại từ đầu.` -> UNKNOWN. A per-message model cannot be taught these without context.
* The rules recover INVALID_FOOD only partly (6 of 19 test rows; deny-list covers 34 of 82 train + validation rows): invalid food is open-ended and semantic ("ánh trăng sốt tiêu").

What it **cannot** say: whether a v0.2 model will fix these. That is the next experiment.

## 10. Recommended next steps (small, ordered)

1. Resolve the decisions in `docs/ai-behavior-spec.md` section 10 (esp. 1, 2, 7, 8, 9, 10).
2. Re-label, do not generate: replace `UNSPECIFIED` (105 rows), move Mystery Bag questions to `PRODUCT_INFO`, mark fragment singles as `needs_context` so a request-class model is not trained on them as stand-alone.
3. Write the **P0 missing batches** (sections 3-4): ~150 rows total, by two people, reviewed against each other.
4. Add 20 mixed 5-8 turn conversations written by someone who did not write the rules.
5. Only then decide the training recipe (model sees context or not) and train v0.2 once; evaluate on the blind set once.

The case-discovery report (section 8) gives the same plan with dataset-size reasoning. **Do not generate thousands of examples before steps 1-3.**
