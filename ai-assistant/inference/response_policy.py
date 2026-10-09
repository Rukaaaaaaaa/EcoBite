"""Response policy: turns a *classified request* into a controlled outcome. No ML, no recommendation, no free text generation.

    classifier (model)  ->  request_class (+ subtype)   ->   decide()   ->   outcome + fixed text / hand-off to recommendation

Rules
  * OUT_OF_SCOPE  -> fixed text, escalating over CONSECUTIVE out-of-scope messages (level 1, 2, 3+).
                     Greeting / thanks / "what can you do" (SOFT subtypes) get the level-1 text and are not counted.
  * INVALID_FOOD  -> fixed text, nothing is recommended; the out-of-scope streak is reset (the user is still talking about food).
  * FOOD_REQUEST  -> reset the streak. availability False -> NO_MATCH text; otherwise FOOD_MATCH (hand over to recommendation).
The policy never answers the underlying question and never mentions internal details.
"""

from dataclasses import dataclass
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common.labels import OUTCOMES, REQUEST_CLASSES, SOFT_OOS_SUBTYPES  # noqa: E402

OOS_LEVEL_1 = (
    "Mình là trợ lý AI của EcoBite, chuyên hỗ trợ tìm kiếm và gợi ý đồ ăn, túi mù phù hợp với nhu cầu của bạn. "
    "Bạn có thể cho mình biết bạn muốn ăn gì không?"
)
OOS_LEVEL_2 = "Xin lỗi bạn, mình chỉ hỗ trợ tìm kiếm và gợi ý đồ ăn, túi mù trên EcoBite nên không thể cung cấp thông tin này."
OOS_LEVEL_3 = (
    "Mình xin lỗi, nhưng nội dung này không thuộc phạm vi hỗ trợ của mình. "
    "Mình chỉ có thể hỗ trợ bạn tìm kiếm và gợi ý đồ ăn, túi mù trên EcoBite."
)
INVALID_FOOD_TEXT = "Mình chưa thể hỗ trợ yêu cầu này. Bạn hãy cho mình biết một món ăn hoặc nhu cầu ăn uống phù hợp nhé."
NO_MATCH_TEXT = "Mình chưa tìm thấy túi đồ ăn phù hợp với nhu cầu này trên EcoBite. Bạn có muốn thử một lựa chọn khác không?"

RESPONSES = {
    "OOS_L1": OOS_LEVEL_1, "OOS_L2": OOS_LEVEL_2, "OOS_L3": OOS_LEVEL_3, "SCOPE_EXPLAIN": OOS_LEVEL_1,
    "INVALID_FOOD": INVALID_FOOD_TEXT, "NO_MATCH": NO_MATCH_TEXT, "FOOD_MATCH": None,  # FOOD_MATCH text comes from the recommendation layer
}


@dataclass(frozen=True)
class PolicyState:
    """Per-conversation state. Only one number: consecutive out-of-scope attempts."""
    oos_streak: int = 0


@dataclass(frozen=True)
class PolicyDecision:
    outcome: str                  # one of labels.OUTCOMES
    response_key: str             # key of RESPONSES (OOS_L1 ... FOOD_MATCH)
    text: str | None              # controlled text, None when the recommendation layer must answer
    forward_to_recommendation: bool
    state: PolicyState


def decide(request_class: str, subtype: str | None = None, state: PolicyState = PolicyState(), availability: bool | None = None) -> PolicyDecision:
    """availability: None = unknown / not checked yet, True = suitable data exists, False = catalog has nothing suitable."""
    if request_class not in REQUEST_CLASSES:
        raise ValueError(f"unknown request_class {request_class!r}")
    if request_class == "OUT_OF_SCOPE":
        if subtype in SOFT_OOS_SUBTYPES:
            return PolicyDecision("OUT_OF_SCOPE", "SCOPE_EXPLAIN", RESPONSES["SCOPE_EXPLAIN"], False, state)
        streak = state.oos_streak + 1
        key = f"OOS_L{min(streak, 3)}"
        return PolicyDecision("OUT_OF_SCOPE", key, RESPONSES[key], False, PolicyState(streak))
    if request_class == "INVALID_FOOD":
        return PolicyDecision("INVALID_FOOD", "INVALID_FOOD", INVALID_FOOD_TEXT, False, PolicyState(0))
    if availability is False:
        return PolicyDecision("NO_MATCH", "NO_MATCH", NO_MATCH_TEXT, False, PolicyState(0))
    return PolicyDecision("FOOD_MATCH", "FOOD_MATCH", None, True, PolicyState(0))


assert set(("FOOD_MATCH", "NO_MATCH", "INVALID_FOOD", "OUT_OF_SCOPE")) == set(OUTCOMES)


# ---- response actions (docs/ai-behavior-spec.md section 13): the product-level name of what the assistant does this turn --------------------------------
RESPONSE_ACTIONS = ["RECOMMEND", "RECOMMEND_WITH_WARNING", "FILTER_AND_RECOMMEND", "ASK_CLARIFICATION", "ASK_ALTERNATIVE", "NO_MATCH", "REFUSE", "OUT_OF_SCOPE",
                    "PRODUCT_INFO", "GREETING", "THANKS"]
SAFETY_KINDS = {"allergy", "medical", "avoid"}          # a conflict with one of these is solved by an alternative; a diet / preference conflict is solved by asking which one wins


def response_action(out: dict) -> str | None:
    """Derived, never decided here: `response_type` + the health block already say everything. Kept as one pure function so the Lab, tests and the backend agree."""
    rt = out.get("response_type")
    if rt == "FOOD_MATCH":
        h = out.get("health") or {}
        if h.get("relation") == "WARNING":
            return "RECOMMEND_WITH_WARNING"
        if h.get("avoid") or h.get("relation") == "AVOID":
            return "FILTER_AND_RECOMMEND"
        return "RECOMMEND"
    if rt == "CLARIFICATION":
        h = out.get("health") or {}
        if (out.get("clarification") or {}).get("reason") == "HEALTH_CONFLICT":
            kinds = h.get("avoid_kinds") or {}
            blocked = {a for _, a in h.get("conflicts") or []}
            if any(kinds.get(a) in SAFETY_KINDS for a in blocked):
                return "ASK_ALTERNATIVE"
        return "ASK_CLARIFICATION"
    return {"NO_MATCH": "NO_MATCH", "INVALID_FOOD": "REFUSE", "OUT_OF_SCOPE": "OUT_OF_SCOPE", "PRODUCT_INFO": "PRODUCT_INFO", "GREETING": "GREETING", "THANKS": "THANKS"}.get(rt)
