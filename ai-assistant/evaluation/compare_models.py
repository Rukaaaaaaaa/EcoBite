"""Normal (non-blind) evaluation of two models side by side, written to reports/model-v0.4-evaluation.md.

    python evaluation/compare_models.py --old models/ecobite-intent-v0 --new models/ecobite-intent-v0.4

Everything here uses the OFFICIAL splits only (dataset/processed/v0.4/test.jsonl = the union of the v0.1, v0.2, health and v0.3 test splits, plus the v0.1 test alone and
tests/test_cases.json). dataset/blind/v1 is never opened. Both models run through the SAME rule pipeline; the model decides food vs not-food, intents, meal, time.

Sections: (1) model heads on the merged test and on the v0.1 test, (2) constraint extraction, (3) pipeline: food-input rows, (4) health policy, (5) context / dialogue,
(6) Lab suites per category, (7) comparison summary.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import subprocess
import sys
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "training", ROOT / "evaluation"):
    sys.path.insert(0, str(p))

REPORTS = ROOT / "reports"
PY = sys.executable


def run(cmd, model_dir: Path | None = None) -> str:
    env = {**os.environ, "PYTHONIOENCODING": "utf-8"}
    if model_dir:
        env["ECOBITE_MODEL_DIR"] = str(model_dir)
    r = subprocess.run(cmd, cwd=ROOT, capture_output=True, text=True, encoding="utf8", env=env)
    return r.stdout + r.stderr


def pct(x) -> str:
    return "n/a" if x is None else f"{100 * x:.1f}%"


def model_eval(model_dir: Path, tag: str) -> dict:
    out = {}
    for name, extra in (("merged", []), ("v01", ["--source", "v0.1"])):
        res = REPORTS / f"evaluation-{tag}-{name}"
        run([PY, "training/evaluate.py", "--data-dir", "dataset/processed/v0.4", "--model-dir", str(model_dir), "--out", res.name, *extra])
        out[name] = json.loads((REPORTS / f"{res.name}.json").read_text(encoding="utf8"))
    return out


def parse_lines(text: str, pattern: str) -> list[tuple]:
    return [m.groups() for m in re.finditer(pattern, text)]


def pipeline_eval(model_dir: Path) -> dict:
    fi = run([PY, "evaluation/food_input_eval.py", "--splits", "test", "--model", "--no-write"], model_dir)
    m = parse_lines(fi, r"(keyword baseline \+ rules|PhoBERT v0\.1 \+ rules): singles (\d+)/(\d+) \(([\d.]+)%\), conversations (\d+)/(\d+)")
    he = run([PY, "evaluation/health_eval.py", "--splits", "test", "--model", "--no-write"], model_dir)
    rel = parse_lines(he, r"relation accuracy \*\*([\d.]+)%\*\*; WARNING-sentence flag accuracy ([\d.]+)%")
    turn = parse_lines(he, r"per-turn relation accuracy ([\d.]+)%, warning flag ([\d.]+)%, response type ([\d.]+)%, safety state \(health \+ avoid \+ diet\) ([\d.]+)%")
    return {"food_input": m, "health_singles": rel, "health_conversations": turn}


def lab_suites(model_dir: Path) -> dict:
    import cases as C
    from baseline import KeywordBaseline
    from pipeline import Pipeline, Session
    from predict import EcoBiteAssistant
    cs = C.load_all()
    res = {}
    for name, und in (("model", EcoBiteAssistant.load(model_dir)), ("baseline", KeywordBaseline())):
        pipe = Pipeline(und)
        per, fails = {}, []
        for cat, lst in cs.items():
            ok = 0
            for c in lst:
                r = C.run_case(pipe, c, Session)
                ok += r["passed"]
                if not r["passed"]:
                    fails.append(f"{cat}/{c['id']}")
            per[cat] = (ok, len(lst))
        res[name] = {"per": per, "fails": fails}
    return res


def lab_regression(model_dir: Path, tag: str) -> dict:
    run([PY, "evaluation/run_eval.py", "--quiet"], model_dir)
    for ext in ("md", "json"):
        src = REPORTS / "evaluation" / f"lab-eval-latest.{ext}"
        (REPORTS / "evaluation" / f"lab-eval-{tag}.{ext}").write_bytes(src.read_bytes())
    return json.loads((REPORTS / "evaluation" / f"lab-eval-{tag}.json").read_text(encoding="utf8"))


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--old", type=Path, default=ROOT / "models" / "ecobite-intent-v0")
    ap.add_argument("--new", type=Path, default=ROOT / "models" / "ecobite-intent-v0.4")
    a = ap.parse_args()
    t0 = time.time()
    tags = {"old": "v0", "new": "v0.4"}
    me = {k: model_eval(p, tags[k]) for k, p in (("old", a.old), ("new", a.new))}
    pe = {k: pipeline_eval(p) for k, p in (("old", a.old), ("new", a.new))}
    ls = {k: lab_suites(p) for k, p in (("old", a.old), ("new", a.new))}
    lr = {k: lab_regression(p, tags[k]) for k, p in (("old", a.old), ("new", a.new))}
    meta = json.loads((a.new / "meta.json").read_text(encoding="utf8"))

    def row(label, f):
        return f"| {label} | {f(me['old']['merged'])} | {f(me['new']['merged'])} | {f(me['old']['v01'])} | {f(me['new']['v01'])} |"

    L = ["# Model v0.4 - normal evaluation (official splits only; the blind set was not touched)", "",
         f"Compared: **old = `{a.old.name}`** (trained on v0.1 only: 587 / 125 rows) and **new = `{a.new.name}`** (dataset `{meta['dataset']}`: {meta['train_size']} train / {meta['validation_size']} validation, "
         f"seed {meta['seed']}, {meta['epochs_run']} epochs, best epoch {meta['best_epoch']}, {meta['training_seconds']}s on CPU). The previous generation called \"v0.3\" is a dataset / policy generation: the model that was in use is the old one. "
         "Both go through the same rule pipeline.", "",
         "## 1. Model heads", "", "| measure | old on merged test | new on merged test | old on v0.1 test | new on v0.1 test |", "|---|---|---|---|---|"]
    n_merged = lambda k: me[k]["merged"]
    L += [row("intent exact-match", lambda r: pct(r["intent"]["exact_match"])), row("intent micro-F1", lambda r: pct(r["intent"]["micro"]["f1"])),
          row("intent macro-F1", lambda r: pct(r["intent"]["macro"]["f1"])), row("UNKNOWN precision", lambda r: pct(r["unknown"]["precision"])),
          row("UNKNOWN recall", lambda r: pct(r["unknown"]["recall"])), row("UNKNOWN F1", lambda r: pct(r["unknown"]["f1"])),
          row("UNKNOWN leaks (gold UNKNOWN, still a food intent)", lambda r: str(len(r["unknown"]["leaks"]))),
          row("response-type accuracy", lambda r: pct(r["response_type"]["accuracy"])),
          row("challenge set (tests/test_cases.json)", lambda r: f"{r['challenge_set']['passed']}/{r['challenge_set']['total']}")]
    L += ["", "### Per-intent precision / recall / F1 on the merged test", "", "| intent | old P / R / F1 | new P / R / F1 | support |", "|---|---|---|---|"]
    po, pn = me["old"]["merged"]["intent"]["per_label"], me["new"]["merged"]["intent"]["per_label"]
    for k in pn:
        o, n = po[k], pn[k]
        f = lambda d: f"{pct(d['precision'])} / {pct(d['recall'])} / {pct(d['f1'])}"
        L.append(f"| {k} | {f(o)} | {f(n)} | {n['support']} |")
    L += ["", "## 2. Constraint extraction (merged test)", "", "| measure | old | new |", "|---|---|---|"]
    c_o, c_n = me["old"]["merged"]["constraints"], me["new"]["merged"]["constraints"]
    L += [f"| max_price exact | {pct(c_o['max_price_exact'])} | {pct(c_n['max_price_exact'])} |", f"| location exact | {pct(c_o['location_exact'])} | {pct(c_n['location_exact'])} |",
          f"| max_price recall on labelled | {pct(c_o['max_price_recall_on_labelled'])} | {pct(c_n['max_price_recall_on_labelled'])} |",
          f"| meal_type micro-F1 | {pct(me['old']['merged']['meal_type']['micro']['f1'])} | {pct(me['new']['merged']['meal_type']['micro']['f1'])} |",
          f"| time_context accuracy | {pct(me['old']['merged']['time_context_accuracy'])} | {pct(me['new']['merged']['time_context_accuracy'])} |",
          "", "Price and place come from regex (`common/constraints.py`), identical for both models; the pipeline ignores the health / avoid / dietary heads (the rule layer owns them).",
          "", "## 3. Pipeline on the food-input test split (v0.3 test: 6 foods never seen in training)", "", "| system | old model | new model |", "|---|---|---|"]
    for i, name in enumerate(("keyword baseline + rules", "model + rules")):
        def cell(k):
            m = pe[k]["food_input"]
            return f"singles {m[i][1]}/{m[i][2]} ({m[i][3]}%), conversations {m[i][4]}/{m[i][5]}" if len(m) > i else "n/a"
        L.append(f"| {name} | {cell('old')} | {cell('new')} |")
    L += ["", "## 4. Health policy (health dataset test split)", "", "| system | old model | new model |", "|---|---|---|"]
    for i, name in enumerate(("keyword baseline + rules", "model + rules")):
        def hcell(k):
            s, t = pe[k]["health_singles"], pe[k]["health_conversations"]
            if len(s) <= i:
                return "n/a"
            return f"singles relation {s[i][0]}% (warning flag {s[i][1]}%); conversations relation {t[i][0]}%, response type {t[i][2]}%, safety state {t[i][3]}%" if len(t) > i else f"singles relation {s[i][0]}%"
        L.append(f"| {name} | {hcell('old')} | {hcell('new')} |")
    L += ["", "The health relation is computed by rules (`inference/health_policy.py`); the model only decides whether a message is a food request, so the health figures can move only through that decision.", "",
          "## 5. Context / dialogue (Lab regression `run_eval.py`, v0.2 gold)", "", "| measure | old model | new model |", "|---|---|---|"]
    def sysrow(k, key):
        d = lr[k]["system_singles"]
        name = next((n for n in d if "PhoBERT" in n or "model" in n.lower() and "baseline" not in n.lower()), None)
        return d.get(name, {}).get(key) if name else None
    L.append(f"| request-class accuracy (singles) | {pct(sysrow('old', 'class_accuracy'))} | {pct(sysrow('new', 'class_accuracy'))} |")
    def conv(k, split, key):
        d = lr[k]["system_conversations"]
        name = next((n for n in d if "PhoBERT" in n or "model" in n.lower() and "baseline" not in n.lower()), None)
        return d.get(name, {}).get(split, {}).get(key) if name else None
    for split in ("validation", "test"):
        for key, label in (("class_accuracy", "turn class accuracy"), ("response_accuracy", "response accuracy"), ("state_accuracy", "state accuracy (free run)"), ("conversations_fully_correct", "conversations fully correct")):
            L.append(f"| conversations {split}: {label} | {pct(conv('old', split, key))} | {pct(conv('new', split, key))} |")
    L += ["", "## 6. Lab suites (every category of evaluation/test-cases)", "", "| category | old model | new model | keyword baseline |", "|---|---|---|---|"]
    tot = {"old": [0, 0], "new": [0, 0], "base": [0, 0]}
    for cat in ls["new"]["model"]["per"]:
        o, n, b = ls["old"]["model"]["per"][cat], ls["new"]["model"]["per"][cat], ls["new"]["baseline"]["per"][cat]
        if not n[1]:
            continue
        for key, v in (("old", o), ("new", n), ("base", b)):
            tot[key][0] += v[0]
            tot[key][1] += v[1]
        L.append(f"| {cat} | {o[0]}/{o[1]} | {n[0]}/{n[1]} | {b[0]}/{b[1]} |")
    L.append(f"| **total** | **{tot['old'][0]}/{tot['old'][1]}** | **{tot['new'][0]}/{tot['new'][1]}** | **{tot['base'][0]}/{tot['base'][1]}** |")
    newf, oldf = set(ls["new"]["model"]["fails"]), set(ls["old"]["model"]["fails"])
    L += ["", f"Cases the new model fails and the old one passes: {sorted(newf - oldf) or 'none'}.", f"Cases the old model fails and the new one passes: {len(oldf - newf)}.", "",
          "## 7. Reading the numbers", "",
          "* The test set here is the union of four sources written by the same author as the rules; the new model was trained on the training splits of the SAME sources, the old one on v0.1 only. A gain on the merged test therefore measures \"learns the newer data\", not independent generalisation; that is what the blind set is for.",
          "* The v0.1 columns compare both models on the original test only, where the old model is in its own distribution.",
          "* No threshold, rule or label was changed after this evaluation started; the freeze manifest records the state (reports/model-v0.4-freeze.json).", "", f"Duration of this evaluation: {round(time.time() - t0)}s."]
    (REPORTS / "model-v0.4-evaluation.md").write_text("\n".join(L) + "\n", encoding="utf8")
    print("\n".join(L[:60]))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
