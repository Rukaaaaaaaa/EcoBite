# models

`ecobite-intent-v0/` is created by `python training/train.py` (≈ 540 MB: PhoBERT encoder + heads). It is **git-ignored**.

How to share a trained model with the team (not in normal Git):
- upload the `ecobite-intent-v0/` folder (zip) to the team's shared drive / Hugging Face private repo / Git LFS, and
- put the link here + the date and the git commit of the dataset it was trained on (`meta.json` inside the folder records the base model and sizes).

To use a downloaded model: unzip it to `ai-assistant/models/ecobite-intent-v0/` (it must contain `encoder/`, `heads.pt`, `meta.json`).

Without this folder the Lab still starts (`run_lab.bat` detects it) but only with the keyword baseline and a warning banner.
