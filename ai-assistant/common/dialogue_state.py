"""Dialogue state for multi-turn food conversations (pure Python, no ML).

The model of the future reads the conversation; the state below is what the *dataset* says should be remembered
after each user turn. A turn's `context_update` is a list of ops applied in order:

    +key:V   add V to a list key          -key:V   remove V (must be present)       key:V   set a scalar        key:-  clear a scalar
    clear:key                              reset    forget everything (topic switch)

Keys:  intent food meal diet avoid health excl (lists) · price minprice pprice loc loctext time focus dist nearby locflex (scalars).
`excl` = result references the user threw away ("last", "2"), `focus` = result the user is talking about ("1", "2", "last").
"""

from __future__ import annotations

import copy

from . import labels as L
from . import labels_v02 as V

LIST_KEYS = V.STATE_LIST_KEYS
SCALAR_KEYS = V.STATE_SCALAR_KEYS
VOCAB = {
    "intent": [i for i in L.INTENTS if i not in V.NOT_IN_STATE], "meal": L.MEAL_TYPES, "diet": L.DIETARY_PREFERENCES,
    "avoid": V.AVOID_V02, "health": L.HEALTH_CONTEXT, "excl": None, "food": None,
}
SCALAR_VOCAB = {"pprice": V.PRICE_PREFERENCES, "loc": L.LOCATIONS, "time": L.TIME_CONTEXT, "dist": V.DISTANCE_PREFERENCES}


def new_state() -> dict:
    s = {k: [] for k in LIST_KEYS}
    s.update({k: None for k in SCALAR_KEYS})
    s["nearby"] = False
    s["locflex"] = False
    return s


def _scalar(key: str, raw: str):
    if raw == "-":
        return False if key in ("nearby", "locflex") else None
    if key in ("price", "minprice"):
        return int(raw)
    if key in ("nearby", "locflex"):
        if raw not in ("true", "false"):
            raise ValueError(f"{key} must be true/false, got {raw!r}")
        return raw == "true"
    return raw  # focus: "1", "2", ... or "last"; others are vocabulary values


def apply_ops(state: dict, ops: list[str], strict: bool = True) -> dict:
    s = copy.deepcopy(state)
    for op in ops:
        op = op.strip()
        if not op:
            continue
        if op == "reset":
            s = new_state()
            continue
        if op.startswith("clear:"):
            k = op[6:]
            if k in LIST_KEYS:
                s[k] = []
            elif k in SCALAR_KEYS:
                s[k] = False if k in ("nearby", "locflex") else None
            else:
                raise ValueError(f"unknown key in {op!r}")
            continue
        sign = op[0] if op[0] in "+-" else ""
        body = op[1:] if sign else op
        key, _, val = body.partition(":")
        if not val:
            raise ValueError(f"bad op {op!r}")
        if key in LIST_KEYS:
            if not sign:
                raise ValueError(f"list key {key} needs +/-: {op!r}")
            if VOCAB[key] is not None and val not in VOCAB[key]:
                raise ValueError(f"{val!r} not valid for {key}")
            if sign == "+":
                if val not in s[key]:
                    s[key].append(val)
            elif val in s[key]:
                s[key].remove(val)
            elif strict:
                raise ValueError(f"cannot remove {val!r} from {key}: not in state")
        elif key in SCALAR_KEYS:
            if sign:
                raise ValueError(f"scalar key {key} takes no sign: {op!r}")
            if key in SCALAR_VOCAB and val != "-" and val not in SCALAR_VOCAB[key]:
                raise ValueError(f"{val!r} not valid for {key}")
            s[key] = _scalar(key, val)
        else:
            raise ValueError(f"unknown key {key!r} in {op!r}")
    return s


def parse_ops(text: str | None) -> list[str]:
    return [o.strip() for o in text.split(",") if o.strip()] if text else []


def check_invariants(s: dict) -> list[str]:
    e = []
    for a in set(s["intent"]) & set(s["avoid"]):
        e.append(f"{a} is both wanted and avoided")
    if s["price"] is not None and s["minprice"] is not None and s["minprice"] > s["price"]:
        e.append("minprice > price")
    if "VEGETARIAN" in s["intent"] and not ({"VEGETARIAN", "VEGAN"} & set(s["diet"])) and "MEAT" not in s["avoid"]:
        e.append("VEGETARIAN intent without vegetarian diet / MEAT avoid")
    return e


def state_to_spec(s: dict) -> str:
    parts = []
    for k in ("intent", "food", "meal", "diet", "avoid", "health", "excl"):
        if s[k]:
            parts.append(f"{k}={','.join(sorted(s[k]))}")
    for k in ("price", "minprice", "pprice", "loc", "loctext", "time", "focus", "dist"):
        if s[k] is not None:
            parts.append(f"{k}={s[k]}")
    for k in ("nearby", "locflex"):
        if s[k]:
            parts.append(f"{k}=true")
    return ";".join(parts)


def parse_spec(spec: str) -> dict:
    s = new_state()
    for part in [p for p in spec.split(";") if p.strip()]:
        k, _, v = part.partition("=")
        k, v = k.strip(), v.strip()
        if k in LIST_KEYS:
            s[k] = sorted(x.strip() for x in v.split(",") if x.strip())
        elif k in SCALAR_KEYS:
            s[k] = _scalar(k, v)
        else:
            raise ValueError(f"unknown key {k!r} in spec")
    return s


def canonical(s: dict) -> dict:
    c = copy.deepcopy(s)
    for k in LIST_KEYS:
        c[k] = sorted(c[k])
    return c


def next_action(state: dict) -> tuple[str, str]:
    """Return ("R", "") = enough to search, or ("Q", letters) = ask for the missing slots.

    letters: o = food preference, m = meal_type, p = price, l = location (order fixed: o m p l).
    Rules (documented in reports/dataset-v0.2-design.md):
      * any specific preference (an intent that is not a vague modifier, or a named dish in `food`) -> R
      * otherwise count the filled slots among meal / price / location
        (BUDGET or a price counts as price; NEARBY or a location counts as location)
        - a vague modifier (LIGHT_MEAL, HEALTHY, FILLING, BUDGET, NEARBY) plus >= 2 filled slots -> R
        - else ask for every missing slot, and for the preference itself if the state has no intent at all.
    """
    intents = state["intent"]
    if [i for i in intents if i not in V.VAGUE_INTENTS] or state["food"]:
        return "R", ""
    filled = {
        "m": bool(state["meal"]),
        "p": state["price"] is not None or state["pprice"] is not None or "BUDGET" in intents,
        "l": bool(state["loc"]) or state["nearby"] or "NEARBY" in intents,
    }
    if intents and sum(filled.values()) >= 2:
        return "R", ""
    return "Q", ("o" if not intents else "") + "".join(k for k in "mpl" if not filled[k])
