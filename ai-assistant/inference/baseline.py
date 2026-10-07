"""Keyword baseline: the dumbest possible understander, used (1) as the floor every model must beat and (2) so the Lab and the unit
tests can run without torch. It has no notion of negation, scope or context on purpose.

Same output shape as predict.build_output (only the fields the pipeline reads).
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common.constraints import extract_constraints, strip_accents  # noqa: E402

LEXICON = {
    "SPICY": r"\bcay\b", "VEGETARIAN": r"\bchay\b|\bvegan\b", "LIGHT_MEAL": r"\bnhe\b|thanh dam|de tieu", "HEALTHY": r"healthy|eat clean|giam can|lanh manh",
    "HIGH_PROTEIN": r"\bdam\b|\bgym\b|nhieu thit", "RICE": r"\bcom\b", "NOODLES": r"\bbun\b|\bpho\b|\bmi\b|\bmien\b|hu tieu", "BREAD_SNACK": r"banh mi|an vat|\bxoi\b",
    "SEAFOOD": r"hai san|\btom\b|\bmuc\b|\bca\b(?! phe)", "SOUP_WARM": r"\bcanh\b|chao|\bsup\b|do nong|\blau\b", "DESSERT": r"trang mieng|\bche\b|\bkem\b|do ngot|banh ngot",
    "DRINK": r"do uong|\btra\b|ca phe|\bnuoc\b|sinh to|\buong\b", "FILLING": r"\bno\b|an nhieu|phan to", "BUDGET": r"\bre\b|tiet kiem|gia sinh vien",
    "NEARBY": r"gan day|gan cho|quanh day|gan nha", "SURPRISE_ME": r"gi cung duoc|ban chon|tuy ban|chon dai|bat ky|bat ki|tui mu|mystery",
    "GENERAL_FOOD": r"\bdoi\b|an gi|muon an|co gi (ngon|an)|goi y|thich an",
}
AVOID = {"SPICY": r"\bcay\b", "SEAFOOD": r"hai san", "PEANUT": r"dau phong|lac\b", "EGG": r"\btrung\b", "DAIRY": r"\bsua\b", "BEEF": r"thit bo|\bbo\b", "PORK": r"thit heo|thit lon|heo\b",
         "CILANTRO": r"rau mui|ngo\b", "ONION_GARLIC": r"\bhanh\b|\btoi\b", "GLUTEN": r"gluten", "OILY": r"dau mo|nhieu dau", "SWEET": r"\bngot\b"}
HEALTH = {"STOMACH_SENSITIVITY": r"da day|day bung|tieu chay|bung khong on", "DIABETES_CONCERN": r"tieu duong|duong huyet", "HIGH_BLOOD_PRESSURE": r"huyet ap|cao huyet",
          "SICK_RECOVERING": r"\bom\b|cam cum|\bsot\b|moi om", "PREGNANCY": r"\bbau\b|mang thai", "ALLERGY": r"di ung"}
# "tối" (evening) and "tôi" (I) collide once accents are stripped, so evening words are matched on the accented text
MEALS = {"BREAKFAST": r"\bsáng\b|bữa sáng|ăn sáng", "LUNCH": r"\btrưa\b|bữa trưa", "DINNER": r"\btối\b|bữa tối|ăn tối", "LATE_NIGHT": r"khuya|đêm muộn|ăn đêm", "SNACK": r"ăn vặt|ăn xế"}
TIMES = {"NOW": r"bây giờ|ngay bây giờ|ngay lúc này", "TONIGHT": r"tối nay", "TOMORROW": r"ngày mai|sáng mai|\bmai\b", "WEEKEND": r"cuối tuần", "TODAY": r"hôm nay"}


def slot_hints(text: str) -> dict:
    """meal / time / price / location found by patterns only (no intent). Used when the model sees no food word in a follow-up."""
    raw = text.lower()
    out = {"intent": [], "meal_type": _hits(MEALS, raw), "time_context": next(iter(_hits(TIMES, raw)), None), "dietary_preferences": [], "avoid": [], "health_context": []}
    out.update(extract_constraints(text))
    return out


def _hits(table, t):
    return [k for k, p in table.items() if re.search(p, t)]


class KeywordBaseline:
    name = "keyword-baseline"

    def predict(self, text: str) -> dict:
        t = strip_accents(text)
        intents = [k for k in _hits(LEXICON, t) if k != "GENERAL_FOOD"] or (["GENERAL_FOOD"] if re.search(LEXICON["GENERAL_FOOD"], t) else [])
        unknown = not intents
        time = next(iter(_hits(TIMES, text.lower())), None)
        out = {"text": text, "intent": ["UNKNOWN"] if unknown else intents, "max_price": None, "location": None, "meal_type": [], "dietary_preferences": [],
               "avoid": [], "health_context": _hits(HEALTH, t), "time_context": None, "safety_flags": [], "caution_required": False,
               "confidence": {"unknown": 1.0 if unknown else 0.0, "top_intent": (intents or ["UNKNOWN"])[0], "top_intent_prob": 1.0}}
        if not unknown:
            out.update(extract_constraints(text))
            out["meal_type"] = _hits(MEALS, text.lower())
            out["avoid"] = []                                   # no negation handling: the baseline cannot know
            out["dietary_preferences"] = ["VEGETARIAN"] if "VEGETARIAN" in intents else []
            out["time_context"] = time
        out["caution_required"] = bool(out["health_context"])
        return out


def avoid_lexicon():
    return AVOID
