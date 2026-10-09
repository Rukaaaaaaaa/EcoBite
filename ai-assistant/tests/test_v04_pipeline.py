"""Tooling of the pre-blind / retrain process: training data v0.4, blind-set gate, freeze manifest, blind evaluator guards.  No model is loaded here.

    python -m unittest tests.test_v04_pipeline
"""

import json
import os
import re
import subprocess
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
from common.constraints import strip_accents  # noqa: E402

V4 = ROOT / "dataset" / "processed" / "v0.4"
ENV = {**os.environ, "PYTHONIOENCODING": "utf-8"}


def read(p):
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", strip_accents(s))).strip()


def run(*args):
    return subprocess.run([sys.executable, *args], cwd=ROOT, capture_output=True, text=True, encoding="utf8", env=ENV)


class TrainingData(unittest.TestCase):
    def test_no_text_is_in_two_splits(self):
        seen = {}
        for sp in ("train", "validation", "test"):
            for r in read(V4 / f"{sp}.jsonl"):
                k = norm(r["text"])
                self.assertNotIn(k, seen, (sp, seen.get(k), r["text"]))
                seen[k] = sp

    def test_records_have_the_head_format(self):
        from common import labels as L
        for r in read(V4 / "train.jsonl")[:400]:
            self.assertTrue(r["intent"] and set(r["intent"]) <= set(L.INTENTS))
            self.assertTrue(set(r["avoid"]) <= set(L.AVOID) and set(r["health_context"]) <= set(L.HEALTH_CONTEXT))
            self.assertTrue(set(r["dietary_preferences"]) <= set(L.DIETARY_PREFERENCES) and set(r["meal_type"]) <= set(L.MEAL_TYPES))
            self.assertTrue(r["intent"] != ["UNKNOWN"] or r["response_type"] == "UNKNOWN")

    def test_the_builder_does_not_read_any_blind_set(self):
        import ast
        tree = ast.parse((ROOT / "dataset" / "build_v04.py").read_text(encoding="utf8"))
        doc = ast.get_docstring(tree)
        strings = [n.value for n in ast.walk(tree) if isinstance(n, ast.Constant) and isinstance(n.value, str) and n.value != doc and "blind" in n.value.lower() and n.value != "blind_read"]
        strings = [x for x in strings if not x.startswith(("v0.", "Rules", "Sources")) and len(x) < 60]
        self.assertEqual(strings, [])
        self.assertEqual(json.loads((V4 / "manifest.json").read_text(encoding="utf8"))["blind_read"], False)

    def test_training_never_overwrites_the_default_model_with_custom_data(self):
        r = run("training/train.py", "--data-dir", str(V4), "--epochs", "0")
        self.assertEqual(r.returncode, 2)
        self.assertIn("Refusing to overwrite", r.stdout)


class BlindGate(unittest.TestCase):
    def test_the_blind_set_passes_its_validator(self):
        r = run("training/validate_blind_v1.py")
        self.assertEqual(r.returncode, 0, r.stdout[-1200:])

    def test_the_blind_set_is_not_inside_any_training_file(self):
        blind = {norm(json.loads(l)["input"]) for l in (ROOT / "dataset" / "blind" / "v1" / "single.jsonl").read_text(encoding="utf8").splitlines()}
        for sp in ("train", "validation", "test"):
            texts = {norm(r["text"]) for r in read(V4 / f"{sp}.jsonl")}
            self.assertFalse(blind & texts, sp)

    def test_blind_evaluator_selftest(self):
        self.assertEqual(run("evaluation/blind_eval.py", "--selftest").returncode, 0)

    def test_blind_evaluator_refuses_without_a_freeze(self):
        r = run("evaluation/blind_eval.py")
        self.assertEqual(r.returncode, 2)

    def test_the_first_blind_result_cannot_be_overwritten_or_redone(self):
        if not (ROOT / "reports" / "blind-v1-results.md").exists():
            self.skipTest("the first blind evaluation has not been run")
        before = (ROOT / "reports" / "blind-v1-results.md").read_bytes()
        r = run("evaluation/blind_eval.py", "--freeze", "reports/model-v0.4-freeze.json")
        self.assertEqual(r.returncode, 2)                      # refused: either the rules changed after the freeze (P0 fixes) or the result is permanent
        self.assertEqual((ROOT / "reports" / "blind-v1-results.md").read_bytes(), before)

    def test_blind_set_checksums_match(self):
        import hashlib
        d = ROOT / "dataset" / "blind" / "v1"
        for n, h in json.loads((d / "CHECKSUMS.json").read_text(encoding="utf8"))["sources"].items():
            self.assertEqual(hashlib.sha256((d / n).read_bytes()).hexdigest(), h, n)

    def test_old_blind_set_is_still_locked(self):
        import hashlib
        d = ROOT / "tests" / "blind"
        for n, md5 in json.loads((d / "blind_checksums.json").read_text(encoding="utf8"))["sources"].items():
            self.assertEqual(hashlib.md5((d / n).read_bytes()).hexdigest(), md5, n)


class Freeze(unittest.TestCase):
    def test_the_v04_model_weights_are_the_ones_that_were_evaluated(self):
        """The first freeze also hashed the rules; the P0 safety fixes changed the rules on purpose, so only the model files are compared here (no retraining happened)."""
        f = ROOT / "reports" / "model-v0.4-freeze.json"
        if not f.exists() or not (ROOT / "models" / "ecobite-intent-v0.4" / "heads.pt").exists():
            self.skipTest("model v0.4 or its freeze manifest is not on this machine")
        import hashlib
        spec = json.loads(f.read_text(encoding="utf8"))["files"]
        models = {k: v for k, v in spec.items() if k.replace("\\", "/").startswith("models/")}
        self.assertTrue(models)
        for k, h in models.items():
            self.assertEqual(hashlib.sha256((ROOT / k.replace("\\", "/")).read_bytes()).hexdigest(), h, k)

    def test_the_v1_0_freeze_is_intact(self):
        """reports/p0-fixes-freeze.json and reports/v1.0-freeze.json are the history of earlier steps (kept, not edited): each later step changed the rules on purpose, so the current manifest is v1.0-integration-freeze.json."""
        f = ROOT / "reports" / "v1.0-integration-freeze.json"
        if not f.exists() or not (ROOT / "models" / "ecobite-intent-v0.4" / "heads.pt").exists():
            self.skipTest("v1.0 integration freeze manifest or model not on this machine")
        r = run("evaluation/freeze_manifest.py", "check", str(f))
        self.assertEqual(r.returncode, 0, r.stdout)


if __name__ == "__main__":
    unittest.main()
