"""Parse and replay v0.2 conversations (dataset/raw/source/v02_conv_*.txt).

Replaying a conversation = applying every turn's ops with common.dialogue_state, running the response policy for
out-of-scope / invalid turns, and checking that the action the author wrote equals the action the rules derive.
The author's `final:` state is an independent check of the ops.
"""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "inference"))

from . import labels_v02 as V  # noqa: E402
from .dialogue_state import apply_ops, canonical, check_invariants, new_state, next_action, parse_ops, parse_spec, state_to_spec  # noqa: E402
from response_policy import PolicyState, decide  # noqa: E402

CLASS_CODE = {"O": "OUT_OF_SCOPE", "F": "FOOD_REQUEST", "I": "INVALID_FOOD"}
POLICY_KEY_TO_CODE = {"OOS_L1": "O1", "OOS_L2": "O2", "OOS_L3": "O3", "SCOPE_EXPLAIN": "OS", "INVALID_FOOD": "I"}


def attrs_of(s: str) -> dict:
    out = {}
    for kv in s.split(";"):
        if kv.strip():
            k, _, v = kv.partition("=")
            out[k.strip()] = v.strip()
    return out


def parse_conversations(path: Path) -> list[dict]:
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
                    tags = [t for t in p[5:].split(",") if t]
            cur = {"id": parts[0], "title": parts[1] if len(parts) > 1 else "", "tags": tags, "turns": [], "final": None, "source": f"{path.name}:{n}"}
            convs.append(cur)
        elif line.startswith("final:"):
            cur["final"] = line[6:].strip()
        else:
            text, _, tail = line.rpartition("||")
            a = attrs_of(tail)
            cur["turns"].append({"text": text.strip(), "c": a.get("c"), "sub": a.get("sub"), "u": a.get("u", ""), "a": a.get("a")})
    return convs


def replay(conv: dict, min_turns: int = 3, max_turns: int = 8) -> tuple[list[dict], list[str]]:
    """Return (annotated turns, errors)."""
    errs, out = [], []
    cid = conv["id"]
    if not min_turns <= len(conv["turns"]) <= max_turns:
        errs.append(f"{cid}: {len(conv['turns'])} turns (need {min_turns}-{max_turns})")
    state, pol, results = new_state(), PolicyState(), False
    for i, t in enumerate(conv["turns"], 1):
        tag = f"{cid} turn {i} {t['text'][:40]!r}"
        cls = CLASS_CODE.get(t["c"])
        code = t["a"] or ""
        ops = parse_ops(t["u"])
        rec = {"turn": i, "text": t["text"], "request_class": cls, "subtype": t["sub"], "context_update": ops, "action_code": code}
        if cls is None:
            errs.append(f"{tag}: bad class {t['c']!r}")
            out.append(rec)
            continue
        if cls in ("OUT_OF_SCOPE", "INVALID_FOOD"):
            d = decide(cls, t["sub"], pol)
            want = POLICY_KEY_TO_CODE[d.response_key]
            pol = d.state
            if ops:
                errs.append(f"{tag}: {cls} turns must not change the food state")
            if code != want:
                errs.append(f"{tag}: policy gives {want}, source says {code}")
            if cls == "INVALID_FOOD":
                pol = PolicyState(0)
        else:
            pol = PolicyState(0)
            try:
                state = apply_ops(state, ops, strict=True)
            except ValueError as e:
                errs.append(f"{tag}: {e}")
            errs += [f"{tag}: {m}" for m in check_invariants(state)]
            if "reset" in ops:
                results = False
            derived, letters = next_action(state)
            kind, _, arg = code.partition(":")
            if code == "R":
                if derived != "R":
                    errs.append(f"{tag}: rules say ASK({letters}), source says R")
                results = True
            elif code == "N":
                if derived != "R":
                    errs.append(f"{tag}: NO_MATCH needs a searchable state, rules say ASK({letters})")
                results = False
            elif kind == "Q":
                if arg == "r":
                    if t["sub"] != "REFERENCE" or results:
                        errs.append(f"{tag}: Q:r only for a REFERENCE turn with nothing shown")
                elif derived != "Q" or letters != arg:
                    errs.append(f"{tag}: rules say {'R' if derived == 'R' else 'Q:' + letters}, source says {code}")
            elif code == "C":
                if "reset" not in ops:
                    errs.append(f"{tag}: cancel (C) needs a reset op")
            elif kind == "X":
                if code not in V.ACTION_CODES:
                    errs.append(f"{tag}: unknown reference action {code}")
                if t["sub"] != "REFERENCE":
                    errs.append(f"{tag}: X needs sub=REFERENCE")
                if not results:
                    errs.append(f"{tag}: reference to results that were never shown (use Q:r)")
            else:
                errs.append(f"{tag}: unknown action {code!r}")
            if t["sub"] == "REFERENCE" and not (code.startswith("X:") or code == "Q:r"):
                errs.append(f"{tag}: REFERENCE turn must be X:* or Q:r")
        rec["state_after"] = canonical(state)
        out.append(rec)
    if conv["final"] is None:
        errs.append(f"{cid}: missing final:")
    else:
        try:
            want = canonical(parse_spec(conv["final"]))
            if want != canonical(state):
                errs.append(f"{cid}: final state differs: replay gives '{state_to_spec(state)}' but source says '{conv['final']}'")
        except ValueError as e:
            errs.append(f"{cid}: bad final spec: {e}")
    return out, errs
