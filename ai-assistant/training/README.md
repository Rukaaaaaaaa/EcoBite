# training

| file | purpose |
|---|---|
| `config.py` | base model name, hyper-parameters, thresholds |
| `validate_dataset.py` | dataset quality gate → `reports/dataset_validation.md` |
| `train.py` | fine-tune PhoBERT (multi-head) → `models/ecobite-intent-v0/` |
| `evaluate.py` | metrics on the test split + challenge set → `reports/evaluation.md` |

Order: `build_dataset.py` → `validate_dataset.py` → `train.py` → `evaluate.py`.
