"""Health-context / food-safety taxonomy and policy TABLES (pure data + tiny helpers, no ML, no regex).

The brief: EcoBite AI is a food search assistant, not a medical chatbot. This module says only
  * which health groups exist,
  * which characteristic of the REQUESTED FOOD a group is *related to* (relevance, not advice),
  * the relation of one food turn: NONE / WARNING / AVOID / CONFLICT / UNCLEAR,
  * the fixed sentences. There is no per-disease text and no claim that a food is good, bad, forbidden or curative.

Anything not in RELEVANCE is NONE or UNCLEAR - never WARNING. The table is a PROPOSAL that the team must approve
(reports/health-context-audit.md section 5). Extraction of these concepts from text lives in inference/health_policy.py.
"""

from __future__ import annotations

from . import labels as L
from . import labels_v02 as V

# ---------------------------------------------------------------------------------------------- relation
RELATIONS = ["NONE", "WARNING", "AVOID", "CONFLICT", "UNCLEAR"]
PRIORITY = ["CONFLICT", "AVOID", "WARNING", "UNCLEAR", "NONE"]          # first match wins
POLICY = {                                                              # what the caller must do (the "expected_policy" of the tests)
    "NONE": "recommend_no_health_text",
    "WARNING": "recommend_then_append_template",
    "AVOID": "filter_hard_constraint",
    "CONFLICT": "clarify_keep_constraint",
    "UNCLEAR": "recommend_no_health_text_flag",
}

# ---------------------------------------------------------------------------------------------- health groups
GROUPS = L.HEALTH_CONTEXT + V.HEALTH_NEW          # v0.1 labels are reused (STOMACH_SENSITIVITY = the digestive group), five are new
TRAITS = ["SPICY", "SOFT_LIGHT", "HARD_CRUNCHY", "SWEET", "COLD", "HOT_TEMP", "OILY", "SALTY", "SOUR", "RAW"]

RELEVANCE: dict[str, list[str]] = {
    "STOMACH_SENSITIVITY": ["SPICY", "OILY", "SOUR", "COLD", "SOFT_LIGHT", "RAW"],
    "DENTAL_DISCOMFORT": ["HARD_CRUNCHY", "SWEET", "COLD", "HOT_TEMP", "SOFT_LIGHT"],
    "THROAT_DISCOMFORT": ["SPICY", "COLD", "HOT_TEMP", "HARD_CRUNCHY", "SOFT_LIGHT"],
    "SPICY_SENSITIVITY": ["SPICY"],
    "DIABETES_CONCERN": ["SWEET"],
    "HIGH_BLOOD_PRESSURE": ["SALTY"],
    "SICK_RECOVERING": ["SOFT_LIGHT", "SPICY", "OILY", "COLD"],
}
# groups with no entry above:  PREGNANCY -> UNCLEAR (the sentence "Vì bạn đang bị ..." does not fit and no policy is agreed) · ALLERGY -> AVOID (through the allergen) · NON_DIETARY_DISCOMFORT -> NONE · GENERAL_HEALTH_CONTEXT -> UNCLEAR
UNRELATED_GROUPS = ["NON_DIETARY_DISCOMFORT"]
UNCLEAR_GROUPS = ["GENERAL_HEALTH_CONTEXT"]
NO_SENTENCE_GROUPS = ["PREGNANCY", "GENERAL_HEALTH_CONTEXT", "NON_DIETARY_DISCOMFORT", "ALLERGY"]   # the template "Vì bạn đang bị ..." does not fit them

# name shown inside the fixed template; one fixed phrase per group (never per disease, never advice)
DISPLAY = {
    "STOMACH_SENSITIVITY": "vấn đề về tiêu hóa", "DENTAL_DISCOMFORT": "đau răng", "THROAT_DISCOMFORT": "đau họng", "SPICY_SENSITIVITY": "nhạy cảm với đồ cay",
    "DIABETES_CONCERN": "tiểu đường", "HIGH_BLOOD_PRESSURE": "huyết áp cao", "SICK_RECOVERING": "ốm",
}

# ---------------------------------------------------------------------------------------------- avoid items
# allergens and dietary restrictions: a RESET never forgets them. Taste avoidances (spicy, onion, sweet ...) are ordinary request constraints and are cleared - unless the user also declared an allergy ("dị ứng hành")
SAFETY_AVOID = {"SHRIMP", "SHELLFISH", "FISH", "SEAFOOD", "PEANUT", "TREE_NUT", "EGG", "DAIRY", "SOY", "GLUTEN", "ALCOHOL", "BEEF", "PORK", "CHICKEN", "MEAT"}
PARENT = {"SHRIMP": "SEAFOOD", "SHELLFISH": "SEAFOOD", "FISH": "SEAFOOD", "BEEF": "MEAT", "PORK": "MEAT", "CHICKEN": "MEAT"}
ITEM_DISPLAY = {
    "SEAFOOD": "hải sản", "SHRIMP": "tôm", "SHELLFISH": "cua ốc sò", "FISH": "cá", "MEAT": "thịt", "BEEF": "thịt bò", "PORK": "thịt heo", "CHICKEN": "gà",
    "PEANUT": "đậu phộng", "EGG": "trứng", "DAIRY": "sữa", "GLUTEN": "gluten", "SOY": "đậu nành", "TREE_NUT": "các loại hạt", "ALCOHOL": "rượu bia",
    "SPICY": "đồ cay", "SWEET": "đồ ngọt", "OILY": "đồ nhiều dầu mỡ", "SALTY": "đồ mặn", "SOUR": "đồ chua", "COLD": "đồ lạnh", "RAW": "đồ sống",
    "HARD_CRUNCHY": "đồ cứng giòn", "ONION_GARLIC": "hành tỏi", "CILANTRO": "rau mùi",
}
AVOID_KINDS = ["allergy", "medical", "avoid", "restriction"]       # allergy = "dị ứng"; medical = a prohibition from a doctor / dietitian ("bác sĩ cấm"), as binding as an allergy; avoid = "không ăn / tránh / không muốn"; restriction = diet ("ăn chay", "kiêng ...")
DIET_IMPLIES = {"VEGETARIAN": ["MEAT", "SEAFOOD"], "VEGAN": ["MEAT", "SEAFOOD", "DAIRY", "EGG"], "HALAL": ["PORK", "ALCOHOL"], "LOW_SUGAR": ["SWEET"], "LOW_OIL": ["OILY"]}

# ---------------------------------------------------------------------------------------------- the only sentences
TEMPLATES = {
    # the two sentences approved for conflicts (allergy -> alternative, diet -> clarification); CONFLICT stays as the generic fallback for a plain "không ăn X"
    "CONFLICT_ALLERGY": "Mình hiểu bạn thích {wanted}, nhưng bạn cho biết mình bị dị ứng {avoided}. Vì lý do an toàn, mình sẽ không gợi ý các món có {avoided}. Mình có thể tìm lựa chọn khác cho bạn nhé?",
    "CONFLICT_DIET": "Mình thấy bạn đang muốn ăn {wanted}, nhưng bạn cũng cho biết mình {diet}. Bạn muốn mình ưu tiên {diet_dish} hay thay đổi yêu cầu này?",
    "WARNING": "Vì bạn đang bị {health_context}, bạn có thể cân nhắc những món mình vừa gửi bên trên nhé.",
    "CONFLICT": "Bạn vừa muốn {wanted} nhưng cũng không ăn được {avoided}. Mình sẽ giữ yêu cầu tránh {avoided} và chưa tìm {wanted}. Bạn muốn đổi sang món khác không?",
}


def ancestors(item: str) -> list[str]:
    out = []
    while item in PARENT:
        item = PARENT[item]
        out.append(item)
    return out


def violates(wanted: str, avoided: str) -> bool:
    """Wanting `wanted` contradicts avoiding `avoided` when they are the same item or `avoided` is an ancestor of `wanted`.
    Wanting a PARENT (SEAFOOD) while avoiding a child (SHRIMP) is a narrowing, not a conflict."""
    return wanted == avoided or avoided in ancestors(wanted)


def implied_avoid(diets: list[str]) -> list[str]:
    out: list[str] = []
    for d in diets:
        for a in DIET_IMPLIES.get(d, []):
            if a not in out:
                out.append(a)
    return out


def display_list(items: list[str], table: dict[str, str]) -> str:
    names = [table[i] for i in items if i in table]
    return names[0] if len(names) == 1 else (", ".join(names[:-1]) + " và " + names[-1]) if names else ""


def render_warning(groups: list[str]) -> str | None:
    """The fixed WARNING sentence for the *related* groups, or None when there is no group that fits the sentence."""
    shown = [DISPLAY[g] for g in groups if g in DISPLAY]
    if not shown:
        return None
    return TEMPLATES["WARNING"].format(health_context=" và ".join(dict.fromkeys(shown)))


DIET_PHRASE = {"VEGETARIAN": ("ăn chay", "món chay"), "VEGAN": ("ăn thuần chay", "món thuần chay"), "HALAL": ("ăn halal", "món halal")}


def render_conflict(wanted: list[str], avoided: list[str], kinds: dict | None = None, diets: list[str] = ()) -> str:
    """allergy -> the approved allergy sentence; a diet -> the approved diet sentence; anything else (a plain \"không ăn X\") -> the generic one."""
    kinds = kinds or {}
    w = display_list(wanted, ITEM_DISPLAY) or "món đó"
    a = display_list(avoided, ITEM_DISPLAY) or "thành phần đó"
    diet = next((d for d in diets if d in DIET_PHRASE), None)
    if diet and any(kinds.get(x) == "restriction" for x in avoided):
        return TEMPLATES["CONFLICT_DIET"].format(wanted=w, diet=DIET_PHRASE[diet][0], diet_dish=DIET_PHRASE[diet][1])
    if any(kinds.get(x) == "allergy" for x in avoided):
        return TEMPLATES["CONFLICT_ALLERGY"].format(wanted=w, avoided=a)
    return TEMPLATES["CONFLICT"].format(wanted=display_list(wanted, ITEM_DISPLAY) or "món đó", avoided=display_list(avoided, ITEM_DISPLAY) or "thành phần đó")


def relevant_groups(groups: list[str], traits: list[str]) -> list[str]:
    """Groups whose relevance row shares a trait with the requested food."""
    return [g for g in groups if set(RELEVANCE.get(g, [])) & set(traits)]


def decide(groups: list[str], traits: list[str], avoids: list[str], wanted_items: list[str], diets: list[str] = ()) -> dict:
    """Relation of one food turn from the four facts the dialogue holds. Pure; this is the SPEC the dataset labels are checked against.

    groups        health groups in the state          traits        characteristics of the requested food
    avoids        hard-avoid items (allergy / avoid / restriction, diet-implied included)   diets  any diet label (VEGETARIAN, LOW_CARB ...): a restriction, hence AVOID
    wanted_items  items the user wants (SHRIMP, SPICY, CHICKEN ...)
    """
    conflicts = sorted({(w, a) for w in wanted_items for a in avoids if violates(w, a)})
    related = relevant_groups(groups, traits)
    if conflicts:
        rel = "CONFLICT"
    elif avoids or diets:
        rel = "AVOID"
    elif related:
        rel = "WARNING"
    elif any(g in UNCLEAR_GROUPS or g == "PREGNANCY" or g == "ALLERGY" for g in groups):      # allergy with no allergen named = unclear
        rel = "UNCLEAR"
    else:
        rel = "NONE"
    return {"relation": rel, "policy": POLICY[rel], "warning_groups": related, "conflicts": [list(c) for c in conflicts],
            "warning": bool(related) and rel in ("WARNING", "AVOID")}
