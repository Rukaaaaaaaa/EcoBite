# dataset

See the main `../README.md` (sections 4–6) for the design. Files: `raw/source/*.txt` (hand-written) →
`build_dataset.py` → `processed/*.jsonl`; `schemas/dataset_schema.json` documents every field.

## Boundary / behaviour datasets (added after v0.1)
`raw/source/boundary_*.txt` (different format, see `build_boundary.py`) → `python dataset/build_boundary.py` → `processed/boundary/{single,conversations}.jsonl`.
Validate with `python training/validate_boundary.py`. Design + numbers: `reports/boundary-dataset-v0.1.md`. The numbered v0.1 sources and `processed/*.jsonl` are untouched (the v0.1 builder only reads `NN_*.txt`).

## v0.2 (context-aware design, dataset stage only)
`raw/source/v02_*.txt` (+ `v02_conv_*.txt` conversations) → `python dataset/build_v02.py` → `processed/v0.2/` (merged with v0.1 and boundary, deduplicated, family-split). Blind set: `tests/blind/` (`python dataset/build_blind.py`).
Validate: `python training/validate_v02.py`. Design, numbers, decisions: `reports/dataset-v0.2-design.md`. Nothing here trains a model.
