"""All tunable settings of the EcoBite AI Assistant training project in one place."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PROCESSED_DIR = ROOT / "dataset" / "processed"
MODEL_DIR = Path(os.environ["ECOBITE_MODEL_DIR"]) if os.environ.get("ECOBITE_MODEL_DIR") else ROOT / "models" / "ecobite-intent-v0"   # not committed (see models/README.md); ECOBITE_MODEL_DIR selects another version (e.g. models/ecobite-intent-v0.4)
REPORT_DIR = ROOT / "reports"
TEST_CASES_FILE = ROOT / "tests" / "test_cases.json"

# --- Pretrained Vietnamese encoder (change here to try another model) ---------------------------
# vinai/phobert-base-v2: RoBERTa-base pretrained on 20 GB of Vietnamese text (~135M params, ~540 MB).
# Chosen because it is the strongest widely-used open Vietnamese encoder at "base" size and trains on CPU
# for a dataset this small. Alternatives: "NlpHUST/vibert4news-base-cased", "xlm-roberta-base" (multilingual).
# Known limitation: PhoBERT expects word-segmented input; we feed raw syllables (no segmenter dependency),
# which the model tolerates but is slightly weaker. See README "Known limitations".
BASE_MODEL = "vinai/phobert-base-v2"
MAX_LENGTH = 64

# --- Training -----------------------------------------------------------------------------------
SEED = 42
EPOCHS = 15
BATCH_SIZE = 16
LEARNING_RATE = 5e-5
HEAD_LEARNING_RATE = 2e-3     # the freshly initialised classification heads learn faster
WEIGHT_DECAY = 0.01
WARMUP_RATIO = 0.1
PATIENCE = 5                  # stop if validation score has not improved for N epochs

# --- Decision thresholds (inference) -----------------------------------------------------------
LABEL_THRESHOLD = 0.5         # multi-label heads: probability >= threshold -> label on
UNKNOWN_THRESHOLD = 0.5       # P(UNKNOWN) >= threshold -> request is rejected as UNKNOWN
