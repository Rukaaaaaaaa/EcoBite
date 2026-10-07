"""Predefined test cases: load, run, compare expected vs actual.

Case files are plain text, one per category, in evaluation/test-cases/<category>.txt. A tester needs no code:

    # a comment
    Tôi muốn ăn cơm dưới 50k, không cay => resp=FOOD_MATCH; intent=RICE; price=50000; avoid=SPICY

    === ctx-01 | accumulate then drop            (a conversation: one line per user turn, same state across turns)
    Tôi muốn ăn cơm dưới 50k. => resp=FOOD_MATCH; st.price=50000
    Không cay. => op=ADD; st.avoid=SPICY
    Không ăn cay nữa. => op=REMOVE; st.avoid=

Keys after "=>" (only the keys you write are checked):
    resp      response type; several allowed with "|"          FOOD_MATCH NO_MATCH CLARIFICATION INVALID_FOOD OUT_OF_SCOPE GREETING THANKS PRODUCT_INFO
    class     FOOD_REQUEST | INVALID_FOOD | OUT_OF_SCOPE        sub  subtype            op  context operation (ADD REMOVE CHANGE KEEP RESET REFERENCE UNCLEAR NONE)
    intent    intents that must be present (comma list)         avoid / diet / health / meal   labels that must be present (comma list)
    price loc time minprice   exact value of the message's own constraints ("-" = none)
    slots     clarification slots, e.g. slots=price,location (must match exactly)
    notice    notice that must be present (PICKUP_ONLY ...)     flag   safety flag that must be present
    catalog   auto | has_results | empty  (what the mock catalog returns for THIS turn)
    st.KEY    the dialogue state after the turn: st.price=50000  st.loc=Cầu Giấy  st.avoid=SPICY,SWEET (exact list)  st.avoid= (empty)  st.focus=2
    not       a response type that must NOT happen (not=FOOD_MATCH)
    key       exact policy key: OOS_L1 OOS_L2 OOS_L3 SCOPE_EXPLAIN INVALID_FOOD NO_MATCH FOOD_MATCH CLARIFICATION DANGLING CONTRADICTION ...
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

CASE_DIR = ROOT / "evaluation" / "test-cases"
LIST_KEYS = {"intent", "avoid", "diet", "health", "meal"}
STATE_LISTS = {"intent", "food", "meal", "diet", "avoid", "health", "excl"}
STATE_INTS = {"price", "minprice"}
CATEGORIES = {
    "basic_food": "Basic Food", "constraints": "Constraints", "clarification": "Clarification", "no_match": "No Match", "invalid_food": "Invalid Food",
    "out_of_scope": "Out of Scope", "hard_negative": "Hard Negative", "social": "Greeting / Thanks", "product_info": "Product Info", "context": "Context",
    "constraint_changes": "Constraint Changes", "reset": "Reset", "references": "References", "adversarial": "Adversarial", "health_context": "Health Context",
    "user_added": "Added by testers",
}


def parse_expect(s: str) -> dict:
    e = {}
    for part in [p.strip() for p in s.split(";") if p.strip()]:
        k, _, v = part.partition("=")
        e[k.strip()] = v.strip()
    return e


def parse_text(text: str, category: str, source: str = "") -> list[dict]:
    cases, cur, n = [], None, 0
    for ln, raw in enumerate(text.splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("==="):
            parts = [p.strip() for p in line[3:].split("|")]
            cur = {"id": parts[0], "category": category, "kind": "conversation", "title": parts[1] if len(parts) > 1 else "", "turns": [], "source": f"{source}:{ln}"}
            cases.append(cur)
            continue
        msg, sep, tail = line.rpartition("=>")
        if not sep:
            raise ValueError(f"{source}:{ln}: missing '=>' in {line!r}")
        turn = {"text": msg.strip(), "expect": parse_expect(tail)}
        if cur is not None:
            cur["turns"].append(turn)
        else:
            n += 1
            cases.append({"id": f"{category}-{n:03d}", "category": category, "kind": "single", "title": "", "turns": [turn], "source": f"{source}:{ln}"})
    return cases


def load_all(directory: Path = CASE_DIR) -> dict[str, list[dict]]:
    out = {}
    for f in sorted(directory.glob("*.txt")):
        out.setdefault(f.stem, []).extend(parse_text(f.read_text(encoding="utf8"), f.stem, f.name))
    return out


# ----------------------------------------------------------------------------------------------- compare
def _none(v: str):
    return None if v in ("-", "", "none", "null") else v


def check_turn(out: dict, e: dict) -> list[str]:
    """Return the list of mismatches between a pipeline output and the expectations (empty = PASS)."""
    bad = []
    c = out["constraints"]
    for k, v in e.items():
        if k == "catalog":
            continue
        if k == "resp":
            if out["response_type"] not in v.split("|"):
                bad.append(f"resp: expected {v}, got {out['response_type']}")
        elif k == "not":
            if out["response_type"] in v.split("|"):
                bad.append(f"resp must not be {v}")
        elif k == "key":
            if out["response_key"] not in v.split("|"):
                bad.append(f"key: expected {v}, got {out['response_key']}")
        elif k == "class":
            if out["request_class"] != v:
                bad.append(f"class: expected {v}, got {out['request_class']}")
        elif k == "sub":
            if out["subtype"] not in v.split("|"):
                bad.append(f"sub: expected {v}, got {out['subtype']}")
        elif k == "op":
            if out["context_operation"] not in v.split("|"):
                bad.append(f"op: expected {v}, got {out['context_operation']}")
        elif k == "intent":
            miss = [x for x in v.split(",") if x not in out["intent"]]
            if miss:
                bad.append(f"intent: missing {miss}, got {out['intent']}")
        elif k in ("avoid", "diet", "health", "meal"):
            field = {"avoid": "avoid", "diet": "dietary_preferences", "health": "health_context", "meal": "meal_type"}[k]
            miss = [x for x in v.split(",") if x not in c[field]]
            if miss:
                bad.append(f"{k}: missing {miss}, got {c[field]}")
        elif k in ("price", "minprice", "loc", "time"):
            field = {"price": "max_price", "minprice": "min_price", "loc": "location", "time": "time_context"}[k]
            want = _none(v)
            want = int(want) if want is not None and k in ("price", "minprice") else want
            if c[field] != want:
                bad.append(f"{k}: expected {want}, got {c[field]}")
        elif k == "slots":
            got = sorted((out["clarification"] or {}).get("slots", []))
            want = sorted(x for x in v.split(",") if x)
            if got != want:
                bad.append(f"slots: expected {want}, got {got}")
        elif k == "notice":
            if v not in out["notices"]:
                bad.append(f"notice {v} missing, got {out['notices']}")
        elif k == "flag":
            if v not in out["safety_flags"]:
                bad.append(f"flag {v} missing, got {out['safety_flags']}")
        elif k.startswith("st."):
            key = k[3:]
            have = out["state"].get(key)
            if key in STATE_LISTS:
                want = sorted(x for x in v.split(",") if x)
                if sorted(have or []) != want:
                    bad.append(f"state.{key}: expected {want}, got {sorted(have or [])}")
            elif key in ("nearby", "locflex"):
                if bool(have) != (v == "true"):
                    bad.append(f"state.{key}: expected {v}, got {have}")
            else:
                want = _none(v)
                want = int(want) if want is not None and key in STATE_INTS else want
                if have != want:
                    bad.append(f"state.{key}: expected {want}, got {have}")
        else:
            bad.append(f"unknown expectation key {k!r}")
    return bad


def run_case(pipeline, case: dict, session_factory) -> dict:
    """Run one case (single or conversation). Returns {id, passed, turns:[{text, expect, out, failures}]}."""
    s = session_factory()
    turns, ok = [], True
    for t in case["turns"]:
        out = pipeline.process(t["text"], s, t["expect"].get("catalog"))
        fails = check_turn(out, t["expect"])
        ok = ok and not fails
        turns.append({"text": t["text"], "expect": t["expect"], "out": out, "failures": fails})
    return {"id": case["id"], "category": case["category"], "kind": case["kind"], "title": case["title"], "passed": ok, "turns": turns}
