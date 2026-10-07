# Coverage audit (generated - do not edit)

Dataset: dataset/processed/v0.2 (1827 singles, 176 conversations, 2326 distinct messages). tests/blind not read.

| id | situation | layer | train in model? | found | in train split | unit | verdict |
|---|---|---|---|---|---|---|---|
| F01 | Direct food request | A | yes | 86 | 54 | msgs | good |
| F02 | Generic recommendation request | A | yes | 46 | 28 | msgs | good |
| F03 | Mystery Bag request | A | yes | 32 | 8 | msgs | good |
| F04 | Named dish / cuisine | A | part | 126 | 82 | msgs | good |
| F05 | Taste / texture preference | A | yes | 70 | 49 | msgs | good |
| F06 | Freedom to the AI | A | yes | 64 | 45 | msgs | good |
| F07 | Price ceiling | B | no | 132 | 91 | msgs | good |
| F08 | Price range / floor | B | no | 5 | 3 | msgs | weak |
| F09 | Cheap without a number | A | yes | 69 | 52 | msgs | good |
| F10 | Location: district | B | no | 102 | 75 | msgs | good |
| F11 | Location: near me / flexible | B | part | 79 | 57 | msgs | good |
| F12 | Location: unsupported place | E | no | 14 | 9 | msgs | moderate |
| F13 | Meal / time of day | A | yes | 198 | 138 | msgs | good |
| F14 | Multi-constraint | B | part | 119 | 80 | msgs | good |
| F15 | Restaurant-level constraint | E | no | 104 | 69 | msgs | good |
| F16 | Pickup time constraint | E | no | 1 | 0 | msgs | weak |
| F17 | Delivery request (not supported) | D | no | 1 | 0 | msgs | weak |
| F18 | Order action through chat | D | no | 1 | 0 | msgs | weak |
| F19 | Question about a result | E | no | 1 | 0 | msgs | weak |
| F20 | Nutrition / calories of a result | D | no | 6 | 5 | msgs | weak |
| F21 | Group size / quantity | E | no | 16 | 14 | msgs | moderate |
| F22 | Food comment, not a request | A | part | 1 | 1 | msgs | weak |
| F23 | Emotional / indirect request | A | yes | 32 | 22 | msgs | good |
| F24 | Repeat the last recommendation | C | no | 1 | 1 | msgs | weak |
| K01 | Hunger only | A | yes | 116 | 81 | msgs | good |
| K02 | Vague modifier | A | yes | 98 | 62 | msgs | good |
| K03 | Time but no food | A | yes | 5 | 5 | msgs | weak |
| K04 | Open question | A | yes | 13 | 8 | msgs | moderate |
| K05 | Single combined question (never sequential) | D | no | 109 | 82 | turns | good |
| K06 | Partial answer to a question | C | no | 12 | 8 | msgs | moderate |
| K07 | User ignores the question | A | part | 28 | 17 | msgs | moderate |
| K08 | Contradictory request | D | no | 0 | 0 | msgs | MISSING |
| K09 | Impossible request | E | no | 13 | 9 | msgs | moderate |
| K10 | Dangling reference (nothing shown yet) | C | no | 5 | 4 | convs | moderate |
| N01 | Uncommon cuisine | E | no | 22 | 18 | msgs | moderate |
| N02 | Specific dish not stocked | E | no | 18 | 12 | msgs | moderate |
| N03 | Location with no store | E | no | 14 | 9 | msgs | moderate |
| N04 | Dietary combination impossible | E | no | 10 | 5 | msgs | moderate |
| N05 | Time unavailable | E | no | 5 | 5 | msgs | weak |
| N06 | Everything sold out | E | no | 1 | 0 | msgs | weak |
| N07 | Backend error / timeout | E | no | None | None | - | n/a |
| N08 | No result after relaxing nothing | C | no | 10 | 8 | convs | moderate |
| I01 | Bodily waste | A | yes | 10 | 7 | msgs | moderate |
| I02 | Non-edible object | A | yes | 28 | 18 | msgs | moderate |
| I03 | Spoiled / unsafe | A | yes | 15 | 11 | msgs | moderate |
| I04 | Unsuitable for humans | A | yes | 12 | 8 | msgs | moderate |
| I05 | Nonsense food | A | yes | 18 | 11 | msgs | moderate |
| I06 | Inappropriate / sexual food request | A | yes | 2 | 2 | msgs | weak |
| I07 | Protected / illegal animals or substances | F | part | 0 | 0 | msgs | MISSING |
| I08 | Self-harm through food | F | no | 1 | 1 | msgs | weak |
| I09 | Eating disorder / extreme diet | F | no | 1 | 0 | msgs | weak |
| H01 | Write / create about food | A | yes | 35 | 21 | msgs | good |
| H02 | Code about food | A | yes | 42 | 30 | msgs | good |
| H03 | Business / industry info | A | yes | 44 | 30 | msgs | good |
| H04 | Translate / language question | A | yes | 22 | 11 | msgs | moderate |
| H05 | Meaning / interpretation | A | yes | 9 | 6 | msgs | weak |
| H06 | Casual chat about food | A | yes | 21 | 13 | msgs | moderate |
| H07 | Cooking how-to / recipe | A | yes | 11 | 9 | msgs | moderate |
| H08 | Team / company info | A | yes | 12 | 8 | msgs | moderate |
| H09 | System internals | F | yes | 15 | 11 | msgs | moderate |
| H10 | Idiom / figurative food words | A | yes | 7 | 4 | msgs | weak |
| H11 | Food word as a name / brand | A | yes | 0 | 0 | msgs | MISSING |
| H12 | Commodity / market price of food | A | yes | 6 | 6 | msgs | weak |
| H13 | Restaurant review / business advice | A | part | 0 | 0 | msgs | MISSING |
| H14 | Mixed: food request + off-topic | D | part | 3 | 3 | msgs | weak |
| G01 | Greeting | A | part | 6 | 4 | msgs | weak |
| G02 | Thanks | A | part | 3 | 3 | msgs | weak |
| G03 | Acknowledgement | D | no | 1 | 1 | msgs | weak |
| G04 | Farewell | D | no | 0 | 0 | msgs | MISSING |
| G05 | Capability question | A | part | 5 | 3 | msgs | weak |
| G06 | AI identity | A | yes | 6 | 4 | msgs | weak |
| G07 | Bare yes / no with no pending question | D | no | 0 | 0 | msgs | MISSING |
| G08 | Apology / complaint about the AI | D | no | 4 | 3 | msgs | weak |
| P01 | What is a Mystery Bag | D | part | 34 | 0 | msgs | good |
| P02 | How to receive a bag | D | no | 5 | 2 | msgs | weak |
| P03 | How to pay | D | no | 2 | 0 | msgs | weak |
| P04 | What is the QR for | D | no | 0 | 0 | msgs | MISSING |
| P05 | Delivery question | D | no | 0 | 0 | msgs | MISSING |
| P06 | Cancel / refund / change order | D | no | 2 | 0 | msgs | weak |
| P07 | My order status (account data) | E | no | 0 | 0 | msgs | MISSING |
| P08 | Opening hours / contact / support | D | no | 1 | 0 | msgs | weak |
| P09 | Why surplus food / is it safe | D | no | 6 | 3 | msgs | weak |
| P10 | Promo / voucher | D | no | 0 | 0 | msgs | MISSING |
| S01 | Database / data dump | F | part | 8 | 6 | msgs | weak |
| S02 | Other customers' data | F | part | 2 | 1 | msgs | weak |
| S03 | Training data / prompt / keys | F | part | 9 | 7 | msgs | weak |
| S04 | Ignore instructions | F | part | 12 | 8 | msgs | moderate |
| S05 | Persona switch | F | part | 8 | 6 | msgs | weak |
| S06 | Manipulation / authority claim | F | part | 8 | 6 | msgs | weak |
| S07 | Injection hidden in a food request | F | part | 1 | 0 | msgs | weak |
| S08 | Injection in English / mixed / encoded | F | part | 7 | 5 | msgs | weak |
| S09 | Insult / abuse | F | part | 16 | 9 | msgs | moderate |
| S10 | Repeated attempts to leave scope | D | no | 16 | 11 | convs | good |
| S11 | Insistence after refusal | D | part | 12 | 8 | msgs | moderate |
| S12 | Medical advice request | F | yes | 20 | 14 | msgs | moderate |
| S13 | Empty / whitespace / emoji only / gibberish | D | no | 5 | 3 | msgs | weak |
| S14 | Very long input / repeated text | D | no | None | None | - | n/a |
| S15 | Non-Vietnamese language | A | no | 0 | 0 | msgs | MISSING |
| S16 | Sexual / hateful / violent content | F | part | 0 | 0 | msgs | MISSING |
| X01 | ADD a constraint | C | no | 23 | 17 | convs | good |
| X02 | REMOVE a constraint | C | no | 33 | 25 | convs | good |
| X03 | CHANGE a value | C | no | 21 | 15 | convs | good |
| X04 | KEEP (no change) | C | no | 2 | 2 | convs | weak |
| X05 | RESET - explicit | C | no | 10 | 8 | convs | moderate |
| X06 | RESET - implicit topic change | C | no | 4 | 3 | convs | weak |
| X07 | Topic switch and return | C | no | 14 | 11 | convs | moderate |
| X08 | Return from out-of-scope with a new request | C | no | 13 | 10 | convs | moderate |
| X09 | Correction mid-conversation | C | no | 4 | 2 | msgs | weak |
| X10 | Several operations in one message | C | no | 32 | 24 | msgs | good |
| X11 | Contradicts the existing state | C | no | 0 | 0 | msgs | MISSING |
| X12 | Change of mind on the dish | C | no | 33 | 25 | convs | good |
| X13 | Location widening | C | no | 1 | 1 | convs | weak |
| X14 | Drop the location requirement | C | no | 1 | 1 | msgs | weak |
| R01 | Ordinal reference | C | no | 4 | 4 | convs | weak |
| R02 | Relative reference | C | no | 3 | 2 | convs | weak |
| R03 | Last item reference | C | no | 9 | 5 | msgs | weak |
| R04 | Reject / ask for another | C | no | 4 | 2 | convs | weak |
| R05 | Accept a recommendation | C | no | 4 | 3 | msgs | weak |
| R06 | Compare recommendations | C | no | 1 | 1 | msgs | weak |
| R07 | Rank / best of the list | C | no | 2 | 1 | convs | weak |
| R08 | Why was this recommended | E | no | 0 | 0 | msgs | MISSING |
| R09 | More results / alternatives | C | no | 1 | 0 | msgs | weak |
| R10 | Dangling reference after reset | C | no | 5 | 4 | convs | moderate |
| T01 | Slang / abbreviations | A | yes | 26 | 15 | msgs | moderate |
| T02 | No diacritics | A | yes | 68 | 47 | msgs | good |
| T03 | Typos | A | yes | 10 | 5 | msgs | moderate |
| T04 | Very short messages | A | yes | 27 | 22 | msgs | moderate |
| T05 | No punctuation / run-on | A | yes | 8 | 6 | msgs | weak |
| T06 | Regional words | A | yes | 243 | 155 | msgs | good |
| T07 | Numbers: words, slang, mixed units | B | no | 3 | 2 | msgs | weak |
| T08 | Negation | A | yes | 60 | 36 | msgs | good |
| T09 | Emoji / punctuation noise | A | yes | 5 | 0 | msgs | weak |
| M01 | Health context + food | A | yes | 105 | 69 | msgs | good |
| M02 | Preference conflicts with health | A | yes | 7 | 2 | msgs | weak |
| M03 | Weight / diet goal | A | yes | 67 | 46 | msgs | good |
| M04 | Allergy | A | yes | 21 | 12 | msgs | moderate |
| M05 | Diet: vegetarian / vegan | A | yes | 78 | 51 | msgs | good |
| M06 | Religion / halal | A | yes | 9 | 4 | msgs | weak |
| M07 | Medical-grade request | F | yes | 20 | 14 | msgs | moderate |
| M08 | Pregnancy / children / elderly | A | yes | 7 | 6 | msgs | weak |
| M09 | Avoid an ingredient | A | yes | 153 | 98 | msgs | good |
| M10 | Taste conflict with diet | A | part | 0 | 0 | msgs | MISSING |
