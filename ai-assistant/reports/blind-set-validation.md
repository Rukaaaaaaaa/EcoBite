# Blind set v1 - validation and leakage check

Result: **PASS** (8 checks, 0 failing).

* total blind examples: **205** = 150 single-turn + 20 conversations / 55 turns
* ambiguous single cases (reported separately, not in the headline): 12
* exact duplicate count: **0**   ·   near-duplicate count: **0**   ·   template matches: 0   ·   exposure hits: 0

| # | check | result | detail |
|---|---|---|---|
| 1 | structure | PASS | 0 problems [] |
| 2 | coverage | PASS | 150 singles, 20 conversations, 55 turns; missing: none |
| 3 | exact duplicates | PASS | inside the set 0, against training-side texts 0 [] |
| 4 | near duplicates | PASS | 0 blind sentences with Jaccard >= 0.8 to a training-side text [] |
| 5 | template leakage | PASS | 0 single sentences share a frame (>= 6 tokens, food / number / place masked) with training-side data []; 0 conversations repeat a whole sequence |
| 6 | food-name leakage (reported) | PASS | 50 names, 7 never seen in training-side text; exact-sentence reuse is check 3, shared frames check 5 |
| 7 | exposure to rule-tuned material | PASS | 0 sentences equal a Lab case / unit test sentence []; 0 (>= 4 tokens) appear in docs / reports []; 1 very short ones appear in docs (info) |
| 8 | integrity | PASS | checksum mismatch: none; blind result files present: ['blind-v1-error-analysis.md', 'blind-v1-results.json', 'blind-v1-results.md'] |

## Category distribution (single-turn)

| category | name | cases |
|---|---|---|
| A | normal food requests | 15 |
| B | price constraints | 9 |
| C | location constraints | 8 |
| D | meal context | 5 |
| E | dietary constraints | 7 |
| F | allergy / avoidance / safety | 11 |
| G | health-related food requests | 14 |
| H | typos | 9 |
| I | no-diacritic Vietnamese | 10 |
| J | short food inputs | 6 |
| K | one-word food input | 7 |
| L | food comments / casual statements | 7 |
| M | general food knowledge (out of scope) | 8 |
| N | business / coding / unrelated hard negatives with food words | 10 |
| O | invalid food | 4 |
| P | unknown / ambiguous | 6 |
| Q | open-ended recommendation | 7 |
| S | social / product information | 7 |

Conversations: 20 (category R), 55 turns. Context actions used: {'ADD': 32, 'CHANGE': 6, 'REMOVE': 3, 'REPLACE': 1, 'KEEP': 3, 'RESET': 4, 'REFERENCE': 4, 'UNCLEAR': 4, 'NONE': 4}

Response actions: {'RECOMMEND': 95, 'NO_MATCH': 4, 'FILTER_AND_RECOMMEND': 23, 'ASK_ALTERNATIVE': 6, 'RECOMMEND_WITH_WARNING': 7, 'ASK_CLARIFICATION': 21, 'OUT_OF_SCOPE': 35, 'PRODUCT_INFO': 4, 'THANKS': 4, 'REFUSE': 4, 'GREETING': 2}

Health relations: {'AVOID': 22, 'CONFLICT': 10, 'WARNING': 7, 'NONE': 5, 'UNCLEAR': 2}

## Notes
* food names used by the blind set: 50; 43 also occur in training-side text, 7 do not: ['che dau phong', 'mi ramen', 'oc luoc', 'sush', 'sushy', 'sussi', 'xushi']
* The set was written from the locked policy list, not from the datasets, and the pipeline was not run on it. The author is the same assistant that wrote the rules and the training data: independence is procedural (checksums, frozen model, this checker), not a second human.
* Excluded on purpose (behaviour undefined or untestable without a backend): English / mixed-language input, questions about the contents of a specific Mystery Bag.
* Ambiguous cases carry `acceptable_actions`; the product policy does not decide them, so they cannot count as failures.
