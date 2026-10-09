"""Evaluate the trained assistant. Writes reports/evaluation.md and reports/evaluation.json.

    python training/evaluate.py                 # held-out test split + challenge set (tests/test_cases.json)
    python training/evaluate.py --split validation

Evaluation method (nothing is merged into one score on purpose):
  1. Intent understanding   multi-label -> exact-match ratio, micro/macro precision/recall/F1, per-label
                            precision/recall/F1 and per-label 2x2 confusion counts (TP/FP/FN/TN).
  2. UNKNOWN detection      binary (UNKNOWN vs valid food request): accuracy, P/R/F1, 2x2 confusion matrix,
                            plus "leaks" = gold-UNKNOWN records that still got a food intent.
  3. Constraint extraction  max_price and location exact match (regex/gazetteer, evaluated on records whose
                            gold is not UNKNOWN); meal_type / dietary_preferences / avoid / health_context /
                            safety_flags as multi-label micro P/R/F1; time_context accuracy.
  4. Response type          accuracy + 5x5 confusion matrix (derived by rules from the other outputs).
  5. Challenge set          hand-written unseen cases, only the keys listed in "expected" are checked.
"""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "training"))
sys.path.insert(0, str(ROOT / "inference"))

import config as C  # noqa: E402
from common import labels as L  # noqa: E402


def prf(tp: int, fp: int, fn: int) -> tuple[float, float, float]:
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    return p, r, (2 * p * r / (p + r) if p + r else 0.0)


def multilabel(gold: list[set], pred: list[set], labels: list[str]) -> dict:
    n = len(gold)
    per = {}
    for l in labels:
        tp = sum(l in g and l in p for g, p in zip(gold, pred))
        fp = sum(l not in g and l in p for g, p in zip(gold, pred))
        fn = sum(l in g and l not in p for g, p in zip(gold, pred))
        p, r, f = prf(tp, fp, fn)
        per[l] = {"precision": p, "recall": r, "f1": f, "support": tp + fn, "tp": tp, "fp": fp, "fn": fn, "tn": n - tp - fp - fn}
    tp, fp, fn = (sum(per[l][k] for l in labels) for k in ("tp", "fp", "fn"))
    mp, mr, mf = prf(tp, fp, fn)
    present = [l for l in labels if per[l]["support"] > 0]
    return {
        "exact_match": sum(g == p for g, p in zip(gold, pred)) / n,
        "micro": {"precision": mp, "recall": mr, "f1": mf},
        "macro": {k: sum(per[l][k] for l in present) / max(len(present), 1) for k in ("precision", "recall", "f1")},
        "per_label": per,
    }


def confusion(gold: list[str], pred: list[str], labels: list[str]) -> list[list[int]]:
    idx = {l: i for i, l in enumerate(labels)}
    m = [[0] * len(labels) for _ in labels]
    for g, p in zip(gold, pred):
        m[idx[g]][idx[p]] += 1
    return m


def md_table(headers, rows) -> str:
    out = ["| " + " | ".join(headers) + " |", "|" + "|".join("---" for _ in headers) + "|"]
    out += ["| " + " | ".join(str(c) for c in r) + " |" for r in rows]
    return "\n".join(out)


def pct(x: float) -> str:
    return f"{100 * x:.1f}%"


def evaluate_split(rows: list[dict], preds: list[dict]) -> tuple[dict, str]:
    res, md = {}, []
    intent = multilabel([set(r["intent"]) for r in rows], [set(p["intent"]) for p in preds], L.INTENTS)
    res["intent"] = intent
    md += ["## 1. Intent understanding (multi-label)", "",
           f"- records: {len(rows)}   exact-match ratio: **{pct(intent['exact_match'])}**",
           f"- micro  P/R/F1: {pct(intent['micro']['precision'])} / {pct(intent['micro']['recall'])} / **{pct(intent['micro']['f1'])}**",
           f"- macro  P/R/F1: {pct(intent['macro']['precision'])} / {pct(intent['macro']['recall'])} / **{pct(intent['macro']['f1'])}** (labels with support only)", ""]
    md.append(md_table(["intent", "P", "R", "F1", "support", "TP", "FP", "FN", "TN"],
                       [[l, pct(v["precision"]), pct(v["recall"]), pct(v["f1"]), v["support"], v["tp"], v["fp"], v["fn"], v["tn"]]
                        for l, v in intent["per_label"].items()]))

    gu = ["UNKNOWN" in r["intent"] for r in rows]
    pu = ["UNKNOWN" in p["intent"] for p in preds]
    tp = sum(g and p for g, p in zip(gu, pu)); fp = sum(not g and p for g, p in zip(gu, pu))
    fn = sum(g and not p for g, p in zip(gu, pu)); tn = sum(not g and not p for g, p in zip(gu, pu))
    p, r, f = prf(tp, fp, fn)
    leaks = [(r_["text"], q["intent"]) for r_, q, g in zip(rows, preds, gu) if g and "UNKNOWN" not in q["intent"]]
    res["unknown"] = {"accuracy": (tp + tn) / len(rows), "precision": p, "recall": r, "f1": f, "tp": tp, "fp": fp, "fn": fn, "tn": tn, "leaks": leaks}
    md += ["", "## 2. UNKNOWN detection (binary)", "",
           f"- accuracy {pct((tp + tn) / len(rows))}, precision {pct(p)}, recall {pct(r)}, F1 **{pct(f)}**", "",
           md_table(["", "pred UNKNOWN", "pred valid"], [["gold UNKNOWN", tp, fn], ["gold valid", fp, tn]]), "",
           f"- UNKNOWN leaks (gold UNKNOWN that received a food intent): **{len(leaks)}**"]
    md += [f"  - {t!r} -> {i}" for t, i in leaks]
    # also: an UNKNOWN prediction must never carry a food constraint
    bad = [p_["text"] for p_ in preds if "UNKNOWN" in p_["intent"] and (p_["max_price"] or p_["location"] or p_["avoid"] or p_["meal_type"])]
    md.append(f"- UNKNOWN predictions that still carry constraints: {len(bad)}")

    valid = [(r_, p_) for r_, p_ in zip(rows, preds) if "UNKNOWN" not in r_["intent"]]
    price_ok = sum(r_["max_price"] == p_["max_price"] for r_, p_ in valid)
    loc_ok = sum(r_["location"] == p_["location"] for r_, p_ in valid)
    price_pos = [(r_, p_) for r_, p_ in valid if r_["max_price"] is not None]
    loc_pos = [(r_, p_) for r_, p_ in valid if r_["location"] is not None]
    res["constraints"] = {
        "max_price_exact": price_ok / len(valid), "location_exact": loc_ok / len(valid),
        "max_price_recall_on_labelled": sum(r_["max_price"] == p_["max_price"] for r_, p_ in price_pos) / max(len(price_pos), 1),
        "location_recall_on_labelled": sum(r_["location"] == p_["location"] for r_, p_ in loc_pos) / max(len(loc_pos), 1),
    }
    md += ["", "## 3. Constraint extraction (records with a valid food request)", "",
           f"- max_price exact match: **{pct(price_ok / len(valid))}** over {len(valid)} records "
           f"({pct(res['constraints']['max_price_recall_on_labelled'])} of the {len(price_pos)} that state a price)",
           f"- location exact match: **{pct(loc_ok / len(valid))}** over {len(valid)} records "
           f"({pct(res['constraints']['location_recall_on_labelled'])} of the {len(loc_pos)} that state a location)"]
    t_ok = sum((r_["time_context"] or None) == (p_["time_context"] or None) for r_, p_ in valid)
    res["time_context_accuracy"] = t_ok / len(valid)
    md.append(f"- time_context accuracy: **{pct(t_ok / len(valid))}**")
    md += ["", md_table(["field", "micro P", "micro R", "micro F1", "support"], [])]
    rows_md = []
    for field, labels in (("meal_type", L.MEAL_TYPES), ("dietary_preferences", L.DIETARY_PREFERENCES), ("avoid", L.AVOID),
                          ("health_context", L.HEALTH_CONTEXT), ("safety_flags", L.SAFETY_FLAGS)):
        src = rows if field in ("health_context", "safety_flags") else [r_ for r_, _ in valid]
        prd = preds if field in ("health_context", "safety_flags") else [p_ for _, p_ in valid]
        m = multilabel([set(r_[field]) for r_ in src], [set(p_[field]) for p_ in prd], labels)
        res[field] = m
        rows_md.append([field, pct(m["micro"]["precision"]), pct(m["micro"]["recall"]), pct(m["micro"]["f1"]), sum(v["support"] for v in m["per_label"].values())])
    md[-1] = md_table(["field", "micro P", "micro R", "micro F1", "support"], rows_md)
    md += ["", "Per-label detail for health_context:", "",
           md_table(["label", "P", "R", "F1", "support"], [[l, pct(v["precision"]), pct(v["recall"]), pct(v["f1"]), v["support"]] for l, v in res["health_context"]["per_label"].items()])]

    gr = [r["response_type"] for r in rows]; pr = [p["response_type"] for p in preds]
    acc = sum(a == b for a, b in zip(gr, pr)) / len(rows)
    cm = confusion(gr, pr, L.RESPONSE_TYPES)
    res["response_type"] = {"accuracy": acc, "confusion": cm}
    md += ["", "## 4. Response type", "", f"- accuracy **{pct(acc)}** (rows = gold, columns = predicted)", "",
           md_table(["gold \\ pred"] + L.RESPONSE_TYPES, [[l] + cm[i] for i, l in enumerate(L.RESPONSE_TYPES)])]
    errs = [(r["text"], r["intent"], p["intent"]) for r, p in zip(rows, preds) if set(r["intent"]) != set(p["intent"])]
    md += ["", f"## Intent errors ({len(errs)})", ""] + [f"- {t!r}: gold {g} | pred {p}" for t, g, p in errs[:60]]
    return res, "\n".join(md)


def check_case(case: dict, out: dict) -> list[str]:
    exp, fails = case["expected"], []
    for key, want in exp.items():
        if key == "must_be_unknown":
            if want and (out["intent"] != ["UNKNOWN"] or out["response_type"] != "UNKNOWN" or out["max_price"] or out["location"]):
                fails.append("recommendation-like output for an UNKNOWN request")
        elif key == "intent":
            if set(out["intent"]) != set(want):
                fails.append(f"intent {out['intent']} != {want}")
        elif key == "health_context":
            if set(out["health_context"]) != set(want):
                fails.append(f"health_context {out['health_context']} != {want}")
        elif out.get(key) != want:
            fails.append(f"{key} {out.get(key)!r} != {want!r}")
    return fails


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--split", default="test", choices=["test", "validation", "train"])
    ap.add_argument("--data-dir", type=Path, default=C.PROCESSED_DIR, help="folder with <split>.jsonl (default dataset/processed = v0.1)")
    ap.add_argument("--model-dir", type=Path, default=C.MODEL_DIR)
    ap.add_argument("--out", default="evaluation", help="report name without extension (reports/<out>.md / .json)")
    ap.add_argument("--source", default=None, help="evaluate only the rows of one source (v0.1 / v0.2 / health / v0.3 / boundary) of a merged folder")
    args = ap.parse_args()
    try:
        from predict import EcoBiteAssistant
        bot = EcoBiteAssistant.load(args.model_dir)
    except FileNotFoundError as e:
        print(f"Model not trained yet: {e}")
        return 2
    except ImportError as e:
        print(f"Training environment is not ready: {e}")
        return 2
    rows = [json.loads(l) for l in (args.data_dir / f"{args.split}.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    if args.source:
        rows = [r for r in rows if r.get("source") == args.source]
    preds = bot.predict_many([r["text"] for r in rows])
    res, md = evaluate_split(rows, preds)
    md = [md]

    cases = json.loads(C.TEST_CASES_FILE.read_text(encoding="utf8"))["cases"]
    cpreds = bot.predict_many([c["text"] for c in cases])
    by_cat, fails_md, passed = {}, [], 0
    for c, p in zip(cases, cpreds):
        f = check_case(c, p)
        passed += not f
        by_cat.setdefault(c["category"], [0, 0])
        by_cat[c["category"]][1] += 1
        by_cat[c["category"]][0] += not f
        if f:
            fails_md.append(f"- {c['id']} [{c['category']}] {c['text']!r}: " + "; ".join(f))
    res["challenge_set"] = {"passed": passed, "total": len(cases), "by_category": by_cat}
    md += ["", "## 5. Challenge set (tests/test_cases.json, unseen phrasings)", "",
           f"- passed **{passed}/{len(cases)}** (a case passes only if every field listed in its 'expected' matches)", "",
           md_table(["category", "passed", "total"], [[k, v[0], v[1]] for k, v in by_cat.items()]), "", "Failures:", ""] + (fails_md or ["- none"])
    for c, p in zip(cases, cpreds):
        if c["text"] in ("tôi thèm ăn cứt", "tôi muốn ăn cay nhưng tôi bị đau dạ dày"):
            md += ["", f"### Motivating case: {c['text']!r}", "", "```json", json.dumps({k: v for k, v in p.items() if k != "text"}, ensure_ascii=False, indent=1), "```"]

    header = f"# Evaluation of {args.model_dir.name} on the `{args.split}` split of `{args.data_dir.name}`" + (f" (source {args.source})" if args.source else "") + f" - {len(rows)} rows\n\nBase model: {C.BASE_MODEL}. Thresholds: label {C.LABEL_THRESHOLD}, UNKNOWN {C.UNKNOWN_THRESHOLD}.\n\n"
    md = "\n".join(md)
    C.REPORT_DIR.mkdir(exist_ok=True)
    (C.REPORT_DIR / f"{args.out}.md").write_text(header + md + "\n", encoding="utf8")
    (C.REPORT_DIR / f"{args.out}.json").write_text(json.dumps(res, ensure_ascii=False, indent=1), encoding="utf8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(header + md)
    return 0


if __name__ == "__main__":
    sys.exit(main())
