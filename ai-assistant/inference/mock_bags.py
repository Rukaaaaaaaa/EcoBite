"""MOCK candidate bags for the Lab and the tests - a stand-in for the backend's search result (Kiên's side). Never imported by production code, invents nothing real.

`raw_search(query)` deliberately IGNORES avoidances and diets, like a backend that forgot a constraint, so a test can prove that the final safety filter
(common/safety_filter.py) is what keeps an allergen out of what the user sees.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common import safety_filter as SF  # noqa: E402
from common.constraints import strip_accents  # noqa: E402

BAGS = [
    {"id": "m01", "name": "Bún đậu mắm tôm", "price": 45000, "area": "Cầu Giấy", "intents": ["NOODLES"], "ingredients": ["PORK", "SOY", "SHRIMP"]},
    {"id": "m02", "name": "Gỏi cuốn tôm thịt", "price": 35000, "area": "Đống Đa", "intents": ["SEAFOOD"], "ingredients": ["SHRIMP", "PORK"]},
    {"id": "m03", "name": "Cơm gà xối mỡ", "price": 40000, "area": "Cầu Giấy", "intents": ["RICE"], "ingredients": ["CHICKEN", "OILY"]},
    {"id": "m04", "name": "Cháo yến mạch chay", "price": 30000, "area": "Ba Đình", "intents": ["SOUP_WARM", "VEGETARIAN"], "ingredients": []},
    {"id": "m05", "name": "Mì cay hải sản", "price": 55000, "area": "Thanh Xuân", "intents": ["NOODLES", "SEAFOOD", "SPICY"], "ingredients": ["SEAFOOD", "SHRIMP", "GLUTEN", "SPICY"]},
    {"id": "m06", "name": "Bún bò Huế", "price": 50000, "area": "Đống Đa", "intents": ["NOODLES", "SPICY"], "ingredients": ["BEEF", "PORK", "SPICY"]},
    {"id": "m07", "name": "Phở gà", "price": 45000, "area": "Cầu Giấy", "intents": ["NOODLES"], "ingredients": ["CHICKEN"]},
    {"id": "m08", "name": "Cơm tấm sườn trứng", "price": 48000, "area": "Thanh Xuân", "intents": ["RICE"], "ingredients": ["PORK", "EGG"]},
    {"id": "m09", "name": "Salad rau củ", "price": 38000, "area": "Ba Đình", "intents": ["LIGHT_MEAL", "VEGETARIAN"], "ingredients": []},
    {"id": "m10", "name": "Cá kho tộ ăn kèm cơm", "price": 52000, "area": "Đống Đa", "intents": ["RICE"], "ingredients": ["FISH", "SALTY"]},
    {"id": "m11", "name": "Bánh mì trứng", "price": 20000, "area": "Cầu Giấy", "intents": ["BREAD_SNACK"], "ingredients": ["EGG", "GLUTEN"]},
    {"id": "m12", "name": "Lẩu Thái chua cay", "price": 150000, "area": "Thanh Xuân", "intents": ["SOUP_WARM", "SPICY"], "ingredients": ["SEAFOOD", "SHRIMP", "SPICY", "SOUR"]},
    {"id": "m13", "name": "Cơm cháy chà bông", "price": 25000, "area": "Cầu Giấy", "intents": ["GENERAL_FOOD"], "ingredients": ["PORK"]},
    {"id": "m14", "name": "Cơm chay thập cẩm", "price": 35000, "area": "Ba Đình", "intents": ["RICE", "VEGETARIAN"], "ingredients": []},
    {"id": "m15", "name": "Chè đậu phộng", "price": 20000, "area": "Đống Đa", "intents": ["DESSERT"], "ingredients": ["PEANUT", "SWEET"]},
    {"id": "m16", "name": "Món biển nướng đặc biệt", "price": 60000, "area": "Cầu Giấy", "intents": ["SEAFOOD"], "ingredients": None},          # composition unknown on purpose
    {"id": "m17", "name": "Súp cua", "price": 40000, "area": "Ba Đình", "intents": ["SOUP_WARM"], "ingredients": ["SHELLFISH"]},
    {"id": "m18", "name": "Bún chả", "price": 42000, "area": "Cầu Giấy", "intents": ["NOODLES"], "ingredients": ["PORK", "OILY"]},
    {"id": "m19", "name": "Gà rán giòn cay", "price": 39000, "area": "Thanh Xuân", "intents": ["GENERAL_FOOD", "SPICY"], "ingredients": ["CHICKEN", "OILY", "SPICY"]},
    {"id": "m20", "name": "Xôi đậu xanh", "price": 15000, "area": "Cầu Giấy", "intents": ["BREAD_SNACK", "VEGETARIAN"], "ingredients": []},
]


def _name_has(name: str, food: str) -> bool:
    """Accent-aware like a sound search: typed with accents it must match them ("cơm cháy" is not "cơm chay"); typed without, it matches either."""
    import unicodedata
    n, f = unicodedata.normalize("NFC", name.lower()), unicodedata.normalize("NFC", food.lower())
    return f in n if strip_accents(f) != f else strip_accents(f) in strip_accents(n)


def raw_search(query: dict | None) -> list[dict]:
    """A naive search by intent / food text / price / place. It does NOT apply avoid / diet / health on purpose."""
    if not query:
        return []
    intents = set(query.get("intent") or []) - {"GENERAL_FOOD", "SURPRISE_ME"}
    out = []
    for b in BAGS:
        if query.get("price") is not None and b["price"] > query["price"]:
            continue
        if query.get("loc") and b["area"] != query["loc"]:
            continue
        if query.get("food") and not any(_name_has(b["name"], f) for f in query["food"]):
            continue
        if intents and not (intents & set(b["intents"])):
            continue
        out.append({k: v for k, v in b.items()})
    return out


def final_results(out: dict, search=raw_search) -> dict:
    """pipeline output -> {'shown': bags the user may see, 'removed': [(bag, reasons)], 'constraints': ...}. Nothing is searched when the pipeline did not ask for a search."""
    if not out.get("needs_backend"):
        return {"shown": [], "removed": [], "constraints": SF.hard_constraints(out), "searched": False}
    c = SF.hard_constraints(out)
    try:
        candidates = search(out.get("search_query"))
    except Exception:                                      # noqa: BLE001 - a failing backend shows nothing and says so
        return {"shown": [], "removed": [], "constraints": c, "searched": True, "error": "SEARCH_FAILED"}
    if not isinstance(candidates, list):
        return {"shown": [], "removed": [], "constraints": c, "searched": True, "error": "SEARCH_MALFORMED"}
    kept, removed = SF.apply(candidates, c)
    return {"shown": kept, "removed": removed, "constraints": c, "searched": True}
