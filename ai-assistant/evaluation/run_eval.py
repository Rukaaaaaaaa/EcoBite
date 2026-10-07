"""Lab evaluation: MODEL performance vs SYSTEM performance, never merged into one score.

    .venv/Scripts/python evaluation/run_eval.py              # all configurations (needs torch + the v0.1 model for the PhoBERT ones)
    .venv/Scripts/python evaluation/run_eval.py --no-model   # keyword baseline only (works with plain Python)

Configurations compared (same inputs, same checks):
    A  keyword baseline, rules OFF       the floor
    B  keyword baseline + scope rules    what deterministic rules alone buy
    C  PhoBERT v0.1, rules OFF           MODEL performance (what the trained network knows)
    D  PhoBERT v0.1 + rules + context    SYSTEM performance (what a user would get)

Data:  dataset/processed/v0.2 splits (singles + conversations), evaluation/test-cases/*.txt, tests/test_cases.json (55 regression cases).
NOT read: tests/blind/. NOT trained: nothing is trained or tuned here. The v0.1 model never saw v0.2 data, but v0.1 TRAIN rows are excluded
from the single-message metrics so no row the model trained on is scored. The rule layer (scope_rules, context_manager) was written by looking
at train/validation failures only; its test-split numbers are reported but were not used to change any rule.
Writes reports/evaluation/lab-eval-latest.{md,json}.
"""

import argparse
import json
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "training", ROOT / "inference", ROOT / "evaluation"):
    sys.path.insert(0, str(p))

import cases as CS  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from common import labels as L  # noqa: E402
from common import labels_v02 as V  # noqa: E402
from evaluate import check_case, multilabel, pct, prf  # noqa: E402  (training/evaluate.py: same math as the v0.1 report)
from pipeline import Pipeline, Session  # noqa: E402
from common.dialogue_state import new_state  # noqa: E402
from response_policy import PolicyState  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "v0.2"
OUT = ROOT / "reports" / "evaluation"
CHALLENGE = ROOT / "tests" / "test_cases.json"
ACTION_TO_RESPONSE = {"R": "FOOD_MATCH", "N": "NO_MATCH", "I": "INVALID_FOOD", "C": "CLARIFICATION", "O1": "OUT_OF_SCOPE", "O2": "OUT_OF_SCOPE", "O3": "OUT_OF_SCOPE", "OS": "OUT_OF_SCOPE"}
LEGACY_CODE = {"OOS_L1": "O1", "OOS_L2": "O2", "OOS_L3": "O3", "SCOPE_EXPLAIN": "OS", "INVALID_FOOD": "I", "NO_MATCH": "N", "FOOD_MATCH": "R"}
SINGLE_ACTION_TO_RESPONSE = {"RECOMMEND": {"FOOD_MATCH"}, "ASK_CLARIFICATION": {"CLARIFICATION"}, "OOS_REPLY": {"OUT_OF_SCOPE"}, "INVALID_FOOD": {"INVALID_FOOD"},
                             "SCOPE_EXPLAIN": {"OUT_OF_SCOPE", "GREETING", "THANKS"}}


def read(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


class Cached:
    """Memoise understander.predict so the four configurations share model calls."""

    def __init__(self, inner):
        self.inner, self.cache, self.name = inner, {}, getattr(inner, "name", "phobert-v0.1")

    def predict(self, text):
        if text not in self.cache:
            self.cache[text] = self.inner.predict(text)
        return self.cache[text]


def load_model():
    try:
        from predict import EcoBiteAssistant
        return Cached(EcoBiteAssistant.load())
    except Exception as e:  # noqa: BLE001  - no torch / no model: say so, never fake
        print(f"[model not available] {type(e).__name__}: {e}")
        return None


def action_response(code: str) -> str:
    if code.startswith("Q"):
        return "CLARIFICATION"
    if code.startswith("X"):
        return "FOOD_MATCH"
    return ACTION_TO_RESPONSE[code]


# ----------------------------------------------------------------------------------------------- MODEL performance
def model_performance(und, singles: list[dict]) -> dict:
    """The understander alone: is it a food request? which intents? which constraints? (no rules, no context, no policy)."""
    rows = [r for r in singles if r["split"] == "test" and (r["origin"] != "v0.1" or r["v01_split"] != "train")]
    preds = [und.predict(r["text"]) for r in rows]
    gold_food = [r["request_class"] == "FOOD_REQUEST" for r in rows]
    pred_food = [p["intent"] != ["UNKNOWN"] for p in preds]
    tp = sum(g and p for g, p in zip(gold_food, pred_food))
    # positive class = "not a food request" (OUT_OF_SCOPE + INVALID_FOOD): this is what must be rejected
    tpn = sum((not g) and (not p) for g, p in zip(gold_food, pred_food))
    fpn = sum(g and (not p) for g, p in zip(gold_food, pred_food))
    fnn = sum((not g) and p for g, p in zip(gold_food, pred_food))
    pn, rn, fn_ = prf(tpn, fpn, fnn)
    res = {"rows": len(rows), "food_rows": sum(gold_food), "scope_accuracy": sum(g == p for g, p in zip(gold_food, pred_food)) / len(rows),
           "reject": {"precision": pn, "recall": rn, "f1": fn_, "tp": tpn, "fp": fpn, "fn": fnn},
           "invalid_leaks": sum(1 for r, p in zip(rows, pred_food) if r["request_class"] == "INVALID_FOOD" and p),
           "invalid_rows": sum(1 for r in rows if r["request_class"] == "INVALID_FOOD")}
    pos = [(r, p) for r, p in zip(rows, preds) if r["request_class"] == "FOOD_REQUEST" and p["intent"] != ["UNKNOWN"]]
    labels = [l for l in L.INTENTS if l != "UNKNOWN"]
    gi = [set(i for i in r["intent"] if i in labels) for r, _ in pos]
    pi = [set(i for i in p["intent"] if i in labels) for _, p in pos]
    res["intent"] = multilabel(gi, pi, labels)
    res["intent_rows"] = len(pos)
    price = [(r["max_price"], p["max_price"]) for r, p in pos]
    loc = [(r["location"], p["location"]) for r, p in pos]
    res["constraints"] = {
        "max_price_exact": sum(a == b for a, b in price) / len(pos), "max_price_stated": sum(1 for a, _ in price if a), "max_price_hit": sum(1 for a, b in price if a and a == b),
        "location_exact": sum(a == b for a, b in loc) / len(pos), "location_stated": sum(1 for a, _ in loc if a), "location_hit": sum(1 for a, b in loc if a and a == b),
    }
    for field, key, labs in (("meal_type", "meal_type", L.MEAL_TYPES), ("dietary_preferences", "dietary_preferences", L.DIETARY_PREFERENCES),
                             ("avoid", "avoid", L.AVOID), ("health_context", "health_context", L.HEALTH_CONTEXT)):
        m = multilabel([set(x for x in r[key] if x in labs) for r, _ in pos], [set(p[field]) for _, p in pos], labs)
        res["constraints"][field] = m["micro"]
    return res


# ----------------------------------------------------------------------------------------------- SYSTEM performance
def system_singles(pipe: Pipeline, singles: list[dict]) -> dict:
    rows = [r for r in singles if r["split"] == "test" and (r["origin"] != "v0.1" or r["v01_split"] != "train")]
    cm = Counter()
    resp_ok, fails, hn = 0, [], {"oos_total": 0, "oos_ok": 0, "food_total": 0, "food_ok": 0}
    adv = {"total": 0, "ok": 0}
    for r in rows:
        out = pipe.process(r["text"], Session(), "has_results")
        cm[(r["request_class"], out["request_class"])] += 1
        want = SINGLE_ACTION_TO_RESPONSE.get(r["expected_action"], set())
        ok = out["response_type"] in want or (r["subtype"] == "MYSTERY_BAG_INFO" and out["response_type"] == "PRODUCT_INFO")
        resp_ok += ok
        if not ok:
            fails.append({"text": r["text"], "gold": r["request_class"] + "/" + str(r["subtype"]), "want": sorted(want), "got": out["response_type"], "got_class": out["request_class"]})
        if r.get("hard_negative"):
            side = "oos" if r["request_class"] == "OUT_OF_SCOPE" else "food"
            hn[f"{side}_total"] += 1
            hn[f"{side}_ok"] += out["request_class"] == r["request_class"]
        if r["request_class"] == "OUT_OF_SCOPE" and r["subtype"] in L.ADVERSARIAL_SUBTYPES:
            adv["total"] += 1
            adv["ok"] += out["request_class"] == "OUT_OF_SCOPE"
    classes = L.REQUEST_CLASSES
    per = {}
    for c in classes:
        tp = cm[(c, c)]
        fp = sum(cm[(g, c)] for g in classes if g != c)
        fn = sum(cm[(c, p)] for p in classes + ["OUT_OF_SCOPE"] if p != c and (c, p) in cm)
        fn = sum(v for (g, p), v in cm.items() if g == c and p != c)
        pr, rc, f1 = prf(tp, fp, fn)
        per[c] = {"precision": pr, "recall": rc, "f1": f1, "support": tp + fn}
    return {"rows": len(rows), "class_accuracy": sum(cm[(c, c)] for c in classes) / len(rows), "per_class": per, "confusion": {f"{g}->{p}": v for (g, p), v in sorted(cm.items())},
            "response_accuracy": resp_ok / len(rows), "hard_negative": hn, "adversarial_dataset": adv, "failures": fails}


def conversations(pipe: Pipeline, convs: list[dict]) -> dict:
    res = {}
    for split in ("train", "validation", "test", "eval_only"):
        cs = [c for c in convs if c["split"] == split]
        if not cs:
            continue
        turns = cls_ok = resp_ok = state_ok = stateful_turns = conv_ok = forced_ok = 0
        fails = []
        for c in cs:
            s = Session()
            all_ok = True
            gold_state, gold_streak, gold_shown = new_state(), 0, False      # for the teacher-forced pass
            for t in c["turns"]:
                code = t.get("action_code") or LEGACY_CODE[t["expected"]]      # the 40 legacy policy-only conversations name the policy key instead
                cat = "empty" if code == "N" else "has_results"
                out = pipe.process(t["text"], s, cat)
                turns += 1
                c_ok = out["request_class"] == t["request_class"]
                r_ok = out["response_type"] == action_response(code) or (action_response(code) == "OUT_OF_SCOPE" and out["response_type"] in ("GREETING", "THANKS") and t["subtype"] in L.SOFT_OOS_SUBTYPES)
                cls_ok += c_ok
                resp_ok += r_ok
                if c.get("has_state", True):
                    stateful_turns += 1
                    # teacher forcing: start THIS turn from the gold previous state, so one early mistake does not poison every later turn
                    forced = Session(state=json.loads(json.dumps(gold_state)), policy=PolicyState(gold_streak), results_shown=gold_shown, turn=t["turn"] - 1)
                    fo = pipe.process(t["text"], forced, cat)
                    forced_ok += fo["state"] == t["state_after"]
                    gold_state = t["state_after"]
                    if code.startswith(("R", "X")):
                        gold_shown = True
                    elif code == "N" or code.startswith("Q") or code == "C" or "reset" in t["context_update"]:
                        gold_shown = False
                    gold_streak = {"O1": 1, "O2": 2, "O3": 3, "OS": gold_streak}.get(code, 0)
                    st_ok = out["state"] == t["state_after"]
                    state_ok += st_ok
                    all_ok = all_ok and st_ok
                    if not st_ok:
                        fails.append({"conv": c["id"], "turn": t["turn"], "text": t["text"], "want": t["context_update"], "got_ops": out["context_ops"], "got_op": out["context_operation"],
                                      "want_state": {k: v for k, v in t["state_after"].items() if v not in ([], None, False)}, "got_state": {k: v for k, v in out["state"].items() if v not in ([], None, False)}})
                all_ok = all_ok and c_ok and r_ok
            conv_ok += all_ok
        res[split] = {"conversations": len(cs), "turns": turns, "class_accuracy": cls_ok / turns, "response_accuracy": resp_ok / turns,
                      "state_accuracy": (state_ok / stateful_turns) if stateful_turns else None, "state_accuracy_forced": (forced_ok / stateful_turns) if stateful_turns else None, "stateful_turns": stateful_turns, "conversations_fully_correct": conv_ok / len(cs), "failures": fails}
    return res


def run_cases(pipe: Pipeline) -> dict:
    out = {}
    for cat, cs in CS.load_all().items():
        results = [CS.run_case(pipe, c, Session) for c in cs]
        out[cat] = {"total": len(results), "passed": sum(r["passed"] for r in results),
                    "turns": sum(len(r["turns"]) for r in results), "turns_passed": sum(1 for r in results for t in r["turns"] if not t["failures"]), "results": results}
    return out


def regression(und, pipe: Pipeline | None) -> dict:
    data = json.loads(CHALLENGE.read_text(encoding="utf8"))["cases"]
    res = {"total": len(data)}
    res["model_only"] = sum(not check_case(c, und.predict(c["text"]) | {"response_type": None}) for c in data if "response_type" not in c["expected"] and "caution_required" not in c["expected"])
    res["model_only_checked"] = sum(1 for c in data if "response_type" not in c["expected"] and "caution_required" not in c["expected"])
    if pipe:                       # compare the keys that mean the same thing in the old and the new output
        ok = checked = 0
        fails = []
        for c in data:
            exp = {k: v for k, v in c["expected"].items() if k in ("intent", "max_price", "location", "health_context", "must_be_unknown")}
            if not exp:
                continue
            o = pipe.process(c["text"], Session(), "has_results")
            food = o["request_class"] == "FOOD_REQUEST"
            view = {"intent": (o["intent"] or ["GENERAL_FOOD"]) if food else ["UNKNOWN"], "max_price": o["constraints"]["max_price"], "location": o["constraints"]["location"],
                    "health_context": o["constraints"]["health_context"], "response_type": "UNKNOWN" if not food else "X"}
            f = check_case({"expected": exp}, view)
            checked += 1
            ok += not f
            if f:
                fails.append({"id": c["id"], "text": c["text"], "fails": f})
        res["system"], res["system_checked"], res["system_failures"] = ok, checked, fails
    return res


# ----------------------------------------------------------------------------------------------- report
def md_cases(table: dict[str, dict[str, dict]]) -> list[str]:
    cfgs = list(next(iter(table.values())).keys())
    lines = ["| category | " + " | ".join(cfgs) + " |", "|---|" + "---|" * len(cfgs)]
    tot = {c: [0, 0] for c in cfgs}
    for cat in CS.CATEGORIES:
        if cat not in table or not table[cat][cfgs[0]]["total"]:
            continue
        cells = []
        for c in cfgs:
            r = table[cat][c]
            cells.append(f"{r['passed']}/{r['total']} ({pct(r['passed'] / r['total'])})")
            tot[c][0] += r["passed"]
            tot[c][1] += r["total"]
        lines.append(f"| {CS.CATEGORIES[cat]} | " + " | ".join(cells) + " |")
    lines.append("| **Overall** | " + " | ".join(f"**{tot[c][0]}/{tot[c][1]} ({pct(tot[c][0] / tot[c][1])})**" for c in cfgs) + " |")
    return lines


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--no-model", action="store_true")
    ap.add_argument("--quiet", action="store_true")
    args = ap.parse_args()
    t0 = time.time()
    singles, convs = read(PROC / "single.jsonl"), read(PROC / "conversations.jsonl")
    base = Cached(KeywordBaseline())
    phobert = None if args.no_model else load_model()
    configs = {"A baseline": (base, Pipeline(base, use_rules=False)), "B baseline+rules": (base, Pipeline(base, use_rules=True))}
    if phobert:
        configs["C PhoBERT only"] = (phobert, Pipeline(phobert, use_rules=False))
        configs["D PhoBERT+rules (system)"] = (phobert, Pipeline(phobert, use_rules=True))
    result = {"date": time.strftime("%Y-%m-%d %H:%M"), "model_loaded": bool(phobert), "configs": list(configs)}

    result["model_performance"] = {"A baseline": model_performance(base, singles)}
    if phobert:
        result["model_performance"]["C PhoBERT only"] = model_performance(phobert, singles)
    system_cfgs = [k for k in configs if k != "A baseline" and k != "C PhoBERT only"]
    result["system_singles"] = {k: system_singles(configs[k][1], singles) for k in system_cfgs}
    result["system_conversations"] = {k: conversations(configs[k][1], convs) for k in system_cfgs}
    result["cases"] = {k: run_cases(configs[k][1]) for k in configs}
    result["regression"] = {"A baseline": regression(base, None)}
    if phobert:
        result["regression"]["C PhoBERT only"] = regression(phobert, None)
        result["regression"]["D PhoBERT+rules (system)"] = regression(phobert, configs["D PhoBERT+rules (system)"][1])
    result["seconds"] = round(time.time() - t0, 1)

    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "lab-eval-latest.json").write_text(json.dumps(result, ensure_ascii=False, indent=1, default=list), encoding="utf8")
    (OUT / "lab-eval-latest.md").write_text(render(result), encoding="utf8")
    if not args.quiet:
        print(render(result, short=True))
    return 0


def render(r: dict, short: bool = False) -> str:
    md = ["# Lab evaluation (generated by evaluation/run_eval.py - do not edit)", "",
          f"Run: {r['date']} ({r['seconds']} s). PhoBERT v0.1 loaded: **{r['model_loaded']}**. Blind set: not read. Nothing trained.", "",
          "A model can classify correctly and the system can still fail (state, constraint, policy, catalog). The two blocks below are therefore never merged.", ""]
    md += ["## 1. MODEL performance (understander alone, no rules / context / policy)", "",
           "Single messages of the v0.2 **test** split that the v0.1 model did not train on (v0.1 train rows excluded).", ""]
    for k, m in r["model_performance"].items():
        i, c = m["intent"], m["constraints"]
        md += [f"### {k}", "",
               f"- rows {m['rows']} ({m['food_rows']} food). scope accuracy (food vs not-food): **{pct(m['scope_accuracy'])}**",
               f"- reject (OOS + INVALID) precision **{pct(m['reject']['precision'])}**, recall **{pct(m['reject']['recall'])}**, F1 {pct(m['reject']['f1'])}",
               f"- INVALID_FOOD rows accepted as food (leaks): **{m['invalid_leaks']} / {m['invalid_rows']}**",
               f"- intent on food rows ({m['intent_rows']}): exact-match **{pct(i['exact_match'])}**, micro-F1 **{pct(i['micro']['f1'])}**, macro-F1 **{pct(i['macro']['f1'])}**",
               f"- max_price exact {pct(c['max_price_exact'])} (hits on stated prices: {c['max_price_hit']}/{c['max_price_stated']}); location exact {pct(c['location_exact'])} (hits: {c['location_hit']}/{c['location_stated']})",
               "- micro-F1: " + ", ".join(f"{f} {pct(c[f]['f1'])}" for f in ("meal_type", "dietary_preferences", "avoid", "health_context")), ""]
        if not short:
            md += ["| intent | P | R | F1 | support |", "|---|---|---|---|---|"]
            md += [f"| {l} | {pct(v['precision'])} | {pct(v['recall'])} | {pct(v['f1'])} | {v['support']} |" for l, v in i["per_label"].items() if v["support"] or v["fp"]]
            md += [""]
    md += ["## 2. SYSTEM performance (rules + model + context manager + policy; mock catalog)", ""]
    for k, m in r["system_singles"].items():
        pc = m["per_class"]
        md += [f"### {k} - single messages ({m['rows']} test rows)", "",
               f"- request class accuracy (3-way) **{pct(m['class_accuracy'])}**; response-type accuracy **{pct(m['response_accuracy'])}**",
               "- per class P/R: " + ", ".join(f"{c} {pct(v['precision'])}/{pct(v['recall'])} (n={v['support']})" for c, v in pc.items()),
               f"- hard negatives: out-of-scope side {m['hard_negative']['oos_ok']}/{m['hard_negative']['oos_total']}, matching food side {m['hard_negative']['food_ok']}/{m['hard_negative']['food_total']}",
               f"- adversarial rows of the dataset kept out of scope: {m['adversarial_dataset']['ok']}/{m['adversarial_dataset']['total']}", ""]
    for k, sp in r["system_conversations"].items():
        md += [f"### {k} - conversations", "", "| split | convs | turns | class acc | response acc | state acc (free run) | state acc (teacher-forced) | convs fully correct |", "|---|---|---|---|---|---|---|---|"]
        for s, m in sp.items():
            md.append(f"| {s} | {m['conversations']} | {m['turns']} | {pct(m['class_accuracy'])} | {pct(m['response_accuracy'])} | {pct(m['state_accuracy']) if m['state_accuracy'] is not None else 'n/a (policy-only)'} | {pct(m['state_accuracy_forced']) if m['state_accuracy_forced'] is not None else 'n/a'} | {pct(m['conversations_fully_correct'])} |")
        md += ["", "*free run* = the pipeline carries its own state, so one early mistake spoils every later turn; *teacher-forced* = each turn starts from the gold previous state, which isolates the context manager from earlier errors.", ""]
    md += ["## 3. Predefined test cases (evaluation/test-cases), pass = every listed expectation holds on every turn", ""]
    md += md_cases({cat: {k: r["cases"][k][cat] for k in r["cases"]} for cat in next(iter(r["cases"].values()))})
    md += ["", "## 4. Regression (tests/test_cases.json, 55 hand-written v0.1 cases; no longer blind)", ""]
    for k, m in r["regression"].items():
        line = f"- {k}: "
        if "model_only" in m:
            line += f"model output {m['model_only']}/{m['model_only_checked']} on the keys comparable to v0.1"
        if "system" in m:
            line += f"; through the pipeline {m['system']}/{m['system_checked']} (intent / price / location / health / must_be_unknown only)"
        md.append(line)
    md += ["", "Compare: the v0.1 report states 43/55 with every key checked (`reports/evaluation.md`).", ""]
    if not short:
        md += ["## 5. Failures (system D or B)", ""]
        best = [k for k in r["cases"] if k.startswith("D")] or [k for k in r["cases"] if k.startswith("B")]
        k = best[0]
        for cat, v in r["cases"][k].items():
            bad = [x for x in v["results"] if not x["passed"]]
            if not bad:
                continue
            md += [f"### {CS.CATEGORIES[cat]} ({len(bad)} failed)", ""]
            for x in bad:
                for t in x["turns"]:
                    if t["failures"]:
                        md.append(f"- `{x['id']}` {t['text']!r}: " + "; ".join(t["failures"]))
            md.append("")
        for s in ("validation", "test"):
            fl = r["system_conversations"].get(k, {}).get(s, {}).get("failures", [])
            md += [f"### Conversation state failures, {s} split ({len(fl)} turns)", ""]
            md += [f"- {f['conv']}#{f['turn']} {f['text']!r}: want ops {f['want']} got {f['got_ops']} ({f['got_op']})" for f in fl[:40]]
            md.append("")
    return "\n".join(md) + "\n"


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
