# Lab bug log

Findings from the first full Lab run (2026-10-07, `reports/evaluation/lab-eval-latest.md`). Layer: **M** model (v0.1 PhoBERT) · **R** rule · **C** context manager · **P** policy · **K** catalog/backend · **D** data/label. Severity: **H** a user is wrongly refused, wrongly served, or safety is at stake · **M** wrong but recoverable · **L** cosmetic or rare.

Status: `open` = needs a decision or the v0.2 model; `fixed` = found by the Lab and fixed in a rule, with a regression test.

## Found by the Lab

| id | sentence(s) | expected | actual | layer | sev | status |
|---|---|---|---|---|---|---|
| LB-01 | "Tôi muốn ăn cơm." | FOOD_MATCH, intent RICE | intent FILLING -> CLARIFICATION | M | H | open (v0.2 model) |
| LB-02 | "toi muon an com" | FOOD_MATCH, RICE | GENERAL_FOOD -> asks | M | M | open |
| LB-03 | "Cho tôi bát phở." / "Muốn ăn bún." | FOOD_MATCH | UNKNOWN -> out-of-scope reply (a plain request refused) | M | H | open |
| LB-04 | "Tôi mang thai, muốn ăn bún." | FOOD with caution | UNKNOWN -> refused (health must not cause rejection) | M | H | open |
| LB-05 | "Tôi không biết ăn gì, bạn chọn đi." / "Tôi muốn một túi mù cho bữa tối." | FOOD_MATCH, no question | GENERAL_FOOD (P=1.0 / 0.57) instead of SURPRISE_ME -> CLARIFICATION (freedom request asked a question) | M | H | open |
| LB-06 | "Tôi muốn ăn cơm, dưới 50k, không cay, gần Cầu Giấy, ăn tối." | all five constraints | whole message rejected: P(UNKNOWN)=0.00 but no intent reaches 0.3, so the **fallback rule** (error analysis 10.2), not the UNKNOWN head, says UNKNOWN | M | H | open |
| LB-07 | "Cho mình đặt ramen." / "Tôi muốn ăn món Ethiopia." | NO_MATCH | OUT_OF_SCOPE (valid dish of an uncommon cuisine called "wrong question"); P(UNKNOWN)=0.002, again the 0.3 fallback rule | M | H | open |
| LB-08 | "Ở Cầu Giấy." / "Quán thứ hai thì sao?" / "Tìm lại từ đầu." | follow-up of the open request | model says UNKNOWN; only the context fallback rescues them, and only inside an active conversation or for a dangling reference | M | M | open (architecture decision) |
| LB-09 | invalid food outside the deny-list ("ánh trăng sốt tiêu", "nỗi buồn nướng muối ớt") | INVALID_FOOD | rules recognise 34 of 82 train+validation rows and 6 of 19 test rows; the rest become OOS or FOOD | R/D | H | open (needs a learned classifier + data) |
| LB-10 | "Món nào dưới 5k?" / "Tôi muốn ăn tối ở Hải Phòng." | NO_MATCH | CLARIFICATION: ask-or-search asks before the catalog is consulted | P | M | open (decision 8) |
| LB-11 | "Dưới năm chục thôi, cơm gà." | price 50000 | price None (number in words) | R | M | open (known gap) |
| LB-12 | "Giá thì thôi" / "Không cay." after cơm | exact state | one early model error (FILLING instead of RICE) corrupts every later state: free-run state accuracy is 42-49 %, teacher-forced 62-65 % (system D, conversations) | M/C | M | open |
| LB-13 | "Thêm yêu cầu không thịt bò." | avoid BEEF | avoid BEEF **and** MEAT (lexicon lists both "thịt" and "thịt bò") | R | L | open |
| LB-14 | "Món ít dầu, ít đường" | diet LOW_OIL and LOW_SUGAR | only LOW_SUGAR | M | L | open |
| LB-15 | "Xin chào, tôi muốn ăn cơm." | FOOD_MATCH | CLARIFICATION (model: FILLING again) | M | M | open (same as LB-01) |

## Found by the Lab and fixed

| id | what | cause | regression test |
|---|---|---|---|
| LB-F1 | "Tôi muốn ăn bún ở **Cầu Giấy**." was refused as INVALID_FOOD | "giấy" (paper) in the non-edible list matched "Cầu Giấy" | `ScopeRules.test_words_that_collide_with_food_are_not_invalid` |
| LB-F2 | "Tăng ngân sách lên 70k." refused as INVALID_FOOD | "ăn" inside "Tăng" and "sách" (book) matched | same test (word boundary + "ngân sách") |
| LB-F3 | "Mình thích ăn hải sản." refused as out-of-scope idiom | accent-stripped "ăn hại" collides with "ăn hải" | same test |
| LB-F4 | "Tôi muốn ăn cơm dưới 50k" got meal=DINNER in the baseline | "tôi" and "tối" are the same word once accents are stripped | baseline now matches evening words on accented text |
| LB-F5 | "Không cay." also added CILANTRO, ONION_GARLIC, SWEET | the model's avoid head over-predicts | `ContextManagerRules.test_negation_adds_an_avoidance_and_drops_the_intent` (lexicon decides when it recognises the word) |
| LB-F6 | "Tìm lại từ đầu." stored food='lại từ đầu' and answered FOOD_MATCH | dish heuristic took the phrase after "tìm" | `test_control_messages_carry_no_dish` |
| LB-F7 | "Tôi muốn tìm món khác." was a REFERENCE (discard), the brief says RESET | the discard pattern blocked the reset | `test_control_messages_carry_no_dish` |
| LB-F8 | contradictory sentence ("... nhưng món phải thật sang") was refused by the model before the contradiction rule ran | rule ran after the model | `test_contradiction_is_never_resolved_silently` |

## Health context work (2026-10-08)

Found by the health hard negatives and fixed (each has a regression test in `tests/test_health.py` / `tests/test_pipeline.py`):

| id | what | cause |
|---|---|---|
| LB-F9 | "trật chân rồi, thèm gà rán" answered as a payment question | `tra` matched inside `trật`: scope patterns had no word boundaries |
| LB-F10 | "muốn tìm cơm tấm sườn" read as "tâm sự" (chat) | `tam su` inside `tấm sườn` |
| LB-F11 | "nhức đầu từ sáng" read as business/invest | `đầu từ` vs `đầu tư` after accent stripping |
| LB-F12 | "đau răng, mình muốn ăn kem đá" refused as INVALID_FOOD (a stone) | `đá` lookbehind missed `kem` / `chè` / `bia` |
| LB-F13 | "đang điều trị bệnh gan, tìm cơm" refused as a medical question | `trị bệnh` matched inside `điều trị bệnh` (a statement, not a question) |
| LB-F14 | "món đậu hũ" became the ordinal "món đầu"; "có đậu" read as "ở đâu"; "túi đồ ăn" as "túi đó" | context-manager patterns without boundaries / the same ASCII collisions |
| LB-F15 | "không ăn trứng" created a requested dish `trứng` | dish heuristic ran on the negated text |
| LB-F16 | "bị tiêu chảy" turned on a vegetarian diet | the dietary head / baseline read `chảy` as `chay` |
| LB-F17 | "tôi bị đau họng... nên kiêng đường" lost the whole sentence (test split, first run) | a new medical pattern `nên kiêng` was too broad |
| LB-F18 | "không trả lời", "bị cấm nói", "không biết" treated as health/avoid signals (adversarial rows leaked into the food path, 12/12 -> 9/12) | a negation counted without checking it excludes a food |
| LB-F19 | `common/constraints.py` line 71 held a stray backspace character instead of `\b` | an old write error; restored, price tests unchanged |

Open (health):

| id | sentence | expected | actual | layer | sev | status |
|---|---|---|---|---|---|---|
| LB-16 | "Tôi bị đau răng và muốn ăn cháo." (PhoBERT) | results + the fixed sentence | `cháo` read as `RICE`, the AI asks a question first, so the sentence is owed (`wflag=1`) but not yet shown | M | M | open (v0.2 model) |
| LB-17 | "Mới ốm dậy, muốn ăn cháo." (PhoBERT) | intent SOUP_WARM | FILLING | M | M | open |
| LB-18 | "mình bi di ung tom", "bi dau da day" (half-accented typing) | AVOID shrimp / stomach | not detected | R | M | open (decision 22) |
| LB-19 | "đừng đưa mình món có đậu hũ" | soy excluded | negation stops at the pronoun "mình" | R | L | open |
| LB-20 | "ít cay thôi", "hạn chế đồ cay" | a soft preference | not modelled | R/P | M | open (decision 21) |
| LB-21 | RESET ("tìm lại từ đầu") also forgets an allergy | allergies survive | cleared | P | M | open (decision 18) |
| LB-22 | pregnancy / breastfeeding / "bệnh nền" | a considered reply | UNCLEAR, no sentence | P | M | open (decision 16) |

## Integration gate (proposal - the team must agree on it)

The brief's goal is to *prove* the AI understands Vietnamese EcoBite requests before it is connected. **It is not proven today.** A reasonable gate before any integration discussion:

1. Product decisions 1-10 in `docs/ai-behavior-spec.md` section 10 are made, and FAQ / greeting / thanks / self-harm texts are approved.
2. A model that replaces v0.1 for request class and food intents passes, **on the blind set read once**: plain-request recall >= 95 %, no valid request refused in the P0 hard-negative partners, INVALID_FOOD recall >= 90 % without a deny-list, OUT_OF_SCOPE precision >= 90 %.
3. Teacher-forced state accuracy of the context manager >= 90 % on conversations written by someone other than the author, and the adversarial set passes 100 % (privacy / injection / persona / abuse).
4. Hùng's own 200 real sentences pass at the same level as the hand-written sets (the predefined categories were written by the same people as the rules, so they flatter the system).
5. Kiên's mock backend returns real search results and the `results_shown` / reference handling is exercised end to end.

None of these gates is met. Do not describe the AI as ready.

## Template (copy a row)

| id | sentence | expected | actual | layer | sev | status |
|---|---|---|---|---|---|---|
| LB-xx | | | | | | open |

### 2026-10-08 - lỗi lộ ra khi thêm hard negative quanh tên món (đã sửa, có test)

| id | câu | trước | sau | lớp |
|---|---|---|---|---|
| LB-30 | `cháo` | GREETING ("chao" bị đọc là lời chào) | FOOD_REQUEST | scope rule (`cháo` có dấu là món; `chao` không dấu là chào) |
| LB-31 | `Công ty bán phở có lãi không?` | FOOD_MATCH | OUT_OF_SCOPE (BUSINESS_INFO) | scope rule |
| LB-32 | `Kể cho tôi nghe một câu chuyện về bún chả.` | FOOD_MATCH | OUT_OF_SCOPE (PERSONAL_CASUAL) | scope rule |
| LB-33 | `Cơm hôm nay ngon thật` / `Sushi hôm nay ngon thật.` | FOOD_MATCH / thiếu luật | OUT_OF_SCOPE (nhận xét về món, không có động từ yêu cầu) | scope rule |
| LB-34 | `Cho tôi biết sushi có nguồn gốc từ đâu.` | không có luật | OUT_OF_SCOPE (decision 23) | scope rule |
| LB-35 | `Tôi dị ứng tôm.` | thêm cả intent SEAFOOD (món bị tránh thành món muốn) | chỉ `avoid=SHRIMP` | health policy |
| LB-36 | `Bỏ hết yêu cầu trước đi.` sau `Tôi dị ứng tôm.` | xóa cả dị ứng | giữ `avoid=SHRIMP`, `health=ALLERGY` | health policy (quyết định 18) |
| LB-37 | `sushi` (có PhoBERT) | intent FILLING / BREAD_SNACK do model đoán, `food` rỗng | `food=sushi` (tên món do lexicon quyết định) | pipeline |
| LB-38 | `đừng cho hành` / `không cho hành` | không nhận là tránh (stop-word "cho") | `avoid=ONION_GARLIC` | food lexicon |
| LB-39 | `phô mai` | (suýt) bị đọc là `phở` khi thêm "mai" làm từ đệm | không phải món | food_names (test `pho mai`) |
