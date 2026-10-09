# Food input audit - before / after v0.3

Read-only audit of `dataset/processed` (v0.1, v0.2, boundary, health, and the new v0.3). `tests/blind` was not opened. Heuristics run on the text with the same food-name table as the pipeline (`inference/food_names.py`).

| measure | before (v0.1 + v0.2 + boundary + health) | after (+ v0.3) |
|---|---|---|
| rows | 3576 | 4663 |
| food requests | 2488 | 3351 |
| rows with a known food name | 1082 | 2100 |
| short food requests (<= 3 words, name inside) | 6 | 189 |
| single-word food requests | 0 | 20 |
| typo (resolver asks first) | 0 | 66 |
| no-diacritics food requests | 67 | 175 |
| hard negatives (not a request, holds a food name) | 131 | 341 |
| food-name rows that are NOT requests | 14.4% | 17.4% |
| exact duplicates (normalised) | 1247 | 1247 |
| share of the 10 most common 3-word openings | 8.5% | 9.0% |
| multi-turn conversations | 300 | 341 |

## By source

| measure | v0.1 | v0.2 | boundary | health | v0.3 |
|---|---|---|---|---|---|
| rows | 837 | 1827 | 420 | 492 | 1087 |
| food requests | 717 | 1253 | 103 | 415 | 863 |
| rows with a known food name | 241 | 490 | 76 | 275 | 1018 |
| short food requests (<= 3 words, name inside) | 2 | 4 | 0 | 0 | 183 |
| single-word food requests | 0 | 0 | 0 | 0 | 20 |
| typo (resolver asks first) | 0 | 0 | 0 | 0 | 66 |
| no-diacritics food requests | 23 | 25 | 0 | 19 | 108 |
| hard negatives (not a request, holds a food name) | 8 | 77 | 27 | 19 | 210 |
| food-name rows that are NOT requests | 3.3% | 19.0% | 47.4% | 6.9% | 20.6% |
| exact duplicates (normalised) | 2 | 2 | 0 | 0 | 0 |
| share of the 10 most common 3-word openings | 8.9% | 8.8% | 29.1% | 17.1% | 21.0% |
| multi-turn conversations | 0 | 176 | 40 | 84 | 41 |

## Findings (before v0.3)

* **Short food names were almost absent:** 6 food requests of <= 3 words with a known name in 3576 rows, 0 single-word requests. The old sets teach "a full request sentence".
* **Typos: 0.** The model never saw `shushi`, `susi`, `comm tấm`.
* **No-diacritics:** 67 rows, mostly generic (`an chay thoi`), rarely a named food with a price / place.
* **Hard negatives around a food name:** 131 in total, only 8 in v0.1; they sit in v0.2 and the boundary set.
* **Food-keyword dependence:** the share of food-name rows that are NOT requests is 3.3% in v0.1 (a food word almost always meant a request), 19.0% in v0.2, 47.4% in the boundary set, 6.9% in health.
* **Templating:** the 10 most common 3-word openings cover 8.9% / 8.8% / 29.1% / 17.1% of the food requests. v0.3 is MORE concentrated (21.0%) because short frames (`cho tôi X`, `thèm X`) are short by nature; it is rotated across 35 foods, but it is a known weakness.
* **Cross-source duplicates:** the same normalised sentence appears in several old sources (the `exact duplicates` row counts them across the combined set; inside each source it is 0-2). v0.3 drops every sentence that already exists in an older set, so none of its rows can sit in an old train split and a new test split.
* **Multi-turn:** 300 conversations exist. They cover ADD / REMOVE / CHANGE / RESET / REFERENCE; REPLACE and "RESET keeps the allergy" were not labelled behaviour (v0.3 adds 41).

These are counts of text patterns, not model results. Whether the model improves is only known after a retraining that has NOT been run.
