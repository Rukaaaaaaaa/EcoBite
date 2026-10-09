"""Parse, derive and check the hand-written health-context dataset (dataset/raw/source/health_*.txt).

Gold labels are written BY HAND. `check_single` / `replay` verify them against the policy TABLE in common/health.py (the spec), not against the
runtime extractor in inference/health_policy.py, so a mislabelled row (a WARNING that the table calls AVOID, a CONFLICT with no conflict ...) is caught
without circular reasoning about the extractor.

Single line :  text || key=value; key=value        (directives  @key=value  set defaults for the following lines)
Conversation:  === id | title | tags=a,b           then one line per user turn:  text || c=F|O|I; sub=..; u=ops; resp=..; rel=..; op=..; tr=..; want=..; warn=1
               final: spec                         (the dialogue state after the last turn, written independently)
  tr / want are the ACTIVE food traits / wanted items after the turn; when omitted they carry over from the previous turn (cleared by `reset`).
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from common import health as H  # noqa: E402
from common import labels as L  # noqa: E402
from common import labels_v02 as V  # noqa: E402
from common.dialogue_state import apply_ops, canonical, check_invariants, new_state, next_action, parse_ops, parse_spec, state_to_spec  # noqa: E402

TRAIT_AVOIDABLE = {"SPICY", "SWEET", "OILY", "SALTY", "SOUR", "COLD", "RAW", "HARD_CRUNCHY"}
PREF_ITEMS = set(V.AVOID_V02) | {"NOODLES", "RICE"}
OOS_SUBS = set(L.OOS_SUBTYPES) | {"PRODUCT_INFO", "NUTRITION_INFO"}
LIST_FIELDS = ("hc", "pref", "trait", "avoid", "diet", "st")
INTENT_ITEM = {"SPICY": "SPICY", "SEAFOOD": "SEAFOOD", "DESSERT": "SWEET"}       # state intents that are also "wanted items"
RESP_CODES = {"FOOD_MATCH", "CLARIFICATION", "NO_MATCH", "OUT_OF_SCOPE", "INVALID_FOOD", "GREETING", "THANKS", "PRODUCT_INFO"}
OPS = {"ADD", "REMOVE", "CHANGE", "KEEP", "RESET", "REFERENCE", "UNCLEAR", "NONE"}


def split_list(v: str | None) -> list[str]:
    return [x.strip() for x in (v or "").split(",") if x.strip()]


def attrs(s: str) -> dict:
    out = {}
    for kv in s.split(";"):
        if kv.strip():
            k, _, v = kv.partition("=")
            out[k.strip()] = v.strip()
    return out


# ------------------------------------------------------------------------------------------------ singles
def parse_singles(path: Path) -> list[dict]:
    rows, defaults = [], {}
    for n, raw in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("@"):
            k, _, v = line[1:].partition("=")
            defaults[k.strip()] = v.strip()
            continue
        text, sep, tail = line.rpartition("||")
        if not sep:
            raise ValueError(f"{path.name}:{n}: missing '||'")
        a = {**defaults, **attrs(tail)}
        r = {"text": text.strip(), "rel": a.get("rel"), "request_class": a.get("cls", "FOOD_REQUEST"), "subtype": a.get("sub") or None,
             "hn": a.get("hn") or "", "group": a.get("group") or None, "warn": a.get("warn") == "1", "kind": a.get("kind") or None,
             "source": f"{path.name}:{n}", "origin": "health_v1"}
        for f, key in (("health_groups", "hc"), ("pref", "pref"), ("trait", "trait"), ("avoid", "avoid"), ("diet", "diet"), ("style", "st")):
            r[f] = split_list(a.get(key))
        rows.append(r)
    return rows


def derive(r: dict) -> None:
    """Fields computed from the hand-written gold (never typed by hand)."""
    r["wanted"] = sorted(set(r["pref"]) | (set(r["trait"]) & TRAIT_AVOIDABLE))
    r["avoid_effective"] = sorted(set(r["avoid"]) | set(H.implied_avoid(r["diet"])))
    r["expected_policy"] = H.POLICY[r["rel"]] if r["request_class"] == "FOOD_REQUEST" else "not_applicable_out_of_scope"
    if r["request_class"] == "FOOD_REQUEST":
        d = H.decide(r["health_groups"], r["trait"], r["avoid_effective"], r["wanted"], r["diet"])
        r["expect_warning"] = d["warning"]
        r["warning_groups"] = d["warning_groups"]
        r["conflicts"] = d["conflicts"]
        r["expected_response_type"] = "CLARIFICATION" if r["rel"] == "CONFLICT" else None
        r["expected_warning_text"] = H.render_warning(d["warning_groups"]) if d["warning"] else None
    else:
        r["expect_warning"], r["warning_groups"], r["conflicts"], r["expected_warning_text"] = False, [], [], None
        r["expected_response_type"] = "PRODUCT_INFO" if r["subtype"] == "PRODUCT_INFO" else "OUT_OF_SCOPE"
    if not r["hn"]:
        if r["rel"] == "NONE" and r["health_groups"] and r["request_class"] == "FOOD_REQUEST":
            r["hn"] = "health_word_none"
    r["health_word"] = bool(r["health_groups"])


def check_single(r: dict) -> list[str]:
    e, t = [], f"{r['source']} {r['text'][:40]!r}"
    if r["rel"] not in H.RELATIONS:
        return [f"{t}: bad relation {r['rel']!r}"]
    if r["request_class"] not in L.REQUEST_CLASSES:
        e.append(f"{t}: bad class")
    for f, vocab in (("health_groups", H.GROUPS), ("trait", H.TRAITS), ("avoid", V.AVOID_V02), ("diet", L.DIETARY_PREFERENCES), ("pref", PREF_ITEMS)):
        bad = [x for x in r[f] if x not in vocab]
        if bad:
            e.append(f"{t}: {f} has unknown {bad}")
    if r["kind"] and r["kind"] not in H.AVOID_KINDS:
        e.append(f"{t}: bad kind {r['kind']!r}")
    if r["request_class"] != "FOOD_REQUEST":
        if r["rel"] != "NONE":
            e.append(f"{t}: out-of-scope rows must have rel=NONE (not applicable)")
        if r["subtype"] not in OOS_SUBS and r["request_class"] == "OUT_OF_SCOPE":
            e.append(f"{t}: unknown subtype {r['subtype']!r}")
        if r["avoid"] or r["diet"] or r["pref"]:
            e.append(f"{t}: out-of-scope rows carry no food constraints")
        if not r["hn"]:
            e.append(f"{t}: out-of-scope rows are hard negatives: set hn=")
        return e
    if (r["avoid"] or r["diet"]) and not r["kind"]:
        e.append(f"{t}: avoid/diet without kind")
    if r["kind"] and not (r["avoid"] or r["diet"]):
        e.append(f"{t}: kind without avoid/diet")
    d = H.decide(r["health_groups"], r["trait"], r["avoid_effective"], r["wanted"], r["diet"])
    if d["relation"] != r["rel"]:
        e.append(f"{t}: labelled {r['rel']} but the policy table gives {d['relation']} (groups={r['health_groups']} trait={r['trait']} avoid={r['avoid_effective']} wanted={r['wanted']})")
    if r["rel"] == "AVOID" and r["warn"] != d["warning"]:
        e.append(f"{t}: warn={r['warn']} but the table says warning={d['warning']} (an AVOID row also gets the sentence when a related health group is present)")
    if r["rel"] != "AVOID" and r["warn"]:
        e.append(f"{t}: warn=1 is only for AVOID rows (WARNING rows are implicitly warned)")
    if r["rel"] == "WARNING" and not d["warning_groups"]:
        e.append(f"{t}: WARNING without a related group")
    if r["rel"] == "WARNING" and r["avoid_effective"]:
        e.append(f"{t}: WARNING row with an avoidance (would be AVOID)")
    if r["rel"] == "NONE" and (r["avoid_effective"] or r["diet"]):
        e.append(f"{t}: NONE row with an avoidance")
    if "ALLERGY" in r["health_groups"] and r["rel"] not in ("AVOID", "CONFLICT", "UNCLEAR"):
        e.append(f"{t}: an allergy must end as AVOID / CONFLICT (or UNCLEAR when no allergen)")
    if d["warning"] and r["rel"] == "WARNING" and not H.render_warning(d["warning_groups"]):
        e.append(f"{t}: warning groups {d['warning_groups']} have no display name")
    return e


# ------------------------------------------------------------------------------------------------ conversations
def parse_convs(path: Path) -> list[dict]:
    convs, cur = [], None
    for n, raw in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("==="):
            parts = [p.strip() for p in line[3:].split("|")]
            tags = []
            for p in parts[2:]:
                if p.startswith("tags="):
                    tags = split_list(p[5:])
            cur = {"id": parts[0], "title": parts[1] if len(parts) > 1 else "", "tags": tags, "turns": [], "final": None, "source": f"{path.name}:{n}"}
            convs.append(cur)
        elif line.startswith("final:"):
            cur["final"] = line[6:].strip()
        else:
            text, sep, tail = line.rpartition("||")
            if not sep:
                raise ValueError(f"{path.name}:{n}: missing '||'")
            cur["turns"].append({"text": text.strip(), "a": attrs(tail)})
    return convs


def replay(conv: dict, min_turns: int = 3, max_turns: int = 8) -> tuple[list[dict], list[str]]:
    errs, out = [], []
    cid = conv["id"]
    if not min_turns <= len(conv["turns"]) <= max_turns:
        errs.append(f"{cid}: {len(conv['turns'])} turns (need {min_turns}-{max_turns})")
    state, tr, want = new_state(), [], []
    for i, t in enumerate(conv["turns"], 1):
        a, tag = t["a"], f"{cid} turn {i} {t['text'][:36]!r}"
        cls = {"F": "FOOD_REQUEST", "O": "OUT_OF_SCOPE", "I": "INVALID_FOOD"}.get(a.get("c"))
        ops = parse_ops(a.get("u", ""))
        rec = {"turn": i, "text": t["text"], "request_class": cls, "subtype": a.get("sub") or None, "context_update": ops, "operation": a.get("op"),
               "expected_response_type": a.get("resp"), "expected_relation": a.get("rel")}
        if cls is None:
            errs.append(f"{tag}: bad class {a.get('c')!r}")
            out.append(rec)
            continue
        if a.get("op") not in OPS:
            errs.append(f"{tag}: op {a.get('op')!r} not in {sorted(OPS)}")
        if a.get("resp") not in RESP_CODES:
            errs.append(f"{tag}: resp {a.get('resp')!r}")
        if cls != "FOOD_REQUEST":
            if ops:
                errs.append(f"{tag}: out-of-scope / invalid turns must not change the state")
            if a.get("rel", "NONE") != "NONE":
                errs.append(f"{tag}: out-of-scope turn must have rel=NONE")
            rec.update(expected_relation="NONE", state_after=canonical(state), traits=sorted(tr), wanted=sorted(want), expect_warning=False)
            out.append(rec)
            continue
        if "reset" in ops:
            tr, want = [], []
        if "tr" in a:
            tr = split_list(a["tr"])
        if "want" in a:
            want = split_list(a["want"])
        for x in tr:
            if x not in H.TRAITS:
                errs.append(f"{tag}: unknown trait {x}")
        for x in want:
            if x not in PREF_ITEMS:
                errs.append(f"{tag}: unknown wanted item {x}")
        try:
            state = apply_ops(state, ops, strict=True)
        except ValueError as ex:
            errs.append(f"{tag}: {ex}")
        errs += [f"{tag}: {m}" for m in check_invariants(state)]
        avoid_eff = sorted(set(state["avoid"]) | set(H.implied_avoid(state["diet"])))
        wanted = sorted(set(want) | (set(tr) & TRAIT_AVOIDABLE))
        d = H.decide(state["health"], tr, avoid_eff, wanted, state["diet"])
        rel = a.get("rel")
        if rel != d["relation"]:
            errs.append(f"{tag}: labelled {rel} but the policy table gives {d['relation']} (health={state['health']} tr={tr} avoid={avoid_eff} wanted={wanted})")
        if (a.get("warn") == "1") != d["warning"]:
            errs.append(f"{tag}: warn flag {a.get('warn')} but table says warning={d['warning']}")
        if rel == "CONFLICT":
            if a.get("resp") != "CLARIFICATION":
                errs.append(f"{tag}: a CONFLICT turn is answered with CLARIFICATION")
        elif a.get("resp") in ("FOOD_MATCH", "CLARIFICATION") and a.get("op") != "REFERENCE":
            act, _ = next_action(state)
            want_resp = "FOOD_MATCH" if act == "R" else "CLARIFICATION"
            if a.get("resp") != want_resp:
                errs.append(f"{tag}: ask-or-search says {want_resp}, source says {a.get('resp')}")
        rec.update(state_after=canonical(state), traits=sorted(tr), wanted=wanted, expect_warning=d["warning"], warning_groups=d["warning_groups"], conflicts=d["conflicts"],
                   expected_policy=H.POLICY[d["relation"]])
        out.append(rec)
    if conv["final"] is None:
        errs.append(f"{cid}: missing final:")
    else:
        try:
            if canonical(parse_spec(conv["final"])) != canonical(state):
                errs.append(f"{cid}: final state differs: replay gives '{state_to_spec(state)}' but source says '{conv['final']}'")
        except ValueError as ex:
            errs.append(f"{cid}: bad final spec: {ex}")
    return out, errs
