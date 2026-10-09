# v0.3 input understanding - dataset validation

Result: **PASS** (12 checks, 0 failing). Dataset: `dataset/processed/v0.3` (1087 singles, 41 conversations).

| # | check | result | detail |
|---|---|---|---|
| 1 | schema | PASS | 0 invalid records [] |
| 2 | exact duplicates | PASS | 0 duplicate normalised texts |
| 3 | near duplicates across splits | PASS | 0 pairs >= 0.85 Jaccard [] |
| 4 | contradictory labels | PASS | 0 texts with two labels |
| 5 | train/test leakage | PASS | shared food families 0, shared texts 0 (of which 0 repeat an older dataset); split by food family: train 24 / val 5 / test 6 foods |
| 6 | conversation families | PASS | 0 conversations in two splits, 5 turns that also are singles of another split (info) |
| 7 | hard-negative quality | PASS | 210 hard negatives, 22 distinct frames, 0 without their food word, 0 foods without request rows, 0 read as a request by the resolver [] |
| 8 | not keyword-based | PASS | 'food word present -> FOOD_REQUEST' is right on only 81.2% of the test rows that hold a food word (80.3% overall); 18.8% of them are hard negatives, so the word alone cannot decide |
| 9 | resolver agreement | PASS | 0 disagreements [] |
| 10 | typo safety | PASS | 0 typo rows read as exact, 0 typos equal to an exact alias, 0 ordinary phrases turned into a food [] |
| 11 | health relation + template | PASS | 0 rows differ from the policy table, 0 warning sentences do not render; 13 WARNING rows |
| 12 | coverage + blind lock | PASS | minimums met; blind sources changed: none |

## Coverage

| variation | rows |
|---|---|
| avoid | 35 |
| colloquial | 70 |
| combo | 35 |
| diet | 11 |
| extra | 20 |
| hard_negative | 210 |
| health | 68 |
| location | 70 |
| meal | 35 |
| natural | 102 |
| no_diacritics | 140 |
| price | 70 |
| short | 105 |
| single | 35 |
| spacing | 15 |
| typo | 66 |

## Resolver coverage (rows the rule layer reads without the model)

| variation | read | rows |
|---|---|---|
| colloquial | 50 | 70 |
| combo | 35 | 35 |
| location | 52 | 70 |
| meal | 30 | 35 |
| natural | 67 | 102 |
| no_diacritics | 120 | 140 |
| price | 54 | 70 |
| short | 105 | 105 |
| single | 35 | 35 |
| spacing | 15 | 15 |
| typo | 66 | 66 |

The rows the resolver does not read are casual phrasings ("nay lên cơn thèm gà", "mê ... lắm, kiếm giùm cái"). They are left to the model on purpose: a rule that accepted every filler would also accept sentences that are not requests.

## Notes
* 5 conversation turns are also single rows of another split (same sentence, different role) - not counted as leakage because the conversation split is by conversation id
