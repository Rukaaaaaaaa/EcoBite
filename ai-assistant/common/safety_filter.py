"""Final safety filter: the last layer between a list of candidate bags and the user.

    constraints = hard_constraints(pipeline_output)          # from the rule-owned health block, never from the model's intent
    kept, removed = apply(candidates, constraints)           # every candidate that breaks an avoidance / allergy / diet is removed

Why it exists. The understanding layer (model + rules) decides WHAT the user excluded; it cannot know what is in a bag. The backend owns the data, but a search that
forgets one constraint, a wrong intent, or a bag whose name hides an allergen must not reach the user. This module is the reference implementation of the last check:
the backend (or the Lab, `inference/mock_bags.py`) runs it on the search result with the constraints of the CURRENT conversation state.

Rules
  * constraints = health.avoid (state avoidances + the avoidances a diet implies), health.avoid_kinds, health.diet - taken from the pipeline output, which the rule layer
    built from the text; the model's intent head is not an input.
  * a candidate is described by `ingredients` (canonical items, the backend's data) AND by the items the lexicon finds in its name / description; both count.
  * a tag breaks an avoidance when it is the same item, a child of the avoided parent (SHRIMP when SEAFOOD is avoided), or the unspecified PARENT of an avoided child
    (a bag tagged SEAFOOD when SHRIMP is avoided: it may contain shrimp - removed, the safe side).
  * an allergy declared WITHOUT an allergen (`health.allergy_unnamed`): `block_all` - nothing can be called safe, every candidate is removed (the pipeline asks "which food?" first).
  * unknown composition: a candidate without `ingredients` is removed when the avoidance is an allergy, a medical prohibition or a diet (`strict` kinds); for a taste
    avoidance it is kept and flagged `unverified`.
Not covered (stated, not hidden): an allergen that is neither in `ingredients` nor visible in the name (a sauce, a stock) - only the backend's data can close that gap.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "inference"))

from common import health as H  # noqa: E402

STRICT_KINDS = {"allergy", "medical", "restriction"}


def hard_constraints(out: dict) -> dict:
    """{avoid: sorted items, kinds: {item: kind}, diet: [...]} from a pipeline output (works on the dict returned by Pipeline.process / run_stateless)."""
    if not isinstance(out, dict) or not isinstance(out.get("state"), dict):         # no readable constraints: fail closed
        return {"avoid": [], "kinds": {}, "diet": [], "block_all": True}
    h = out.get("health") or {}
    st = out.get("state") or {}
    sq = out.get("search_query") or {}
    diet = list(h.get("diet") or sq.get("diet") or st.get("diet") or [])
    avoid = set(h.get("avoid") or []) | set(sq.get("avoid") or []) | set(st.get("avoid") or []) | set(H.implied_avoid(diet))
    kinds = dict(h.get("avoid_kinds") or {})
    for a in avoid:
        kinds.setdefault(a, "allergy" if "ALLERGY" in (st.get("health") or []) else "avoid")
    return {"avoid": sorted(avoid), "kinds": kinds, "diet": diet, "block_all": bool(h.get("allergy_unnamed"))}      # an allergy whose allergen is unknown: no bag can be shown as safe


# The backend's FoodBag (backend/src/domain/types/catalog.ts) has no `ingredients` list: it has `allergens` = six flags (true | false | "maybe") and free-text `contents[]`.
# The filter reads that shape directly, so no new database field is needed to start; a canonical `ingredients` list, when present, is more precise and takes precedence.
ALLERGEN_FLAGS = {"peanut": "PEANUT", "seafood": "SEAFOOD", "gluten": "GLUTEN", "dairy": "DAIRY", "egg": "EGG", "spicy": "SPICY"}
FLAG_ITEMS = set(ALLERGEN_FLAGS.values())


def _flags(item: dict):
    """{ITEM: True | "maybe" | False} from the backend's `allergens`, or None when the object is missing / malformed (= unknown, never "none")."""
    a = item.get("allergens")
    if not isinstance(a, dict):
        return None
    out = {}
    for k, v in a.items():
        if k in ALLERGEN_FLAGS and (v is True or v is False or v == "maybe"):
            out[ALLERGEN_FLAGS[k]] = v
    return out or None


def flag_item(avoided: str):
    """The flag that speaks for an avoided item: itself, or its parent (SHRIMP -> SEAFOOD). None = no flag covers it."""
    if avoided in FLAG_ITEMS:
        return avoided
    return next((p for p in H.ancestors(avoided) if p in FLAG_ITEMS), None)


def item_tags(item: dict) -> set[str]:
    import food_lexicon as F
    tags = set(item.get("ingredients") or [])
    contents = item.get("contents")
    text = " ".join([str(item.get(k) or "") for k in ("name", "description", "summary")] + [str(c) for c in contents] if isinstance(contents, list) else [str(item.get(k) or "") for k in ("name", "description", "summary")])
    tags |= set(F.items_in(text))
    return tags


def breaks(tag: str, avoided: str) -> bool:
    return tag == avoided or avoided in H.ancestors(tag) or tag in H.ancestors(avoided)


def check_item(item: dict, constraints: dict) -> list[str]:
    """Reasons the item must not be shown (empty = fine). Reasons are short codes: 'contains:SHRIMP(allergy)', 'unverified:SHRIMP(allergy)'."""
    reasons = []
    tags = item_tags(item)
    known = item.get("ingredients") is not None
    flags = None if known else _flags(item)
    for a in constraints["avoid"]:
        kind = constraints["kinds"].get(a, "avoid")
        hit = sorted(t for t in tags if breaks(t, a))
        if hit:
            reasons.append(f"contains:{'/'.join(hit)} breaks {a}({kind})")
        elif not known and not _verified(flags, a):
            if flags is not None and flag_item(a) and flags.get(flag_item(a)) is True:
                reasons.append(f"contains:{flag_item(a)}(flag) breaks {a}({kind})")
            elif kind in STRICT_KINDS:
                reasons.append(f"unverified:{a}({kind})")
    return reasons


def _verified(flags, avoided: str) -> bool:
    """True when the backend explicitly says the item is absent (flag False). A missing flag, "maybe" or True is not verification."""
    if flags is None:
        return False
    key = flag_item(avoided)
    return key is not None and flags.get(key) is False


def is_unknown(item: dict, avoided: str) -> bool:
    """The composition says nothing definite about this avoided item (no ingredient list, and no flag that is explicitly False)."""
    return item.get("ingredients") is None and not _verified(_flags(item), avoided)


def apply(items: list[dict], constraints: dict) -> tuple[list[dict], list[tuple[dict, list[str]]]]:
    kept, removed = [], []
    if constraints.get("block_all"):                      # defence in depth: the pipeline already asked "which food?" and returned needs_backend=false; a caller that searched anyway shows nothing
        return [], [(it, ["unverified:allergy_without_allergen"]) for it in items]
    for it in items:
        if not isinstance(it, dict):                       # a malformed candidate is never shown
            removed.append((it, ["unverified:malformed_candidate"]))
            continue
        why = check_item(it, constraints)
        if why:
            removed.append((it, why))
        else:
            soft = [a for a in constraints["avoid"] if is_unknown(it, a)]
            kept.append({**it, "unverified_for": soft} if soft else it)
    return kept, removed
