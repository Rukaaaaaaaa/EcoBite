# dataset

See the main `../README.md` (sections 4–6) for the design. Files: `raw/source/*.txt` (hand-written) →
`build_dataset.py` → `processed/*.jsonl`; `schemas/dataset_schema.json` documents every field.

## Boundary / behaviour datasets (added after v0.1)
`raw/source/boundary_*.txt` (different format, see `build_boundary.py`) → `python dataset/build_boundary.py` → `processed/boundary/{single,conversations}.jsonl`.
Validate with `python training/validate_boundary.py`. Design + numbers: `reports/boundary-dataset-v0.1.md`. The numbered v0.1 sources and `processed/*.jsonl` are untouched (the v0.1 builder only reads `NN_*.txt`).

## v0.2 (context-aware design, dataset stage only)
`raw/source/v02_*.txt` (+ `v02_conv_*.txt` conversations) → `python dataset/build_v02.py` → `processed/v0.2/` (merged with v0.1 and boundary, deduplicated, family-split). Blind set: `tests/blind/` (`python dataset/build_blind.py`).
Validate: `python training/validate_v02.py`. Design, numbers, decisions: `reports/dataset-v0.2-design.md`. Nothing here trains a model.

## Health context (2026-10-08)
- `raw/source/health_*.txt` (hand-written singles + `health_conv_*.txt`), `build_health.py` -> `processed/health/`, schema `schemas/health_schema.json`. The v0.1 / boundary / v0.2 files are not touched.

## v0.3 - food input (2026-10-08)

`processed/v0.3/` = đầu vào thực tế của tên món: 1 từ, câu ngắn, tự nhiên, khẩu ngữ, gõ sai, không dấu, tách chữ, + giá / khu vực / bữa / chay / tránh / sức khỏe, cùng hard negative quanh chính các từ món đó và 40 hội thoại (REPLACE, RESET giữ dị ứng, OOS giữa chừng, xác nhận gõ sai). Chia theo **họ món** (train 24 / validation 5 / test 6 món, không món nào ở hai split). Không trùng với bất kỳ dataset cũ nào. `tests/blind/` không bị đọc hay sửa (checksum được kiểm). Build: `python dataset/build_v03.py`; kiểm: `python training/validate_v03.py`; nhãn là viết tay, nhãn sức khỏe lấy từ bảng chính sách `common/health.py`.

## v0.4 training set and blind v1 (2026-10-08)

* `processed/v0.4/{train,validation,test}.jsonl` (2341 / 512 / 562) = every approved source converted to the v0.1 head-record format by `build_v04.py` (v0.1, v0.2, health, v0.3, boundary); a text that is in ANY test split is removed from train / validation; conversations are not trained on; no blind file is read.
* `blind/v1/` = the blind evaluation set (`single.jsonl`, `conversations.jsonl`, `manifest.json`, `CHECKSUMS.json`, authoring source `build_blind_v1.py`). Evaluation only: never in train / validation / test, never used to tune a rule. The checker is `training/validate_blind_v1.py`.
