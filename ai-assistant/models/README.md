# models

`ecobite-intent-v0/` is created by `python training/train.py` (≈ 540 MB: PhoBERT encoder + heads). It is **git-ignored**.

How to share a trained model with the team (not in normal Git):
- upload the `ecobite-intent-v0/` folder (zip) to the team's shared drive / Hugging Face private repo / Git LFS, and
- put the link here + the date and the git commit of the dataset it was trained on (`meta.json` inside the folder records the base model and sizes).

To use a downloaded model: unzip it to `ai-assistant/models/ecobite-intent-v0/` (it must contain `encoder/`, `heads.pt`, `meta.json`).

Without this folder the Lab still starts (`run_lab.bat` detects it) but only with the keyword baseline and a warning banner.

## ecobite-intent-v0.4 (2026-10-08)

Second model, trained by `python training/train.py --data-dir dataset/processed/v0.4 --model-dir models/ecobite-intent-v0.4 --version v0.4 ...` (2341 train / 512 validation rows, seed 42, 10 epochs, best epoch 9, 7092 s on 4 CPU threads; `meta.json` records the hyperparameters, history, torch and transformers versions). Git-ignored like v0. Select it with the environment variable `ECOBITE_MODEL_DIR=models\ecobite-intent-v0.4`; `reports/model-v0.4-freeze.json` holds the sha256 of its files and of the rules it was evaluated with. Training log: `reports/train_log-v0.4.txt`.

## Which model the AI service (`service/server.py`) loads

**The one you name, and only that.** The Lab's own default (`training/config.py`) is still the old `ecobite-intent-v0`, but the production-facing service has **no default**: it refuses to start unless `ECOBITE_MODEL_DIR` is set (use `--no-model` to run the keyword baseline on purpose). The integration contract targets **v0.4**.

- `meta.json` of v0.4 says `"version": "v0.4"`; v0's has no `version` field, so the service reports it as `unknown`.
- `ECOBITE_EXPECTED_MODEL_VERSION=v0.4` makes the service stop if the directory is any other version (`run_service.bat` sets it).
- `ECOBITE_VERIFY_MODEL_HASH=1` additionally compares every model file with the sha256 in `reports/model-v0.4-freeze.json` (a few seconds for the 518 MB encoder).
- `python service\server.py --check` validates all of this without loading the model or starting anything.
- Once running, `GET http://127.0.0.1:8770/health` returns `understander`, `model_dir` and `model_version`, and the backend logs the same at its own startup.

**Backup:** the weights exist only where they were trained. Put them on the team's shared storage and write the link and date in this file; until then a lost machine means retraining (≈ 2 h on CPU).
