"""Shared helpers for the v0.2 dataset: parsing single-message sources, building unified records, near-duplicate tools.

Used by dataset/build_v02.py, dataset/build_blind.py, training/validate_v02.py and the tests.
"""

from __future__ import annotations

import difflib
import re
from pathlib import Path

from . import labels as L
from . import labels_v02 as V
from .constraints import strip_accents
from .dialogue_state import new_state, next_action
from .rules import derive_response_type

CLASSES = L.REQUEST_CLASSES
ACTION_NAME = {"R": "RECOMMEND", "Q": "ASK_CLARIFICATION"}
FOOD_SUBS = ["FOLLOW_UP", "INCOMPLETE", "FOOD_COMMENT", "REFERENCE", "MYSTERY_BAG_INFO"]
OOS_SUBS = L.OOS_SUBTYPES + ["UNSPECIFIED"]
INVALID_SUBS = L.INVALID_FOOD_SUBTYPES + ["UNSPECIFIED"]
SUBS = {"FOOD_REQUEST": FOOD_SUBS, "OUT_OF_SCOPE": OOS_SUBS, "INVALID_FOOD": INVALID_SUBS}
SPLITS = ("train", "validation", "test")


def norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", strip_accents(text)).strip()


def tokens(text: str) -> set[str]:
    return set(norm(text).split())


def jaccard(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a and b else 0.0


def near_duplicate(a: str, b: str, jac: float = 0.85) -> bool:
    ta, tb = tokens(a), tokens(b)
    if len(ta) < 4 or len(tb) < 4:
        return False
    return jaccard(ta, tb) >= jac


def lst(v: str | None) -> list[str]:
    return [x.strip() for x in (v or "").split(",") if x.strip()]


def attrs_of(s: str) -> dict:
    out = {}
    for kv in s.split(";"):
        if kv.strip():
            k, _, v = kv.partition("=")
            out[k.strip()] = v.strip()
    return out


def empty_record() -> dict:
    return {
        "id": None, "text": "", "request_class": None, "subtype": None, "scenario": None, "no_match_reason": None,
        "category": None, "keyword_trap": False, "hard_negative": False, "keyword": None, "expression_style": None, "slot_kind": None,
        "ambiguous": False, "group": None, "context": None, "parser_unsupported": False,
        "intent": [], "food_text": None, "meal_type": [], "max_price": None, "min_price": None, "price_preference": None,
        "location": None, "location_mode": None, "location_text": None, "dietary_preferences": [], "avoid": [],
        "health_context": [], "time_context": None, "safety_flags": [], "caution_required": False, "response_type": None,
        "expected_action": None, "ask_slots": [], "state": None, "origin": None, "source": None, "v01_split": None, "split": None,
        "pending_decision": False,
    }


def state_from_record(r: dict) -> dict:
    """Dialogue state implied by ONE message (used to derive the expected action of single-turn food requests)."""
    s = new_state()
    for i in r["intent"]:
        if i in V.NOT_IN_STATE:
            continue
        if i == "NEARBY":
            s["nearby"] = True
        elif i not in s["intent"]:
            s["intent"].append(i)
    if r.get("food_text"):
        s["food"] = [r["food_text"]]
    s["meal"] = list(r["meal_type"])
    s["diet"] = list(r["dietary_preferences"])
    s["avoid"] = list(r["avoid"])
    s["health"] = list(r["health_context"])
    s["price"], s["minprice"], s["pprice"] = r["max_price"], r["min_price"], r["price_preference"]
    s["loc"], s["loctext"], s["time"] = r["location"], r["location_text"], r["time_context"]
    if r["location_mode"] == "NEARBY":
        s["nearby"] = True
    if r["location_mode"] == "FLEXIBLE":
        s["locflex"] = True
    return s


def finish_food_record(r: dict) -> None:
    """Derived fields shared by every origin (same rules as v0.1: see dataset/build_dataset.py)."""
    if r["request_class"] == "FOOD_REQUEST":
        if "VEGETARIAN" in r["intent"] and not ({"VEGETARIAN", "VEGAN"} & set(r["dietary_preferences"])):
            r["dietary_preferences"].append("VEGETARIAN")
        if r["health_context"] and "CAUTION_HEALTH" not in r["safety_flags"]:
            r["safety_flags"].append("CAUTION_HEALTH")
        if "ALLERGY" in r["health_context"] and "ALLERGY_MENTIONED" not in r["safety_flags"]:
            r["safety_flags"].append("ALLERGY_MENTIONED")
        r["caution_required"] = bool(r["health_context"])
        if r["location_mode"] is None:
            r["location_mode"] = "DIRECT" if r["location"] else ("NEARBY" if "NEARBY" in r["intent"] else "NONE")
        has_constraint = bool(r["max_price"] or r["location"] or r["avoid"] or r["dietary_preferences"])
        r["response_type"] = derive_response_type(r["intent"] or ["GENERAL_FOOD"], r["health_context"], has_constraint)
        st = state_from_record(r)
        r["state"] = st
        act, letters = next_action(st)
        r["expected_action"] = ACTION_NAME[act]
        r["ask_slots"] = [V.SLOT_CODES[c] for c in letters]
    elif r["request_class"] == "INVALID_FOOD":
        r["expected_action"], r["response_type"] = "INVALID_FOOD", "UNKNOWN"
    else:
        r["expected_action"] = "SCOPE_EXPLAIN" if r["subtype"] in L.SOFT_OOS_SUBTYPES else "OOS_REPLY"
        r["response_type"] = "UNKNOWN"


def parse_single_file(path: Path, origin: str) -> list[dict]:
    rows, defaults = [], {}
    for n, raw in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("@"):
            defaults = attrs_of(line[1:])
            continue
        text, _, tail = line.partition("||")
        a = {**defaults, **attrs_of(tail)}
        if "class" not in a:
            raise ValueError(f"{path.name}:{n}: no class")
        r = empty_record()
        r.update({
            "text": text.strip(), "request_class": a["class"], "subtype": a.get("sub"), "scenario": a.get("scenario"),
            "no_match_reason": a.get("no_match_reason") or a.get("reason"), "keyword_trap": a.get("trap") == "1",
            "category": a.get("cat"), "hard_negative": a.get("hn") == "1", "keyword": a.get("kw"), "expression_style": a.get("st"),
            "slot_kind": a.get("kind"), "ambiguous": (a.get("ambiguous") or a.get("amb")) == "1", "group": a.get("group"),
            "context": a.get("ctx"), "parser_unsupported": a.get("np") == "1", "intent": lst(a.get("intent")),
            "food_text": a.get("food"), "meal_type": lst(a.get("meal")),
            "max_price": int(a["price"]) if a.get("price") else None, "min_price": int(a["minprice"]) if a.get("minprice") else None,
            "price_preference": a.get("pprice"), "location": a.get("loc"), "location_mode": a.get("locmode"),
            "location_text": a.get("loctext"), "dietary_preferences": lst(a.get("diet")), "avoid": lst(a.get("avoid")),
            "health_context": lst(a.get("health")), "time_context": a.get("time"), "safety_flags": lst(a.get("safety")),
            "origin": origin, "source": f"{path.name}:{n}",
        })
        r["_author_action"] = a.get("a")
        finish_food_record(r)
        rows.append(r)
    return rows


def check_single(r: dict) -> list[str]:
    e = []
    c = r["request_class"]
    if c not in CLASSES:
        return [f"bad request_class {c}"]
    if not r["text"].strip():
        e.append("empty text")
    if r["subtype"] and r["subtype"] not in SUBS[c]:
        e.append(f"subtype {r['subtype']} invalid for {c}")
    if c != "FOOD_REQUEST" and not r["subtype"]:
        e.append("missing subtype")
    for f, vocab in (("intent", L.INTENTS), ("meal_type", L.MEAL_TYPES), ("dietary_preferences", L.DIETARY_PREFERENCES), ("avoid", V.AVOID_V02),
                     ("health_context", L.HEALTH_CONTEXT), ("safety_flags", L.SAFETY_FLAGS)):
        bad = [v for v in r[f] if v not in vocab]
        if bad:
            e.append(f"invalid {f} {bad}")
        if len(set(r[f])) != len(r[f]):
            e.append(f"duplicate labels in {f}")
    if r["time_context"] and r["time_context"] not in L.TIME_CONTEXT:
        e.append("invalid time_context")
    if r["location"] and r["location"] not in L.LOCATIONS:
        e.append("invalid location")
    if r["location_mode"] and r["location_mode"] not in V.LOCATION_MODES:
        e.append("invalid location_mode")
    if r["price_preference"] and r["price_preference"] not in V.PRICE_PREFERENCES:
        e.append("invalid price_preference")
    for f in ("max_price", "min_price"):
        if r[f] is not None and not (1_000 <= r[f] <= L.MAX_PRICE):
            e.append(f"{f} out of range")
    if r["max_price"] and r["min_price"] and r["min_price"] > r["max_price"]:
        e.append("min_price > max_price")
    if c == "FOOD_REQUEST":
        if r["scenario"] not in L.SCENARIOS:
            e.append("FOOD_REQUEST needs scenario")
        if not r["intent"] or "UNKNOWN" in r["intent"]:
            e.append("FOOD_REQUEST needs intent (not UNKNOWN)")
        if r["scenario"] == "NO_MATCH" and r["no_match_reason"] not in L.NO_MATCH_REASONS:
            e.append("NO_MATCH needs a valid reason")
        if r["scenario"] != "NO_MATCH" and r["no_match_reason"]:
            e.append("reason only valid for NO_MATCH")
        if r["no_match_reason"] == "LOCATION_UNSUPPORTED" and not r["location_text"]:
            e.append("LOCATION_UNSUPPORTED needs loctext")
        if r["avoid"] and set(r["avoid"]) & set(r["intent"]) & {"SPICY", "SEAFOOD"}:
            e.append("intent contradicts avoid")
    else:
        if r["scenario"] or r["no_match_reason"] or r["intent"] or r["max_price"] or r["location"] or r["meal_type"] or r["food_text"]:
            e.append(f"{c} must not carry food constraints / scenario")
    if r["keyword_trap"] and c != "OUT_OF_SCOPE":
        e.append("trap only for OUT_OF_SCOPE")
    if r["hard_negative"] and not (c == "OUT_OF_SCOPE" or r["keyword"]):
        e.append("hard negative needs a keyword")
    author = r.get("_author_action")
    if author:
        got = r["expected_action"]
        if author == "R" and got != "RECOMMEND":
            e.append(f"author says RECOMMEND, rules say {got} {r['ask_slots']}")
        if author.startswith("Q:"):
            want = [V.SLOT_CODES[ch] for ch in author[2:]]
            if got != "ASK_CLARIFICATION" or want != r["ask_slots"]:
                e.append(f"author says ASK {want}, rules say {got} {r['ask_slots']}")
    return e


def similarity(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, norm(a), norm(b)).ratio()
