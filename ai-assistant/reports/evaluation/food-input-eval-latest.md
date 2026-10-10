# v0.3 input understanding - regression (train, validation, test)

Rows: 1087 singles, 41 conversations. Gold is hand-written; nothing is trained.

## keyword baseline + rules

singles fully correct: **1058/1087 = 97.3%**   ·   conversations fully correct: **41/41**

| variation | correct | rows |
|---|---|---|
| avoid | 35 | 35 |
| colloquial | 62 | 70 |
| combo | 35 | 35 |
| diet | 11 | 11 |
| extra | 20 | 20 |
| hard_negative | 210 | 210 |
| health | 68 | 68 |
| location | 70 | 70 |
| meal | 34 | 35 |
| natural | 98 | 102 |
| no_diacritics | 132 | 140 |
| price | 62 | 70 |
| short | 105 | 105 |
| single | 35 | 35 |
| spacing | 15 | 15 |
| typo | 66 | 66 |

| check | pass | applies to |
|---|---|---|
| action | 10 | 10 |
| class | 1073 | 1087 |
| hard_negative | 210 | 210 |
| invalid | 3 | 3 |
| location | 105 | 105 |
| price | 102 | 105 |
| relation | 114 | 114 |
| understood | 834 | 863 |

### failures (29)
* [train/no_diacritics] `nay len con them ga ran` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [train/natural] `Hôm nay mình muốn thử bánh mì.` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [train/colloquial] `đang ham hamburger ghê` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [train/no_diacritics] `nghi toi hamburger la doi` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [train/price] `thịt nướng giá khoảng 45k thôi` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [train/natural] `Cho mình xem mấy túi có gà được không?` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [train/colloquial] `nay lên cơn thèm gà` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [train/no_diacritics] `minh dang tim ga, ban co goi y nao khong?` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [train/no_diacritics] `dang ham ga ghe` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [train/price] `cho tôi gà không quá 20 nghìn` failed ['class', 'understood', 'price'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [train/price] `tìm gà rẻ rẻ, dưới 20k nhé` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [train/colloquial] `ê tìm cho tui đồ chay coi` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [validation/colloquial] `nghĩ tới ramen là đói` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [validation/natural] `Cho mình xem mấy túi có bánh cuốn được không?` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [validation/no_diacritics] `minh dang tim banh cuon, ban co goi y nao khong?` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [validation/no_diacritics] `e tim cho tui nem ran coi` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [test/colloquial] `ê tìm cho tui pizza coi` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [test/colloquial] `nay lên cơn thèm pizza` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [test/price] `tìm pizza rẻ rẻ, dưới 100k nhé` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [test/price] `pizza giá khoảng 100k thôi` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [test/natural] `Cho mình xem mấy túi có kimbap được không?` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [test/colloquial] `đang ham kimbap ghê` failed ['class', 'understood'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [test/no_diacritics] `minh dang tim kimbap, ban co goi y nao khong?` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [test/no_diacritics] `nghi toi kimbap la doi` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [test/price] `cho tôi kimbap không quá 30 nghìn` failed ['class', 'understood', 'price'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE
* [test/price] `tìm kimbap rẻ rẻ, dưới 30k nhé` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [test/meal] `ăn vặt kimbap chiều nay` failed ['understood'] got FOOD_REQUEST/FOOD_MATCH/RECOMMEND
* [test/colloquial] `nghĩ tới bánh xèo là đói` failed ['understood'] got FOOD_REQUEST/CLARIFICATION/ASK_CLARIFICATION
* [test/price] `cho tôi bánh xèo không quá 45 nghìn` failed ['class', 'understood', 'price'] got OUT_OF_SCOPE/OUT_OF_SCOPE/OUT_OF_SCOPE

### conversation failures (0)
