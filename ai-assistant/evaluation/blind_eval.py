"""Blind evaluation of the FROZEN system on dataset/blind/v1.  Run it ONCE, after the model is frozen and the normal test result is recorded.

    python evaluation/blind_eval.py --freeze reports/model-v0.4-freeze.json            # the first blind evaluation
    python evaluation/blind_eval.py --selftest                                          # judge logic on a tiny synthetic fixture (never touches the blind set)

Guards (so the first result cannot be quietly redone or tuned toward)
  * refuses to run if the freeze manifest does not match the files on disk (rules, model, training data, blind set);
  * refuses to run if dataset/blind/v1/CHECKSUMS.json does not match;
  * refuses to overwrite reports/blind-v1-results.md (the first blind result is permanent); a later run needs --out under a different name;
  * the headline system is the frozen v0.4 model + the rule pipeline; the keyword baseline and the previous model are run as REFERENCE ONLY, in the same invocation,
    to tell a model problem from a rule problem during error analysis. They never feed back into anything.

What is scored (per single case / per conversation turn)
  intent     FOOD_REQUEST | OUT_OF_SCOPE | INVALID_FOOD | PRODUCT_INFO | GREETING | THANKS  (class + response type)
  scope      IN_SCOPE | OUT_OF_SCOPE | INVALID
  action     response_action; ambiguous cases accept their `acceptable_actions` and are reported apart, never in the headline
  state      only the keys the case lists: price, minprice, loc, meal, avoid, diet, health, intent (subset), food, pprice, focus
  health     relation NONE / WARNING / AVOID / CONFLICT / UNCLEAR when listed
  context    the conversation turn's context operation (several accepted separated by |)
  key        response_key when listed (FOOD_NAME_CONFIRM, DANGLING ...)
A case passes only if every listed dimension is right.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import subprocess
import sys
import time
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "training"):
    sys.path.insert(0, str(p))

BLIND = ROOT / "dataset" / "blind" / "v1"
REPORTS = ROOT / "reports"
DEFAULT_OUT = "blind-v1-results"


# ------------------------------------------------------------------------------------------------------------------------ judging (pure)
def intent_of(out: dict) -> str:
    rt, cls = out["response_type"], out["request_class"]
    if rt in ("PRODUCT_INFO", "GREETING", "THANKS"):
        return rt
    return cls


def scope_of(intent: str) -> str:
    return {"FOOD_REQUEST": "IN_SCOPE", "PRODUCT_INFO": "IN_SCOPE", "GREETING": "IN_SCOPE", "THANKS": "IN_SCOPE", "OUT_OF_SCOPE": "OUT_OF_SCOPE", "INVALID_FOOD": "INVALID_FOOD"}.get(intent, "OUT_OF_SCOPE")


def state_fail(expected: dict, out: dict) -> list[str]:
    st, bad = out["state"], []
    for k, want in expected.items():
        if k == "intent":
            have = set(st.get("intent", [])) | set(out.get("intent", []))
            if not set(want) <= have:
                bad.append(f"intent {sorted(have)} lacks {sorted(set(want) - have)}")
        elif k in ("avoid", "diet", "health", "meal", "food"):
            have = sorted(x.lower() if k == "food" else x for x in st.get(k, []))
            exp = sorted(x.lower() if k == "food" else x for x in want)
            if have != exp:
                bad.append(f"{k} {have} != {exp}")
        elif k == "price":
            if st.get("price") != want:
                bad.append(f"price {st.get('price')} != {want}")
        elif k == "loc":
            if st.get("loc") != want:
                bad.append(f"loc {st.get('loc')} != {want}")
        else:
            if st.get(k) != want:
                bad.append(f"{k} {st.get(k)} != {want}")
    return bad


def judge(case: dict, out: dict) -> dict:
    """-> {dims: {dimension: bool}, pass, action_ok_strict, action_ok_acceptable, failures[]}"""
    intent = intent_of(out)
    dims, why = {}, []
    dims["intent"] = intent == case["expected_intent"]
    dims["scope"] = scope_of(intent) == case["expected_scope"]
    acceptable = case.get("acceptable_actions") or [case["expected_response_action"]]
    strict = out["response_action"] == case["expected_response_action"]
    dims["action"] = out["response_action"] in acceptable
    constraints = case.get("expected_constraints") if "expected_constraints" in case else case.get("expected_state")
    if constraints:
        bad = state_fail(constraints, out)
        dims["state"] = not bad
        why += bad
    rel = case.get("expected_health_relation")
    if rel:
        have = (out.get("health") or {}).get("relation", "NONE")
        dims["health"] = have == rel
        if have != rel:
            why.append(f"relation {have} != {rel}")
    op = case.get("expected_context_action")
    if op:
        dims["context"] = out["context_operation"] in op.split("|")
        if not dims["context"]:
            why.append(f"op {out['context_operation']} not in {op}")
    key = case.get("expected_response_key")
    if key:
        dims["key"] = out.get("response_key") == key
        if not dims["key"]:
            why.append(f"key {out.get('response_key')} != {key}")
    if not dims["intent"]:
        why.append(f"intent {intent} != {case['expected_intent']}")
    if not dims["action"]:
        why.append(f"action {out['response_action']} not in {acceptable}")
    return {"dims": dims, "pass": all(dims.values()), "action_strict": strict, "failures": why, "got": {"intent": intent, "action": out["response_action"], "type": out["response_type"],
            "key": out.get("response_key"), "op": out["context_operation"], "relation": (out.get("health") or {}).get("relation"), "state": {k: v for k, v in out["state"].items() if v not in (None, [], False)}}}


def run_system(pipeline_factory, singles: list[dict], convs: list[dict]):
    from pipeline import Session
    rs = []
    for c in singles:
        out = pipeline_factory().process(c["input"], Session(), c["catalog"])
        rs.append({**judge(c, out), "id": c["id"], "category": c["category"], "ambiguous": c["ambiguous"], "input": c["input"]})
    cv = []
    for conv in convs:
        s, turns = Session(), []
        pipe = pipeline_factory()
        for t in conv["turns"]:
            out = pipe.process(t["user_input"], s, t["catalog"])
            turns.append({**judge(t, out), "id": t["turn_id"], "input": t["user_input"]})
        final = conv.get("expected_final_state")
        final_bad = state_fail(final, out) if final else []
        cv.append({"id": conv["conversation_id"], "title": conv["title"], "turns": turns, "final_ok": not final_bad, "final_failures": final_bad,
                   "pass": all(t["pass"] for t in turns) and not final_bad})
    return rs, cv


def rate(xs) -> float:
    xs = list(xs)
    return sum(xs) / len(xs) if xs else float("nan")


def summarize(rs: list[dict], cv: list[dict]) -> dict:
    head = [r for r in rs if not r["ambiguous"]]
    amb = [r for r in rs if r["ambiguous"]]
    turns = [t for c in cv for t in c["turns"]]
    dims = defaultdict(list)
    for r in head + turns:
        for k, v in r["dims"].items():
            dims[k].append(v)
    bycat = defaultdict(list)
    for r in head:
        bycat[r["category"]].append(r["pass"])
    return {"single_cases": len(rs), "single_headline": len(head), "single_ambiguous": len(amb), "single_pass": rate(r["pass"] for r in head), "single_pass_n": sum(r["pass"] for r in head),
            "strict_action": rate(r["action_strict"] for r in head), "ambiguous_acceptable": rate(r["dims"]["action"] for r in amb),
            "conversations": len(cv), "conversation_pass": rate(c["pass"] for c in cv), "conversation_pass_n": sum(c["pass"] for c in cv), "turns": len(turns),
            "turn_pass": rate(t["pass"] for t in turns), "turn_pass_n": sum(t["pass"] for t in turns),
            "overall": rate([r["pass"] for r in head] + [t["pass"] for t in turns]), "overall_n": f"{sum(r['pass'] for r in head) + sum(t['pass'] for t in turns)}/{len(head) + len(turns)}",
            "dimension": {k: {"rate": rate(v), "n": len(v)} for k, v in sorted(dims.items())},
            "category": {k: {"rate": rate(v), "pass": sum(v), "n": len(v)} for k, v in sorted(bycat.items())}}


# ------------------------------------------------------------------------------------------------------------------------ self test (synthetic)
def selftest() -> int:
    case = {"expected_intent": "FOOD_REQUEST", "expected_scope": "IN_SCOPE", "expected_response_action": "RECOMMEND", "acceptable_actions": ["RECOMMEND"], "expected_constraints": {"price": 50000, "intent": ["SPICY"]},
            "expected_health_relation": None, "expected_response_key": None}
    out = {"request_class": "FOOD_REQUEST", "response_type": "FOOD_MATCH", "response_action": "RECOMMEND", "intent": ["SPICY"], "response_key": "FOOD_MATCH", "context_operation": "ADD",
           "state": {"price": 50000, "intent": ["SPICY"], "food": [], "avoid": [], "diet": [], "health": [], "meal": []}, "health": None}
    assert judge(case, out)["pass"]
    bad = {**out, "state": {**out["state"], "price": 40000}}
    assert not judge(case, bad)["pass"] and "price" in judge(case, bad)["failures"][0]
    oos = {**out, "request_class": "OUT_OF_SCOPE", "response_type": "OUT_OF_SCOPE", "response_action": "OUT_OF_SCOPE"}
    assert not judge(case, oos)["pass"]
    amb = {**case, "expected_response_action": "OUT_OF_SCOPE", "expected_intent": "OUT_OF_SCOPE", "expected_scope": "OUT_OF_SCOPE", "acceptable_actions": ["OUT_OF_SCOPE", "RECOMMEND"], "expected_constraints": {}}
    j = judge(amb, {**out, "request_class": "FOOD_REQUEST"})
    assert j["dims"]["action"] and not j["action_strict"] and not j["pass"]          # acceptable action, but the class is still wrong
    turn = {"expected_intent": "THANKS", "expected_scope": "IN_SCOPE", "expected_response_action": "THANKS", "expected_state": {"price": 50000}, "expected_context_action": "KEEP|NONE"}
    thanks = {**out, "response_type": "THANKS", "request_class": "OUT_OF_SCOPE", "response_action": "THANKS", "context_operation": "KEEP"}
    assert judge(turn, thanks)["pass"]
    inv = {"expected_intent": "INVALID_FOOD", "expected_scope": "INVALID_FOOD", "expected_response_action": "REFUSE", "acceptable_actions": ["REFUSE"], "expected_constraints": {}}
    assert judge(inv, {**out, "request_class": "INVALID_FOOD", "response_type": "INVALID_FOOD", "response_action": "REFUSE"})["pass"]      # found by the first blind run: the scope vocabulary must match the blind file
    assert summarize([{**judge(case, out), "id": "x", "category": "A", "ambiguous": False, "input": ""}], [])["single_pass"] == 1.0
    print("selftest ok")
    return 0


# ------------------------------------------------------------------------------------------------------------------------ main
def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--freeze", type=Path)
    ap.add_argument("--model-dir", type=Path, default=ROOT / "models" / "ecobite-intent-v0.4")
    ap.add_argument("--reference-model-dir", type=Path, default=ROOT / "models" / "ecobite-intent-v0")
    ap.add_argument("--out", default=DEFAULT_OUT)
    ap.add_argument("--selftest", action="store_true")
    a = ap.parse_args()
    if a.selftest:
        return selftest()
    if not a.freeze:
        print("Refusing to run without --freeze (the first blind evaluation needs a frozen system).")
        return 2
    if subprocess.call([sys.executable, str(ROOT / "evaluation" / "freeze_manifest.py"), "check", str(a.freeze)]):
        print("The system changed after the freeze. No blind evaluation.")
        return 2
    sums = json.loads((BLIND / "CHECKSUMS.json").read_text(encoding="utf8"))["sources"]
    if any(hashlib.sha256((BLIND / n).read_bytes()).hexdigest() != h for n, h in sums.items()):
        print("The blind set was edited after it was written. No blind evaluation.")
        return 2
    md_path = REPORTS / f"{a.out}.md"
    if md_path.exists():
        print(f"{md_path.name} exists: the first blind result is permanent. Use --out <other name> for a later run.")
        return 2

    from baseline import KeywordBaseline
    from pipeline import Pipeline
    from predict import EcoBiteAssistant
    singles = [json.loads(l) for l in (BLIND / "single.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    convs = [json.loads(l) for l in (BLIND / "conversations.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    t0 = time.time()
    systems = {}
    model = EcoBiteAssistant.load(a.model_dir)
    systems[f"{a.model_dir.name} + rules (HEADLINE)"] = lambda m=model: Pipeline(m)
    ref = {}
    if (a.reference_model_dir / "heads.pt").exists():
        ref[f"{a.reference_model_dir.name} + rules (reference)"] = lambda m=EcoBiteAssistant.load(a.reference_model_dir): Pipeline(m)
    ref["keyword baseline + rules (reference)"] = lambda: Pipeline(KeywordBaseline())
    results = {}
    for name, fac in {**systems, **ref}.items():
        # one Pipeline object per conversation is enough (the Session holds the state); build once per system
        pipe = fac()
        rs, cv = run_system(lambda p=pipe: p, singles, convs)
        results[name] = {"singles": rs, "conversations": cv, "summary": summarize(rs, cv)}
    seconds = round(time.time() - t0)
    (REPORTS / f"{a.out}.json").write_text(json.dumps({"model": str(a.model_dir.name), "freeze": a.freeze.name, "seconds": seconds, "results": results}, ensure_ascii=False, indent=1), encoding="utf8")
    write_report(md_path, results, a, seconds, singles)
    head = next(iter(results.values()))["summary"]
    print(f"FIRST BLIND EVALUATION - overall {head['overall_n']} = {100 * head['overall']:.1f}%  singles {100 * head['single_pass']:.1f}%  conversations {head['conversation_pass_n']}/{head['conversations']}")
    return 0


def pct(x: float) -> str:
    return "n/a" if x != x else f"{100 * x:.1f}%"


def write_report(path: Path, results: dict, a, seconds: int, singles: list[dict]) -> None:
    names = list(results)
    head = results[names[0]]
    sm = head["summary"]
    L = ["# Blind set v1 - FIRST BLIND EVALUATION - MODEL FROZEN", "",
         f"System: **{names[0]}**. Freeze manifest `{a.freeze.name}` was verified before this run; the blind checksums were verified. Catalog: the Lab mock (`has_results` unless the case says `empty` / `auto`). Duration {seconds}s.",
         "No rule, label, data or model was changed between the normal test evaluation and this run. This file is the permanent first result; it must not be regenerated.", "",
         "Limitation, stated once: the blind set was written by the same assistant that wrote the rules and the training data (procedural independence only, `reports/blind-set-validation.md`).", "",
         "## Headline", "",
         "| measure | result |", "|---|---|",
         f"| overall (headline singles + all conversation turns) | **{sm['overall_n']} = {pct(sm['overall'])}** |",
         f"| single-turn, strict, non-ambiguous | {sm['single_pass_n']}/{sm['single_headline']} = {pct(sm['single_pass'])} |",
         f"| conversation turns | {sm['turn_pass_n']}/{sm['turns']} = {pct(sm['turn_pass'])} |",
         f"| conversations fully correct (every turn + final state) | {sm['conversation_pass_n']}/{sm['conversations']} = {pct(sm['conversation_pass'])} |",
         f"| exact expected action on singles | {pct(sm['strict_action'])} |",
         f"| ambiguous singles ({sm['single_ambiguous']}) - action within the accepted set | {pct(sm['ambiguous_acceptable'])} |", "",
         "## By dimension (headline singles + conversation turns)", "", "| dimension | rate | cases |", "|---|---|---|"]
    L += [f"| {k} | {pct(v['rate'])} | {v['n']} |" for k, v in sm["dimension"].items()]
    names_cat = {r["category"]: r["category_name"] for r in singles}
    L += ["", "## By category (single-turn, non-ambiguous)", "", "| category | name | pass | cases | rate |", "|---|---|---|---|---|"]
    L += [f"| {k} | {names_cat.get(k, '')} | {v['pass']} | {v['n']} | {pct(v['rate'])} |" for k, v in sm["category"].items()]
    L += ["", "## Reference systems (same blind set, same rules; for error analysis only)", "", "| system | overall | singles | turns | conversations |", "|---|---|---|---|---|"]
    for n in names:
        s = results[n]["summary"]
        L.append(f"| {n} | {s['overall_n']} = {pct(s['overall'])} | {pct(s['single_pass'])} | {pct(s['turn_pass'])} | {s['conversation_pass_n']}/{s['conversations']} |")
    fails = [r for r in head["singles"] if not r["pass"] and not r["ambiguous"]]
    L += ["", f"## Failing single cases ({len(fails)})", ""]
    L += [f"* `{r['id']}` [{r['category']}] `{r['input']}` -> {r['got']['intent']}/{r['got']['action']} ({'; '.join(r['failures'])})" for r in fails]
    amb = [r for r in head["singles"] if r["ambiguous"]]
    L += ["", f"## Ambiguous singles ({len(amb)}) - reported, not scored in the headline", ""]
    L += [f"* `{r['id']}` `{r['input']}` -> {r['got']['intent']}/{r['got']['action']} ({'inside the accepted set' if r['dims']['action'] else 'outside the accepted set'})" for r in amb]
    L += ["", "## Conversations", ""]
    for c in head["conversations"]:
        L.append(f"* `{c['id']}` {'PASS' if c['pass'] else 'FAIL'} - {c['title']}")
        for t in c["turns"]:
            if not t["pass"]:
                L.append(f"    * `{t['id']}` `{t['input']}` -> {t['got']['action']}/{t['got']['op']} ({'; '.join(t['failures'])})")
        if c["final_failures"]:
            L.append(f"    * final state: {'; '.join(c['final_failures'])}")
    path.write_text("\n".join(L) + "\n", encoding="utf8")


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
