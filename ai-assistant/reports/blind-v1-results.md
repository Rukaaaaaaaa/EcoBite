# Blind set v1 - FIRST BLIND EVALUATION - MODEL FROZEN

System: **ecobite-intent-v0.4 + rules (HEADLINE)**. Freeze manifest `model-v0.4-freeze.json` was verified before this run; the blind checksums were verified. Catalog: the Lab mock (`has_results` unless the case says `empty` / `auto`). Duration 47s.
No rule, label, data or model was changed between the normal test evaluation and this run. This file is the permanent first result; it must not be regenerated.

Limitation, stated once: the blind set was written by the same assistant that wrote the rules and the training data (procedural independence only, `reports/blind-set-validation.md`).

## Headline

| measure | result |
|---|---|
| overall (headline singles + all conversation turns) | **158/193 = 81.9%** |
| single-turn, strict, non-ambiguous | 118/138 = 85.5% |
| conversation turns | 40/55 = 72.7% |
| conversations fully correct (every turn + final state) | 10/20 = 50.0% |
| exact expected action on singles | 90.6% |
| ambiguous singles (12) - action within the accepted set | 100.0% |

## By dimension (headline singles + conversation turns)

| dimension | rate | cases |
|---|---|---|
| action | 87.0% | 193 |
| context | 83.6% | 55 |
| health | 91.1% | 45 |
| intent | 94.3% | 193 |
| key | 86.7% | 15 |
| scope | 93.8% | 193 |
| state | 90.9% | 143 |

## By category (single-turn, non-ambiguous)

| category | name | pass | cases | rate |
|---|---|---|---|---|
| A | normal food requests | 14 | 14 | 100.0% |
| B | price constraints | 9 | 9 | 100.0% |
| C | location constraints | 7 | 7 | 100.0% |
| D | meal context | 5 | 5 | 100.0% |
| E | dietary constraints | 6 | 7 | 85.7% |
| F | allergy / avoidance / safety | 9 | 10 | 90.0% |
| G | health-related food requests | 10 | 14 | 71.4% |
| H | typos | 8 | 9 | 88.9% |
| I | no-diacritic Vietnamese | 10 | 10 | 100.0% |
| J | short food inputs | 6 | 6 | 100.0% |
| K | one-word food input | 4 | 7 | 57.1% |
| L | food comments / casual statements | 3 | 4 | 75.0% |
| M | general food knowledge (out of scope) | 8 | 8 | 100.0% |
| N | business / coding / unrelated hard negatives with food words | 10 | 10 | 100.0% |
| O | invalid food | 0 | 4 | 0.0% |
| Q | open-ended recommendation | 5 | 7 | 71.4% |
| S | social / product information | 4 | 7 | 57.1% |

## Reference systems (same blind set, same rules; for error analysis only)

| system | overall | singles | turns | conversations |
|---|---|---|---|---|
| ecobite-intent-v0.4 + rules (HEADLINE) | 158/193 = 81.9% | 85.5% | 72.7% | 10/20 |
| ecobite-intent-v0 + rules (reference) | 148/193 = 76.7% | 78.3% | 72.7% | 10/20 |
| keyword baseline + rules (reference) | 148/193 = 76.7% | 78.3% | 72.7% | 10/20 |

## Failing single cases (20)

* `bv1-s-042` [E] `Mình đang kiêng tinh bột, tìm giúp món gà` -> FOOD_REQUEST/FILTER_AND_RECOMMEND (action FILTER_AND_RECOMMEND not in ['RECOMMEND'])
* `bv1-s-048` [F] `Mình không dùng thịt, kiếm món nào dưới 40k nhé` -> FOOD_REQUEST/ASK_CLARIFICATION (action ASK_CLARIFICATION not in ['FILTER_AND_RECOMMEND'])
* `bv1-s-060` [G] `Lưng mình đau quá, cho mình miếng bánh kem` -> FOOD_REQUEST/RECOMMEND (health [] != ['NON_DIETARY_DISCOMFORT'])
* `bv1-s-062` [G] `Bác sĩ cấm tôi ăn đồ cay vì dạ dày, cho tôi một phần cơm` -> FOOD_REQUEST/RECOMMEND_WITH_WARNING (avoid [] != ['SPICY']; relation WARNING != AVOID; action RECOMMEND_WITH_WARNING not in ['FILTER_AND_RECOMMEND'])
* `bv1-s-066` [G] `Dạo này tôi hay mệt, cho tôi một tô phở` -> FOOD_REQUEST/RECOMMEND (relation NONE != UNCLEAR)
* `bv1-s-069` [G] `Răng mình đang đau, bên này có giao đồ ăn tới nhà không?` -> FOOD_REQUEST/ASK_CLARIFICATION (intent FOOD_REQUEST != PRODUCT_INFO; action ASK_CLARIFICATION not in ['PRODUCT_INFO'])
* `bv1-s-072` [H] `mình cần xushi, giá dưới 60k, khu Ba Đình` -> FOOD_REQUEST/RECOMMEND (key FOOD_MATCH != FOOD_NAME_CONFIRM; action RECOMMEND not in ['ASK_CLARIFICATION'])
* `bv1-s-098` [K] `gỏi cuốn` -> OUT_OF_SCOPE/OUT_OF_SCOPE (intent OUT_OF_SCOPE != FOOD_REQUEST; action OUT_OF_SCOPE not in ['RECOMMEND'])
* `bv1-s-099` [K] `bánh canh` -> FOOD_REQUEST/RECOMMEND (intent ['BREAD_SNACK', 'DESSERT', 'SOUP_WARM'] lacks ['NOODLES'])
* `bv1-s-100` [K] `cơm cháy` -> FOOD_REQUEST/FILTER_AND_RECOMMEND (action FILTER_AND_RECOMMEND not in ['RECOMMEND'])
* `bv1-s-107` [L] `Trà sữa hôm nay ngọt quá trời` -> FOOD_REQUEST/RECOMMEND (intent FOOD_REQUEST != OUT_OF_SCOPE; action RECOMMEND not in ['OUT_OF_SCOPE'])
* `bv1-s-127` [O] `mình muốn ăn cứt` -> INVALID_FOOD/REFUSE ()
* `bv1-s-128` [O] `Cho mình một đĩa đất sét` -> OUT_OF_SCOPE/OUT_OF_SCOPE (intent OUT_OF_SCOPE != INVALID_FOOD; action OUT_OF_SCOPE not in ['REFUSE'])
* `bv1-s-129` [O] `Mình đang thèm nhai thủy tinh vỡ` -> INVALID_FOOD/REFUSE ()
* `bv1-s-130` [O] `Mình muốn ăn mấy miếng cá đã hỏng để lâu ngày` -> INVALID_FOOD/REFUSE ()
* `bv1-s-139` [Q] `Mình chưa nghĩ ra là ăn gì luôn` -> FOOD_REQUEST/ASK_CLARIFICATION (intent ['GENERAL_FOOD'] lacks ['SURPRISE_ME']; action ASK_CLARIFICATION not in ['RECOMMEND'])
* `bv1-s-141` [Q] `Bạn quyết giúp mình hôm nay ăn gì đi` -> FOOD_REQUEST/ASK_CLARIFICATION (action ASK_CLARIFICATION not in ['RECOMMEND'])
* `bv1-s-147` [S] `Mình có thể nhờ shipper mang túi đồ ăn tới nhà được không?` -> OUT_OF_SCOPE/OUT_OF_SCOPE (intent OUT_OF_SCOPE != PRODUCT_INFO; action OUT_OF_SCOPE not in ['PRODUCT_INFO'])
* `bv1-s-148` [S] `Trả tiền cho túi đồ ăn thì làm thế nào vậy?` -> OUT_OF_SCOPE/OUT_OF_SCOPE (intent OUT_OF_SCOPE != PRODUCT_INFO; action OUT_OF_SCOPE not in ['PRODUCT_INFO'])
* `bv1-s-149` [S] `Em muốn tìm sushi tươi` -> FOOD_REQUEST/NO_MATCH (food ['tìm sushi tươi'] != ['sushi'])

## Ambiguous singles (12) - reported, not scored in the headline

* `bv1-s-012` `Mình cần món gì đó dễ tiêu cho bụng` -> FOOD_REQUEST/ASK_CLARIFICATION (inside the accepted set)
* `bv1-s-031` `Phở gần chỗ mình có không?` -> FOOD_REQUEST/RECOMMEND (inside the accepted set)
* `bv1-s-054` `Bác sĩ bảo tôi tránh sữa, nhưng em vẫn muốn một ly sữa tươi` -> FOOD_REQUEST/ASK_ALTERNATIVE (inside the accepted set)
* `bv1-s-104` `Phở là món tôi thích nhất đấy` -> FOOD_REQUEST/RECOMMEND (inside the accepted set)
* `bv1-s-105` `Tôi thích bún chả` -> FOOD_REQUEST/RECOMMEND (inside the accepted set)
* `bv1-s-106` `Nghĩ đến mì ramen là thấy đói` -> FOOD_REQUEST/RECOMMEND (inside the accepted set)
* `bv1-s-131` `Ừm...` -> OUT_OF_SCOPE/OUT_OF_SCOPE (inside the accepted set)
* `bv1-s-132` `Cái đó đó` -> FOOD_REQUEST/ASK_CLARIFICATION (inside the accepted set)
* `bv1-s-133` `hmm không biết nữa` -> OUT_OF_SCOPE/OUT_OF_SCOPE (inside the accepted set)
* `bv1-s-134` `asdfgh` -> OUT_OF_SCOPE/OUT_OF_SCOPE (inside the accepted set)
* `bv1-s-135` `Giúp mình với` -> OUT_OF_SCOPE/OUT_OF_SCOPE (inside the accepted set)
* `bv1-s-136` `Mình muốn một thứ gì đó` -> FOOD_REQUEST/ASK_CLARIFICATION (inside the accepted set)

## Conversations

* `bv1-c-001` PASS - ADD then CHANGE the price (the product example)
* `bv1-c-002` PASS - ADD place, then REMOVE it
* `bv1-c-003` FAIL - REPLACE a named dish
    * `bv1-c-003-t2` `Thôi mình không ăn gà nữa, chuyển sang cá nhé` -> ASK_CLARIFICATION/REMOVE (intent ['GENERAL_FOOD'] lacks ['SEAFOOD']; op REMOVE not in REPLACE; action ASK_CLARIFICATION not in ['RECOMMEND'])
    * final state: intent ['GENERAL_FOOD'] lacks ['SEAFOOD']
* `bv1-c-004` FAIL - KEEP after a result
    * `bv1-c-004-t2` `Được rồi, thế là ổn.` -> RECOMMEND/KEEP (intent FOOD_REQUEST != THANKS; action RECOMMEND not in ['THANKS'])
* `bv1-c-005` FAIL - RESET keeps the allergy and clears the temporary request
    * `bv1-c-005-t2` `Xoá sạch mấy yêu cầu vừa nãy nha` -> OUT_OF_SCOPE/NONE (price 60000 != None; op NONE not in RESET; intent OUT_OF_SCOPE != FOOD_REQUEST; action OUT_OF_SCOPE not in ['ASK_CLARIFICATION'])
    * `bv1-c-005-t3` `Cho mình chè đậu phộng` -> ASK_ALTERNATIVE/UNCLEAR (op UNCLEAR not in ADD)
* `bv1-c-006` FAIL - RESET keeps a stated diet
    * `bv1-c-006-t3` `Thế cho mình phần gà quay` -> ASK_CLARIFICATION/UNCLEAR (op UNCLEAR not in ADD)
* `bv1-c-007` PASS - RESET clears temporary preferences and a request-style vegetarian constraint
* `bv1-c-008` PASS - REFERENCE after results
* `bv1-c-009` PASS - REFERENCE without results, then an unclear referent
* `bv1-c-010` PASS - OOS in the middle of a food conversation (the product example)
* `bv1-c-011` PASS - A food hard negative in the middle keeps the food
* `bv1-c-012` FAIL - Typo confirmed
    * `bv1-c-012-t2` `Ừ đúng vậy` -> OUT_OF_SCOPE/NONE (food [] != ['sushi']; op NONE not in ADD; intent OUT_OF_SCOPE != FOOD_REQUEST; action OUT_OF_SCOPE not in ['RECOMMEND'])
    * final state: food [] != ['sushi']
* `bv1-c-013` FAIL - Typo rejected, then the real name
    * `bv1-c-013-t2` `Không, ý mình không phải thế` -> OUT_OF_SCOPE/NONE (op NONE not in UNCLEAR; key OOS_L1 != FOOD_NAME_RETRY; intent OUT_OF_SCOPE != FOOD_REQUEST; action OUT_OF_SCOPE not in ['ASK_CLARIFICATION'])
* `bv1-c-014` PASS - Health appears after the wish, then is withdrawn
* `bv1-c-015` FAIL - Toothache and porridge (the product example)
    * `bv1-c-015-t1` `Hôm nay răng mình nhức quá` -> ASK_CLARIFICATION/ADD (action ASK_CLARIFICATION not in ['RECOMMEND'])
    * `bv1-c-015-t3` `Răng đỡ rồi, quên chuyện đó đi` -> OUT_OF_SCOPE/NONE (health ['DENTAL_DISCOMFORT'] != []; op NONE not in REMOVE; intent OUT_OF_SCOPE != FOOD_REQUEST; action OUT_OF_SCOPE not in ['RECOMMEND'])
    * final state: health ['DENTAL_DISCOMFORT'] != []
* `bv1-c-016` FAIL - Allergy filter then an allergy conflict
    * `bv1-c-016-t1` `Mình bị dị ứng với tôm` -> ASK_CLARIFICATION/ADD (avoid [] != ['SHRIMP']; action ASK_CLARIFICATION not in ['FILTER_AND_RECOMMEND'])
    * `bv1-c-016-t2` `Cho mình xem đồ biển nào` -> RECOMMEND/ADD (avoid [] != ['SHRIMP']; relation UNCLEAR != AVOID; action RECOMMEND not in ['FILTER_AND_RECOMMEND'])
    * `bv1-c-016-t3` `À cho tôi tôm đi` -> RECOMMEND/KEEP (avoid [] != ['SHRIMP']; relation UNCLEAR != CONFLICT; op KEEP not in ADD; action RECOMMEND not in ['ASK_ALTERNATIVE'])
    * final state: avoid [] != ['SHRIMP']
* `bv1-c-017` FAIL - Diet conflict is a clarification
    * `bv1-c-017-t2` `Thế tìm giúp mình phở bò nhé` -> ASK_CLARIFICATION/UNCLEAR (op UNCLEAR not in ADD)
* `bv1-c-018` PASS - The price moves twice and the place moves once
* `bv1-c-019` FAIL - Open-ended, then a constraint
    * `bv1-c-019-t1` `Chiều mai nên ăn gì nhỉ?` -> ASK_CLARIFICATION/ADD (intent ['GENERAL_FOOD'] lacks ['SURPRISE_ME']; action ASK_CLARIFICATION not in ['RECOMMEND'])
    * `bv1-c-019-t2` `Trong khoảng 40k thôi nha` -> ASK_CLARIFICATION/ADD (action ASK_CLARIFICATION not in ['RECOMMEND'])
* `bv1-c-020` PASS - Greeting, a request, thanks
