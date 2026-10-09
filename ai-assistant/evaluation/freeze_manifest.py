"""Freeze manifest: sha256 of everything that decides the assistant's behaviour, written when the model is frozen and re-checked before the first blind run.

    python evaluation/freeze_manifest.py write --model-dir models/ecobite-intent-v0.4 --out reports/model-v0.4-freeze.json
    python evaluation/freeze_manifest.py check reports/model-v0.4-freeze.json      # exit 1 if anything changed

Covered: every .py under inference/ and common/ (rules, policies, lexicons, pipeline), the model weights (heads.pt, the encoder weight file, tokenizer, meta.json),
the training data of this model (dataset/processed/v0.4), and the blind set itself (dataset/blind/v1). The blind set must not change between its creation and the evaluation;
the rules and the model must not change between the normal test evaluation and the blind evaluation.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent


def sha(p: Path) -> str:
    h = hashlib.sha256()
    with p.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def collect(model_dir: Path) -> dict[str, str]:
    files: list[Path] = []
    files += sorted((ROOT / "inference").glob("*.py")) + sorted((ROOT / "common").glob("*.py"))
    files += sorted((ROOT / "dataset" / "processed" / "v0.4").glob("*.jsonl")) + sorted((ROOT / "dataset" / "blind" / "v1").glob("*.jsonl"))
    if model_dir.exists():
        files += [p for p in sorted(model_dir.rglob("*")) if p.is_file()]
    return {p.relative_to(ROOT).as_posix() if p.is_relative_to(ROOT) else str(p): sha(p) for p in files}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("cmd", choices=["write", "check"])
    ap.add_argument("target", nargs="?")
    ap.add_argument("--model-dir", type=Path, default=ROOT / "models" / "ecobite-intent-v0.4")
    ap.add_argument("--out", type=Path)
    a = ap.parse_args()
    a.model_dir = a.model_dir.resolve()
    if a.cmd == "write":
        data = {"note": "sha256 of rules, model and data at freeze time", "model_dir": a.model_dir.relative_to(ROOT).as_posix() if a.model_dir.is_relative_to(ROOT) else str(a.model_dir),
                "files": collect(a.model_dir)}
        (a.out or ROOT / "reports" / "model-v0.4-freeze.json").write_text(json.dumps(data, indent=1), encoding="utf8")
        print(f"froze {len(data['files'])} files")
        return 0
    spec = json.loads(Path(a.target).read_text(encoding="utf8"))
    model_dir = ROOT / spec["model_dir"]
    now = collect(model_dir)
    changed = sorted(k for k, v in spec["files"].items() if now.get(k) != v)
    added = sorted(set(now) - set(spec["files"]))
    if changed or added:
        print("FREEZE BROKEN\n changed/missing:", changed[:20], "\n added:", added[:20])
        return 1
    print(f"freeze intact ({len(spec['files'])} files)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
