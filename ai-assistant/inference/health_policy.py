"""Health-context / food-safety policy: text + dialogue state -> relation (NONE / WARNING / AVOID / CONFLICT / UNCLEAR) and the fixed sentence.

    detect_groups(text)            health groups mentioned (dental, throat, stomach ...)            [lexicon]
    analyze(text, state, ops, ses) the whole policy for one food turn                              [lexicon + common/health.py tables]

Division of labour (docs/ai-architecture.md): the TABLES (what is related to what, the sentences) are in common/health.py; the WORDS (how a user says it) are
in inference/food_lexicon.py and here; the decision is `common.health.decide`. No model is involved: the v0.1 health head has no label for most groups.
Nothing in here diagnoses, advises or says that a food is good or bad for a condition. A group is only ever "related to a characteristic of the requested food".
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "inference"))

import food_lexicon as F  # noqa: E402
from common import health as H  # noqa: E402
from common.dialogue_state import apply_ops, new_state  # noqa: E402

# ---------------------------------------------------------------------------------------------- how a user says it
_AUX = r"(?:(?:đang|hơi|rất|bị|mình|tôi|em|vẫn|cứ|lại|cũng|còn|thì|đều) )*"
GROUP_PATTERNS: list[tuple[str, str]] = [
    ("DENTAL_DISCOMFORT", rf"(?:đau|nhức|sâu|ê buốt|sưng|viêm|lung lay) (?:răng|nướu|lợi)|\brăng\b {_AUX}(?:đau|nhức|sâu|ê buốt|nhạy cảm|lung lay|yếu|khó chịu|sưng)|(?:nhổ|trám|niềng|bọc|lấy cao) răng|răng khôn|đau nướu"),
    ("THROAT_DISCOMFORT", rf"(?:đau|rát|ngứa|sưng|viêm|khô|khàn|ê) (?:họng|cổ họng|amidan)|(?:họng|cổ họng) {_AUX}(?:đau|rát|ngứa|sưng|viêm|khô|khàn)|khản (?:tiếng|giọng)|mất (?:tiếng|giọng)|viêm (?:amidan|thanh quản)|\bho (?:khan|nhiều|dai dẳng)|bị ho\b|đang ho\b|nuốt (?:khó|đau)|rát cổ"),
    ("STOMACH_SENSITIVITY", rf"dạ dày|bao tử|trào ngược|đau bụng(?! kinh)|bụng {_AUX}(?:không ổn|đau|không khỏe|khó chịu|lạ|đầy)|đầy bụng|đầy hơi|tiêu chảy|tiêu hóa (?:kém|yếu|không tốt)|rối loạn tiêu hóa|ruột kích thích|viêm loét|buồn nôn|khó tiêu|táo bón|đi ngoài"),
    ("SPICY_SENSITIVITY", r"ăn cay (?:là|sẽ|thì|rất|hay) (?:khó chịu|bụng|xót|nổi|đau|nóng|quặn)|cứ ăn cay là|nhạy cảm (?:với )?(?:đồ )?(?:ăn )?cay|dễ bị (?:nóng|đau|xót)[^,.]{0,15}cay|cay là (?:khó chịu|xót)"),
    ("DIABETES_CONCERN", r"tiểu đường|đái tháo đường|đường huyết|đường trong máu"),
    ("HIGH_BLOOD_PRESSURE", r"huyết áp(?! thấp)|cao huyết áp|tăng huyết áp"),
    ("SICK_RECOVERING", r"(?:đang|mới|vừa|bị|hay) ốm|ốm (?:dậy|mấy|nặng)|\bốm\b|(?:đang|bị|vừa|mới) sốt(?! ruột)|sốt (?:cao|nhẹ)|(?:hết|khỏi) (?:sốt|ốm|cảm)|vừa khỏi|mới khỏi|bị cảm\b|cảm (?:cúm|lạnh)|hết cảm|sau cơn sốt|đang cảm|mới hết cảm"),
    ("PREGNANCY", r"mang thai|có bầu|đang bầu|bầu \d+ tháng|mẹ bầu|bà bầu|bầu bì|cho con bú|sau sinh|thai kỳ"),
    ("ALLERGY", r"dị ứng|cơ địa dị ứng"),
    ("NON_DIETARY_DISCOMFORT", r"(?:đau|nhức|mỏi|buốt|căng|sưng|bong gân|trật|gãy|vọp bẻ|đau mỏi) (?:đầu|lưng|vai|cổ(?! họng)|gáy|tay|chân|gối|khớp|mắt|tai|xương|eo|bắp chân|cổ tay|vai gáy|đầu gối)|nhức đầu|mất ngủ|căng thẳng|stress|đau bụng kinh|bụng kinh|mỏi (?:mắt|cả người|người)|nhức mỏi|choáng|chóng mặt|ù tai|tiêm phòng|đau mắt|đau xương khớp|bong gân|trật chân|vọp bẻ|đau mỏi"),
    ("GENERAL_HEALTH_CONTEXT", r"không (?:được )?khỏe|(?:hơi|đang|rất|khá) mệt|mệt (?:mỏi|quá)|kiệt sức|sức khỏe (?:yếu|kém|không tốt)|bệnh nền|bị bệnh|đang điều trị|điều trị bệnh|(?:bệnh|viêm|suy) (?:gan|thận|tim|phổi|xoang)|suy (?:thận|tim)|bệnh tim|\bgút\b|mỡ máu|men gan|hen suyễn|thiếu máu|mề đay|nổi mụn|lo lắng về sức khỏe|kháng sinh|vừa mổ|mới mổ|sau mổ|kiêng khem|khó chịu trong người|người (?:cứ )?khó chịu|viêm xoang|đau ngực"),
]
# words that are enough to name a group when the user WITHDRAWS it ("bỏ chuyện đau răng đi", "họng hết đau rồi")
LOOSE = [("DENTAL_DISCOMFORT", r"răng|nướu|lợi"), ("THROAT_DISCOMFORT", r"họng|amidan|khản|\bho\b"), ("STOMACH_SENSITIVITY", r"dạ dày|bao tử|bụng|tiêu hóa|trào ngược"),
         ("SPICY_SENSITIVITY", r"nhạy cảm"), ("DIABETES_CONCERN", r"tiểu đường|đường huyết"), ("HIGH_BLOOD_PRESSURE", r"huyết áp"), ("SICK_RECOVERING", r"ốm|sốt|cảm cúm|cảm lạnh|bị cảm|hết cảm"),
         ("PREGNANCY", r"thai|bầu"), ("ALLERGY", r"dị ứng"), ("NON_DIETARY_DISCOMFORT", r"đau đầu|nhức đầu|lưng|vai|gáy|mắt|chân|tay"), ("GENERAL_HEALTH_CONTEXT", r"sức khỏe|bệnh|mệt")]
REMOVE_CUE = r"(?:bỏ qua|bỏ|quên|khỏi cần|không cần|không nhắc|đừng nhắc|hết|khỏi|đỡ)\s+(?:rồi\s+)?(?:cái |chuyện |việc |yêu cầu |vụ |đi )*"
DIETS = [("VEGAN", r"thuần chay|\bvegan\b|không trứng sữa"), ("VEGETARIAN", r"ăn chay|chay trường|\bchay\b|đồ chay|món chay"), ("HALAL", r"\bhalal\b"), ("LOW_CARB", r"kiêng tinh bột|ít tinh bột|low carb")]
INTENT_ITEM = {"SPICY": "SPICY", "SEAFOOD": "SEAFOOD", "DESSERT": "SWEET"}


def detect_groups(text: str) -> list[str]:
    found = [g for g, p in GROUP_PATTERNS if F.search(p, text)]
    if "ALLERGY" in found and not F.allergy_affirmed(text):      # "Mình không bị dị ứng tôm" is not an allergy
        found.remove("ALLERGY")
    return found


def without_health(text: str) -> str:
    """The text with every health phrase cut out: "nhạy cảm với đồ cay" is a health statement, it does not ask for spicy food."""
    body, plain = F.prep(text)
    for _, p in GROUP_PATTERNS:
        body = F._compiled(p, plain).sub(" ", body)
    return body


def detect_diets(text: str) -> list[str]:
    clean, spans = F.split_negated(text)
    out = [d for d, p in DIETS if (F.search(p, text) if d == "LOW_CARB" else F.search(p, clean))]
    if "VEGAN" in out and "VEGETARIAN" in out:
        out.remove("VEGETARIAN")
    return out


# a dietary STATE ("tôi ăn chay", "mình theo halal") persists through RESET; a dietary REQUEST ("cho tôi món chay", "đồ chay") is a current constraint and does not
PERSISTENT_DIETS = [("VEGAN", r"(?<!món )(?<!đồ )(?<!cơm )(?:thuần chay|\bvegan\b)"), ("HALAL", r"(?<!món )(?<!đồ )(?<!quán )\bhalal\b"),
                    ("VEGETARIAN", r"(?:tôi|mình|em|anh|chị|con|nhà mình|bên mình)\s+(?:đang\s+|là người\s+)?(?:ăn chay|theo chay|chay trường)|người ăn chay|ăn chay trường|\bchay trường\b")]


def persistent_diets(text: str) -> list[str]:
    clean, _ = F.split_negated(text)
    return [d for d, p in PERSISTENT_DIETS if F.search(p, clean)]


def _removal_windows(text: str) -> list[str]:
    body, plain = F.prep(text)
    rx = F._compiled(REMOVE_CUE, plain)
    return [body[m.end(): m.end() + 40] for m in rx.finditer(body)]


def detect_removal(text: str, state: dict) -> dict:
    """What the user withdraws this turn: health groups / avoided items. 'bỏ chuyện đau răng đi', 'quên chuyện sức khỏe đi', 'hết dị ứng trứng rồi'."""
    out = {"groups": [], "items": []}
    body, plain = F.prep(text)
    for m in F._compiled(r"(?:không phải|chứ không phải|đâu phải)\s+(?:là\s+)?", plain).finditer(body):          # "họng đau chứ không phải răng"
        out["groups"] += [g for g, p in LOOSE if F.search(p, body[m.end(): m.end() + 14]) and g in state["health"] and g not in out["groups"]]
    for w in _removal_windows(text):
        hit = [g for g, p in LOOSE if F.search(p, w) and g in state["health"]]
        if F.search(r"sức khỏe|bệnh|chuyện đau|đau ốm", w) and not hit:
            hit = list(state["health"])
        out["groups"] += [g for g in hit if g not in out["groups"]]
        if F.search(r"không|tránh|kiêng|dị ứng|\bko\b", w):            # a bare "bỏ cay" drops a wish; only an explicit "không X" / "dị ứng X" is lifted
            out["items"] += [i for i in F.items_in(w) if i in state["avoid"] and i not in out["items"]]
    if "ALLERGY" in out["groups"] and not out["items"]:
        out["items"] = list(state["avoid"])
    return out


def names_allergen_only(text: str) -> bool:
    """A short answer that only names food items ("Tôm.", "hải sản và đậu phộng"): no request, no negation, no price. Used to read the answer to "bạn dị ứng với gì?"."""
    body, plain = F.prep(text)
    if len(body.split()) > 8 or F.search(F.REQUEST_CUE, text) or F.search(F.NEG_WORDS, text) or re.search(r"\d", body):
        return False
    return bool(F.items_in(text))


LIFT_RE = r"(?:không|chẳng|chưa|hết|khỏi)\s+(?:(?:còn|hề|bị)\s+)*dị ứng"


def allergy_lift_request(text: str, state: dict, persisted: dict) -> list[str]:
    """Confirmed allergies the message asks to drop ("tôi không còn dị ứng đậu phộng", "hết dị ứng rồi", "bỏ yêu cầu không tôm"). A saved allergy is never removed on the strength
    of one sentence: the caller asks for a confirmation first. `persisted` = {item: kind}; only kind `allergy` counts here."""
    allergies = sorted(i for i, k in persisted.items() if k == "allergy")
    if not allergies:
        return []
    clean, spans = F.split_negated(text)
    named = {i for s in spans if s["kind"] == "deny" for i in F.items_in(s["text"])}
    blanket = any(s["kind"] == "deny" and not F.items_in(s["text"]) for s in spans)
    removal = detect_removal(text, state)
    named |= set(removal["items"])
    if "ALLERGY" in removal["groups"] and not removal["items"]:
        blanket = True
    body, plain = F.prep(text)
    for m in F._compiled(LIFT_RE, plain).finditer(body):          # "không còn dị ứng đậu phộng" (the negation grammar stops at "còn")
        items = F.items_in(body[m.end(): m.end() + 40].split(",")[0])
        named |= set(items)
        blanket = blanket or not items
    hit = [i for i in allergies if i in named]
    return allergies if blanket else hit


def has_signal(text: str) -> bool:
    """True when the message carries a health / avoidance / diet statement (used to accept a request-less sentence as a food follow-up)."""
    clean, spans = F.split_negated(text)
    return bool(detect_groups(text) or [s for s in spans if not s["followed_by_nua"] and (F.items_in(s["text"]) or s["kind"] in ("allergy", "medical"))] or detect_diets(text))      # a negation counts only when it excludes a FOOD ("không trả lời" does not


def has_removal(text: str, state: dict) -> bool:
    r = detect_removal(text, state)
    return bool(r["groups"] or r["items"])


def has_food_mention(text: str) -> bool:
    """A food item or characteristic is asked for ("Cho mình vài chai bia", "Thêm chút ớt được không?")."""
    clean, _ = F.split_negated(text)
    asked = without_health(clean)
    return bool(F.items_in(asked) or F.traits_in(asked))


def items_of_state(state: dict) -> list[str]:
    out = [INTENT_ITEM[i] for i in state["intent"] if i in INTENT_ITEM]
    for f in state["food"]:
        out += F.items_in(f)
    return out


def analyze(text: str, state_before: dict, ops: list[str], session) -> dict:
    """The whole policy for ONE food turn.

    state_before  dialogue state before the turn      ops      the context manager's ops for this turn (health / diet ops are added, conflicting ops filtered here)
    session       object with .traits / .wanted (lists) that persist across turns; updated in place
    Returns {"ops", "relation", "policy", "groups", "warning", "warning_text", "avoid", "avoid_kinds", "diet", "conflicts", "traits", "wanted", "notes", "conflict_text"}.
    """
    ops = list(ops)
    notes: list[str] = []
    clean, spans = F.split_negated(text)
    if getattr(session, "conflict_pending", False):          # after a conflict the blocked item is gone unless the user asks for it again
        session.wanted, session.traits, session.conflict_pending = [], [], False
    reset = "reset" in ops
    st = state_before
    if reset:       # RESET clears the ordinary search; allergens, dietary restrictions and declared allergies are safety data and stay until the user lifts them in words (docs/ai-behavior-spec.md section 13.6)
        st = new_state()
        allergic = "ALLERGY" in state_before["health"]
        keep_diet = [d for d in state_before["diet"] if d in getattr(session, "persistent_diets", [])]
        st["diet"] = keep_diet
        ops += [f"+diet:{d}" for d in keep_diet]
        kept_avoid = getattr(session, "persistent_avoid", [])
        st["avoid"] = [a for a in state_before["avoid"] if a in H.SAFETY_AVOID or allergic or a in kept_avoid]      # allergens / restrictions stay; a taste preference ("không cay") is an ordinary constraint
        st["health"] = [g for g in state_before["health"] if g == "ALLERGY"]
        ops += [f"+avoid:{a}" for a in st["avoid"]] + [f"+health:{g}" for g in st["health"]]
        notes.append("reset kept safety constraints")

    # ---- health groups: add what is said, drop what is withdrawn
    removal = detect_removal(text, st)
    mentioned = [g for g in detect_groups(text) if g not in removal["groups"]]
    ops += [f"-health:{g}" for g in removal["groups"]] + [f"-avoid:{i}" for i in removal["items"]]
    ops += [f"+health:{g}" for g in mentioned if g not in st["health"]]
    if [g for g in mentioned if g not in H.UNCLEAR_GROUPS] and "GENERAL_HEALTH_CONTEXT" in st["health"] and re.search(r"\b(?:thôi|chỉ|chứ)\b", text.lower()):
        ops.append("-health:GENERAL_HEALTH_CONTEXT")           # "Mình bị đau dạ dày thôi." replaces the vague "không khỏe"
    ops += [f"+diet:{d}" for d in detect_diets(text) if d not in st["diet"]]
    if hasattr(session, "persistent_diets"):
        session.persistent_diets = sorted(set(session.persistent_diets) | set(persistent_diets(text)))
    cont = F._compiled(r"^\s*(?:với cả|thêm|và cả|cả|còn|với)\s+", F.prep(text)[1]).match(F.prep(text)[0])
    if cont and st["avoid"] and not re.search(r"muốn|tìm|cho", text.lower()):               # "Với cả cua ốc nữa." continues the list of avoided items
        ops += [f"+avoid:{i}" for i in F.items_in(text) if i not in st["avoid"]]
    for o in list(ops):                                  # widening replaces: "không ăn thịt bò" then "không ăn thịt luôn" -> MEAT, BEEF is redundant
        if o.startswith("+avoid:"):
            ops += [f"-avoid:{c}" for c, par in H.PARENT.items() if par == o[7:] and c in st["avoid"]]

    # ---- what the user asks for (affirmed text only) and the characteristics of it; both persist until the food changes
    asked = "" if (cont and st["avoid"]) else without_health(clean)      # what is asked for = the affirmed text minus the health phrases
    new_items, new_traits = F.items_in(asked), F.traits_in(asked)
    # the food "changes" only when the TEXT says so (a dish, a removal, "đổi sang ..."): an intent the understander adds on its own ("nhé" -> LIGHT_MEAL) must not wipe the traits
    new_avoid_items = {o[7:] for o in ops if o.startswith("+avoid:")}
    own_removals = [o for o in ops if o.startswith(("-intent:", "-food:")) and not (o.startswith("-intent:") and INTENT_ITEM.get(o[8:]) in new_avoid_items)]      # the intent dropped BECAUSE of a new avoidance is not a change of food
    food_change = bool(own_removals) or any(o.startswith("+food:") for o in ops) or (bool(re.search(r"\b(?:đổi|chuyển|thay|thôi|quay lại)\b", text.lower())) and any(o.startswith(("+intent:", "-intent:")) for o in ops))
    if reset:
        session.traits, session.wanted = [], []
    if new_traits:
        session.traits = new_traits
    elif food_change:
        session.traits = []
    if new_items:
        session.wanted = new_items
    elif food_change:
        session.wanted = []
    kept = [s for s in spans if not s["followed_by_nua"] and s["kind"] not in ("remove", "deny")]
    deny_blanket = any(s["kind"] == "deny" and not F.items_in(s["text"]) for s in spans)

    # an item named only to be excluded is not a wish: "tôi dị ứng tôm" must not leave a SEAFOOD intent behind (unless the text also asks for it: "dị ứng tôm, tìm hải sản")
    for o in list(ops):
        it = INTENT_ITEM.get(o[8:]) if o.startswith("+intent:") else None
        if it and it not in new_items and any(it == a or it in H.ancestors(a) for a in new_avoid_items):
            ops.remove(o)
            notes.append(f"{o} dropped: the item is only avoided")

    # ---- avoidances after this turn (state + ops) and their kind
    ops = list(dict.fromkeys(ops))
    after = apply_ops(st, ops, strict=False)
    if hasattr(session, "persistent_diets"):
        session.persistent_diets = [d for d in session.persistent_diets if d in after["diet"]]      # a lifted diet is no longer persistent
    avoid_eff = sorted(set(after["avoid"]) | set(H.implied_avoid(after["diet"])))
    kinds = {i: s["kind"] for s in kept for i in F.items_in(s["text"])}
    for d in after["diet"]:
        for i in H.implied_avoid([d]):
            kinds.setdefault(i, "restriction")
    # an allergy with NO named allergen: declared now or earlier ("Mình dị ứng, cho tôi tôm"), nothing in the state says what the allergen is -> the caller must ASK before any search
    named = {i for s in kept if s["kind"] == "allergy" for i in F.items_in(s["text"])} | (set(getattr(session, "persistent_avoid", [])) & set(after["avoid"]))
    allergy_unnamed = "ALLERGY" in after["health"] and not named
    if allergy_unnamed and deny_blanket and not F.allergy_affirmed(text):      # "Mình không dị ứng gì cả" while the allergen was never named: nothing to ask any more
        after = apply_ops(after, ["-health:ALLERGY"], strict=False)
        ops.append("-health:ALLERGY")
        allergy_unnamed = False
    avoid_unnamed = "medical" if any(s["kind"] in ("medical", "allergy") and not F.items_in(s["text"]) and not allergy_unnamed for s in kept) else None      # "Dược sĩ khuyên tôi không ăn món này": which food?
    prev_persist = set(getattr(session, "persistent_avoid", []))
    pk = dict(getattr(session, "persistent_kinds", {}) or {})      # the kind each persisted item was stored with (allergy / medical)
    for i in after["avoid"]:                                   # an avoidance kept from an earlier turn (or by RESET) keeps its kind: allergy when the state holds a NAMED allergy,
        allergic = "ALLERGY" in after["health"] and not allergy_unnamed      # medical for a persisted item otherwise (persistent_avoid only ever holds allergy / medical items): both stay binding
        kinds.setdefault(i, pk.get(i) or ("allergy" if allergic else "medical" if i in prev_persist else "avoid"))
    if hasattr(session, "persistent_avoid"):                    # allergy / medical items travel with the session: RESET keeps them, only the user's own words lift them
        keep = {i for i in session.persistent_avoid if i in after["avoid"]} | {i for i, k in kinds.items() if k in ("allergy", "medical") and i in after["avoid"]}
        session.persistent_avoid = sorted(keep)
        if hasattr(session, "persistent_kinds"):
            session.persistent_kinds = {i: (kinds.get(i) if kinds.get(i) in ("allergy", "medical") else pk.get(i, "medical")) for i in keep}
    wanted = sorted(set(session.wanted) | set(items_of_state(after)) | (set(session.traits) & F.TRAIT_ITEMS))
    d = H.decide(after["health"], session.traits, avoid_eff, wanted, after["diet"])

    # ---- conflict: keep the constraint (never silently drop a safety constraint), do not search the blocked item
    if d["relation"] == "CONFLICT":
        blocked = {w for w, a in d["conflicts"]}
        blocked |= {anc for b in list(blocked) for anc in H.ancestors(b)}      # wanting shrimp must not leave a generic SEAFOOD intent behind
        final = []
        for o in ops:
            if (o.startswith("+intent:") and INTENT_ITEM.get(o[8:]) in blocked) or (o.startswith("+food:") and set(F.items_in(o[6:])) & blocked):
                notes.append(f"blocked {o}")
                continue
            final.append(o)
        final += [f"-intent:{i}" for i in st["intent"] if INTENT_ITEM.get(i) in blocked and f"-intent:{i}" not in final]
        final += [f"-food:{f}" for f in st["food"] if set(F.items_in(f)) & blocked and f"-food:{f}" not in final]
        ops = final
        after = apply_ops(st, ops, strict=False)
    if d["relation"] == "CONFLICT":
        session.conflict_pending = True
    warning_text = H.render_warning(d["warning_groups"]) if d["warning"] else None
    return {"ops": ops, "relation": d["relation"], "policy": d["policy"], "groups": list(after["health"]), "warning": bool(warning_text), "warning_text": warning_text,
            "warning_groups": d["warning_groups"], "avoid": avoid_eff, "avoid_kinds": {k: v for k, v in kinds.items() if k in avoid_eff}, "diet": list(after["diet"]),
            "conflicts": d["conflicts"], "traits": list(session.traits), "wanted": wanted, "notes": notes, "allergy_unnamed": allergy_unnamed, "avoid_unnamed": bool(avoid_unnamed),
            "conflict_text": H.render_conflict([w for w, a in d["conflicts"]], [a for w, a in d["conflicts"]], kinds, after["diet"]) if d["conflicts"] else None}
