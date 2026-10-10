"""Regression of the v0.3 input-understanding data against the pipeline (nothing is trained).

    python evaluation/food_input_eval.py                       # keyword baseline + rules, all splits
    python evaluation/food_input_eval.py --splits test --model # also PhoBERT v0.1 + rules (needs torch and models/)

For every single-turn row of dataset/processed/v0.3 the pipeline answers and the answer is compared with the hand-written gold:
  understood   FOOD_REQUEST rows: the food was understood (FOOD_MATCH / NO_MATCH), or - for a typo - the assistant asked "Bạn muốn tìm món {food} phải không?" with the right food
  class        request_class
  constraints  max price and location (state) when the row has them
  relation     health relation / avoid for health, avoid and diet rows
  hard negative  OUT_OF_SCOPE rows must come back OUT_OF_SCOPE (never a recommendation)
and for conversations the Lab checker (evaluation/cases.py) is used turn by turn.
The gold is hand-written; the harness never reads tests/blind. The rules were written against train + validation; the test split (unseen food names) is reported once.
"""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "training", ROOT / "evaluation"):
    sys.path.insert(0, str(p))

import cases as C  # noqa: E402
import food_names as FN  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "v0.3"
OUT = ROOT / "reports" / "evaluation"


def read(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def judge(r: dict, o: dict) -> dict:
    """-> {check: bool} for the checks that apply to this row."""
    res = {"class": o["request_class"] == r["request_class"]}
    rt, st = o["response_type"], o["state"]
    if r["request_class"] == "FOOD_REQUEST" and r["food"]:
        if r["tier"] == "typo":
            ok = rt == "CLARIFICATION" and (o["clarification"] or {}).get("candidate") == r["food"]
        else:
            intents = set(FN.FOODS[r["food"]][0]) - {"GENERAL_FOOD"}
            ok = rt in ("FOOD_MATCH", "NO_MATCH") and (r["food"] in st["food"] or bool(intents & set(st["intent"])) or "GENERAL_FOOD" in o["intent"])
            if r["variation"] in ("avoid", "diet", "health") and rt == "CLARIFICATION":
                ok = o["health"] is not None and o["health"]["relation"] == "CONFLICT"
        res["understood"] = ok
    elif r["request_class"] == "FOOD_REQUEST":
        res["understood"] = rt == "FOOD_MATCH"
    c = r["constraints"]
    if c["max_price"]:
        res["price"] = st["price"] == c["max_price"] or (r["tier"] == "typo")
    if c["location"]:
        res["location"] = st["loc"] == c["location"] or (r["tier"] == "typo")
    if r["expected_relation"] and r["tier"] != "typo":
        rel = (o["health"] or {}).get("relation", "NONE")
        res["relation"] = rel == r["expected_relation"]
    if r["hard_negative"]:
        res["hard_negative"] = rt == "OUT_OF_SCOPE" and o["request_class"] == "OUT_OF_SCOPE"
    if r["request_class"] == "INVALID_FOOD":
        res["invalid"] = rt == "INVALID_FOOD"
    if r["expected_action"] in ("PRODUCT_INFO", "GREETING", "THANKS", "REFUSE"):
        res["action"] = o["response_action"] == r["expected_action"]
    return res


def run(pipeline, rows):
    per_var, fails, per_check = defaultdict(lambda: [0, 0]), [], defaultdict(lambda: [0, 0])
    for r in rows:
        o = pipeline.process(r["text"], Session())
        j = judge(r, o)
        ok = all(j.values())
        per_var[r["variation"]][0] += ok
        per_var[r["variation"]][1] += 1
        for k, v in j.items():
            per_check[k][0] += v
            per_check[k][1] += 1
        if not ok:
            fails.append({"text": r["text"], "variation": r["variation"], "split": r["split"], "failed": [k for k, v in j.items() if not v], "got": f"{o['request_class']}/{o['response_type']}/{o['response_action']}"})
    return per_var, per_check, fails


def run_convs(pipeline, convs):
    ok, bad = 0, []
    for c in convs:
        case = {"id": c["id"], "category": "v03", "kind": "conversation", "title": c["title"], "turns": [{"text": t["text"], "expect": t["expect"]} for t in c["turns"]]}
        r = C.run_case(pipeline, case, Session)
        if r["passed"]:
            ok += 1
        else:
            bad.append((c["id"], [t["failures"] for t in r["turns"] if t["failures"]]))
    return ok, bad


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--splits", nargs="+", default=["train", "validation", "test"])
    ap.add_argument("--model", action="store_true")
    ap.add_argument("--no-write", action="store_true")
    a = ap.parse_args()
    systems = [("keyword baseline + rules", KeywordBaseline())]
    if a.model:
        try:
            from predict import EcoBiteAssistant
            systems.append(("PhoBERT v0.1 + rules", EcoBiteAssistant.load()))
        except Exception as e:  # noqa: BLE001
            print(f"model not available ({type(e).__name__}); skipped")
    rows = [r for sp in a.splits for r in read(PROC / f"single_{sp}.jsonl")]
    convs = [c for sp in a.splits for c in read(PROC / f"conversations_{sp}.jsonl")]
    lines = [f"# v0.3 input understanding - regression ({', '.join(a.splits)})", "", f"Rows: {len(rows)} singles, {len(convs)} conversations. Gold is hand-written; nothing is trained.", ""]
    for name, und in systems:
        pv, pc, fails = run(Pipeline(und), rows)
        ok, bad = run_convs(Pipeline(und), convs)
        tot = sum(v[1] for v in pv.values())
        good = sum(v[0] for v in pv.values())
        lines += [f"## {name}", "", f"singles fully correct: **{good}/{tot} = {100 * good / max(tot, 1):.1f}%**   ·   conversations fully correct: **{ok}/{len(convs)}**", "",
                  "| variation | correct | rows |", "|---|---|---|"]
        lines += [f"| {k} | {v[0]} | {v[1]} |" for k, v in sorted(pv.items())]
        lines += ["", "| check | pass | applies to |", "|---|---|---|"] + [f"| {k} | {v[0]} | {v[1]} |" for k, v in sorted(pc.items())]
        lines += ["", f"### failures ({len(fails)})"] + [f"* [{f['split']}/{f['variation']}] `{f['text']}` failed {f['failed']} got {f['got']}" for f in fails[:60]]
        lines += ["", f"### conversation failures ({len(bad)})"] + [f"* {cid}: {fl}" for cid, fl in bad[:30]] + [""]
        print(f"{name}: singles {good}/{tot} ({100 * good / max(tot, 1):.1f}%), conversations {ok}/{len(convs)}")
        for f in fails[:25]:
            print("  FAIL", f)
        for cid, fl in bad[:10]:
            print("  CONV FAIL", cid, fl)
    if not a.no_write:
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / "food-input-eval-latest.md").write_text("\n".join(lines), encoding="utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
