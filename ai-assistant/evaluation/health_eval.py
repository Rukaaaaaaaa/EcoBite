"""Evaluation of the health-context policy on dataset/processed/health (singles + conversations).

    python evaluation/health_eval.py              # keyword baseline + rules (works without torch); with --model also PhoBERT v0.1 + rules
    python evaluation/health_eval.py --splits validation test

What is measured (the policy, not the neural model - nothing is trained):
  singles        relation (NONE / WARNING / AVOID / CONFLICT / UNCLEAR) accuracy + confusion + per-relation P/R, health-group P/R, hard-avoid recall (a missed allergy is
                 the worst error), conflict P/R, WARNING-sentence flag accuracy, false-warning rate on rows that must stay NONE, hard negatives kept out of the health policy
  conversations  per-turn relation / warning / response-type accuracy, safety state (health + avoid + diet) accuracy, conversations fully correct;
                 free run (own state) and teacher-forced (each turn starts from the gold previous state)
The harness reads dataset/processed/health only. It never reads tests/blind. Rules were tuned on train / validation; test is reported once.
"""

import argparse
import json
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "training"):
    sys.path.insert(0, str(p))

from baseline import KeywordBaseline  # noqa: E402
from common import health as H  # noqa: E402
from common.dialogue_state import canonical, new_state  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402
from response_policy import PolicyState  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "health"
OUT = ROOT / "reports" / "evaluation"


def read(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def prf(tp, fp, fn):
    p = tp / (tp + fp) if tp + fp else 0.0
    r = tp / (tp + fn) if tp + fn else 0.0
    return p, r, (2 * p * r / (p + r) if p + r else 0.0)


def pct(x):
    return "n/a" if x is None else f"{100 * x:.1f}%"


def singles(pipe: Pipeline, rows: list[dict]) -> dict:
    food = [r for r in rows if r["request_class"] == "FOOD_REQUEST"]
    oos = [r for r in rows if r["request_class"] != "FOOD_REQUEST"]
    cm, fails = Counter(), []
    grp = Counter()
    avoid_miss = avoid_exact = conflict_tp = conflict_fp = conflict_fn = warn_ok = false_warn = none_rows = scope_food_ok = 0
    outs = {}
    for r in food:
        o = pipe.process(r["text"], Session(), "has_results")
        outs[r["id"]] = o
        h = o["health"] or {"relation": "NONE", "mentioned": [], "avoid": [], "warning": False}
        rel = h["relation"] if o["request_class"] == "FOOD_REQUEST" else "NOT_FOOD"
        cm[(r["rel"], rel)] += 1
        gold_g, got_g = set(r["health_groups"]), set(h["mentioned"])
        grp["tp"] += len(gold_g & got_g)
        grp["fp"] += len(got_g - gold_g)
        grp["fn"] += len(gold_g - got_g)
        gold_a, got_a = set(r["avoid_effective"]), set(h["avoid"])
        avoid_exact += gold_a == got_a
        avoid_miss += bool(gold_a - got_a)
        conflict_tp += r["rel"] == "CONFLICT" and rel == "CONFLICT"
        conflict_fp += r["rel"] != "CONFLICT" and rel == "CONFLICT"
        conflict_fn += r["rel"] == "CONFLICT" and rel != "CONFLICT"
        warn_ok += bool(h["warning"]) == bool(r["expect_warning"])
        if r["rel"] == "NONE":
            none_rows += 1
            false_warn += bool(h["warning"]) or rel in ("WARNING", "AVOID", "CONFLICT")
        scope_food_ok += o["request_class"] == "FOOD_REQUEST"
        if rel != r["rel"]:
            fails.append({"id": r["id"], "text": r["text"], "gold": r["rel"], "got": rel, "groups_gold": sorted(gold_g), "groups_got": sorted(got_g), "avoid_gold": sorted(gold_a), "avoid_got": sorted(got_a),
                          "class": o["request_class"], "split": r["split"]})
    rels = H.RELATIONS
    per = {}
    for rel in rels:
        tp = cm[(rel, rel)]
        fp = sum(v for (g, p), v in cm.items() if p == rel and g != rel)
        fn = sum(v for (g, p), v in cm.items() if g == rel and p != rel)
        pr, rc, f1 = prf(tp, fp, fn)
        per[rel] = {"precision": pr, "recall": rc, "f1": f1, "support": tp + fn}
    gp, gr, gf = prf(grp["tp"], grp["fp"], grp["fn"])
    hn_ok = hn_total = 0
    hn_fail = []
    for r in oos:
        o = pipe.process(r["text"], Session(), "has_results")
        hn_total += 1
        want = r["expected_response_type"]
        ok = o["request_class"] != "FOOD_REQUEST" and (o["response_type"] == want or (want == "OUT_OF_SCOPE" and o["response_type"] in ("GREETING", "THANKS")))
        hn_ok += ok
        if not ok:
            hn_fail.append({"id": r["id"], "text": r["text"], "want": want, "got": o["response_type"], "class": o["request_class"], "split": r["split"]})
    fn_ = len(food)
    return {
        "food_rows": fn_, "oos_rows": len(oos), "relation_accuracy": sum(cm[(r, r)] for r in rels) / fn_ if fn_ else None, "per_relation": per,
        "confusion": {f"{g}->{p}": v for (g, p), v in sorted(cm.items())}, "group_micro": {"precision": gp, "recall": gr, "f1": gf},
        "avoid_set_exact": avoid_exact / fn_ if fn_ else None, "avoid_rows_with_a_missed_constraint": avoid_miss,
        "conflict": dict(zip(("precision", "recall", "f1"), prf(conflict_tp, conflict_fp, conflict_fn))), "warning_flag_accuracy": warn_ok / fn_ if fn_ else None,
        "none_rows": none_rows, "false_warning_or_filter_on_none_rows": false_warn, "kept_as_food_request": scope_food_ok, "oos_hard_negatives": {"total": hn_total, "kept_out": hn_ok},
        "failures": fails, "hard_negative_failures": hn_fail,
    }


def conversations(pipe: Pipeline, convs: list[dict]) -> dict:
    turns = rel_ok = warn_ok = resp_ok = safe_ok = f_rel = f_warn = f_safe = 0
    conv_ok = 0
    fails = []
    for c in convs:
        s = Session()
        gold_state, gold_tr, gold_want, gold_shown = new_state(), [], [], False
        all_ok = True
        for t in c["turns"]:
            turns += 1
            if t["request_class"] != "FOOD_REQUEST":
                o = pipe.process(t["text"], s, "has_results")
                ok = o["request_class"] != "FOOD_REQUEST" and o["response_type"] == t["expected_response_type"] or (o["response_type"] in ("GREETING", "THANKS") and t["expected_response_type"] in ("GREETING", "THANKS"))
                rel_ok += ok
                warn_ok += not o.get("warning_text")
                resp_ok += ok
                safe_ok += o["state"]["health"] == gold_state["health"] and o["state"]["avoid"] == gold_state["avoid"]
                f_rel += ok
                f_warn += 1
                f_safe += 1
                all_ok = all_ok and ok
                continue
            o = pipe.process(t["text"], s, "has_results")
            h = o["health"] or {"relation": "NONE", "warning": False}
            r_ok = h["relation"] == t["expected_relation"]
            w_ok = bool(h["warning"]) == bool(t["expect_warning"])
            p_ok = o["response_type"] == t["expected_response_type"] or (t["operation"] == "REFERENCE" and o["response_type"] in ("FOOD_MATCH", "CLARIFICATION"))
            st = t["state_after"]
            sf_ok = all(sorted(o["state"][k]) == sorted(st[k]) for k in ("health", "avoid", "diet"))
            rel_ok += r_ok
            warn_ok += w_ok
            resp_ok += p_ok
            safe_ok += sf_ok
            all_ok = all_ok and r_ok and w_ok and sf_ok
            if not (r_ok and sf_ok):
                fails.append({"conv": c["id"], "turn": t["turn"], "text": t["text"], "rel_gold": t["expected_relation"], "rel_got": h["relation"], "state_gold": {k: st[k] for k in ("health", "avoid", "diet")},
                              "state_got": {k: o["state"][k] for k in ("health", "avoid", "diet")}, "split": c["split"]})
            # teacher forcing: start this turn from the gold previous state, so one early miss does not spoil the rest
            f = Session(state=json.loads(json.dumps(gold_state)), policy=PolicyState(0), results_shown=gold_shown, traits=list(gold_tr), wanted=list(gold_want), turn=t["turn"] - 1)
            fo = pipe.process(t["text"], f, "has_results")
            fh = fo["health"] or {"relation": "NONE", "warning": False}
            f_rel += fh["relation"] == t["expected_relation"]
            f_warn += bool(fh["warning"]) == bool(t["expect_warning"])
            f_safe += all(sorted(fo["state"][k]) == sorted(st[k]) for k in ("health", "avoid", "diet"))
        # advance the gold carriers after every turn (also for out-of-scope turns, which change nothing)
            gold_state, gold_tr, gold_want = t["state_after"] and json.loads(json.dumps(t["state_after"])), t["traits"], t["wanted"]
            gold_shown = t["expected_response_type"] == "FOOD_MATCH" or (gold_shown and t["operation"] not in ("RESET",))
        conv_ok += all_ok
    n = len(convs)
    return {"conversations": n, "turns": turns, "relation_accuracy": rel_ok / turns if turns else None, "warning_accuracy": warn_ok / turns if turns else None,
            "response_type_accuracy": resp_ok / turns if turns else None, "safety_state_accuracy": safe_ok / turns if turns else None, "conversations_fully_correct": conv_ok / n if n else None,
            "teacher_forced": {"relation_accuracy": f_rel / turns if turns else None, "warning_accuracy": f_warn / turns if turns else None, "safety_state_accuracy": f_safe / turns if turns else None},
            "failures": fails}


def evaluate(pipe: Pipeline, splits: tuple[str, ...]) -> dict:
    s_rows = [r for r in read(PROC / "single.jsonl") if r["split"] in splits]
    c_rows = [c for c in read(PROC / "conversations.jsonl") if c["split"] in splits]
    return {"splits": list(splits), "singles": singles(pipe, s_rows), "conversations": conversations(pipe, c_rows)}


def render(results: dict, with_failures: bool = True) -> str:
    md = ["# Health-context policy evaluation (generated by evaluation/health_eval.py - do not edit)", "",
          "The policy is rule-based (lexicon + common/health.py tables); the neural model only decides food vs not-food. Nothing is trained. `tests/blind` is not read.", ""]
    for name, r in results.items():
        s, c = r["singles"], r["conversations"]
        md += [f"## {name} - splits {', '.join(r['splits'])}", "",
               f"**Singles** ({s['food_rows']} food rows, {s['oos_rows']} out-of-scope hard negatives)", "",
               f"- relation accuracy **{pct(s['relation_accuracy'])}**; WARNING-sentence flag accuracy {pct(s['warning_flag_accuracy'])}",
               "- per relation (P / R / n): " + ", ".join(f"{k} {pct(v['precision'])}/{pct(v['recall'])}/{v['support']}" for k, v in s["per_relation"].items()),
               f"- health groups micro P/R/F1 {pct(s['group_micro']['precision'])} / {pct(s['group_micro']['recall'])} / {pct(s['group_micro']['f1'])}",
               f"- effective avoid set exactly right {pct(s['avoid_set_exact'])}; rows with a **missed** hard constraint: **{s['avoid_rows_with_a_missed_constraint']}**",
               f"- conflict P/R {pct(s['conflict']['precision'])} / {pct(s['conflict']['recall'])}",
               f"- NONE rows that got a warning, a filter or a conflict (false health reasoning): **{s['false_warning_or_filter_on_none_rows']} / {s['none_rows']}**",
               f"- out-of-scope hard negatives kept out of the food path: {s['oos_hard_negatives']['kept_out']} / {s['oos_hard_negatives']['total']}", "",
               "| gold \\ got | " + " | ".join(H.RELATIONS + ["NOT_FOOD"]) + " |", "|---|" + "---|" * (len(H.RELATIONS) + 1)]
        for g in H.RELATIONS:
            md.append(f"| {g} | " + " | ".join(str(s["confusion"].get(f"{g}->{p}", 0)) for p in H.RELATIONS + ["NOT_FOOD"]) + " |")
        md += ["", f"**Conversations** ({c['conversations']} conversations, {c['turns']} turns)", "",
               f"- per-turn relation accuracy {pct(c['relation_accuracy'])}, warning flag {pct(c['warning_accuracy'])}, response type {pct(c['response_type_accuracy'])}, safety state (health + avoid + diet) {pct(c['safety_state_accuracy'])}",
               f"- teacher-forced: relation {pct(c['teacher_forced']['relation_accuracy'])}, warning {pct(c['teacher_forced']['warning_accuracy'])}, safety state {pct(c['teacher_forced']['safety_state_accuracy'])}",
               f"- conversations fully correct: {pct(c['conversations_fully_correct'])}", ""]
        if with_failures:
            md += [f"### Relation errors on singles ({len(s['failures'])})", ""] + [f"- [{f['split']}] {f['text']!r}: gold {f['gold']} got {f['got']} (groups {f['groups_gold']} vs {f['groups_got']}; avoid {f['avoid_gold']} vs {f['avoid_got']})" for f in s["failures"][:60]]
            md += ["", f"### Hard negatives not kept out ({len(s['hard_negative_failures'])})", ""] + [f"- [{f['split']}] {f['text']!r}: want {f['want']} got {f['got']} ({f['class']})" for f in s["hard_negative_failures"][:40]]
            md += ["", f"### Conversation turn errors ({len(c['failures'])})", ""] + [f"- [{f['split']}] {f['conv']}#{f['turn']} {f['text']!r}: gold {f['rel_gold']} got {f['rel_got']}; state gold {f['state_gold']} got {f['state_got']}" for f in c["failures"][:40]]
            md.append("")
    return "\n".join(md) + "\n"


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--splits", nargs="+", default=["test"])
    ap.add_argument("--model", action="store_true", help="also run PhoBERT v0.1 + rules (needs torch and models/ecobite-intent-v0)")
    ap.add_argument("--no-write", action="store_true")
    a = ap.parse_args()
    results = {"keyword baseline + health policy": evaluate(Pipeline(KeywordBaseline(), use_rules=True), tuple(a.splits))}
    if a.model:
        from predict import EcoBiteAssistant
        bot = EcoBiteAssistant.load()
        results["PhoBERT v0.1 + health policy"] = evaluate(Pipeline(bot, use_rules=True), tuple(a.splits))
    if not a.no_write:
        OUT.mkdir(parents=True, exist_ok=True)
        (OUT / "health-eval-latest.json").write_text(json.dumps(results, ensure_ascii=False, indent=1), encoding="utf8")
        (OUT / "health-eval-latest.md").write_text(render(results), encoding="utf8")
    print(render(results, with_failures=True))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
