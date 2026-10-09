"""Context state manager: one user message + the current dialogue state -> state operations.

    derive(text, understanding, state, results_shown) -> {"operation", "ops", "reference", "dangling", "notes"}

`ops` use the grammar of common/dialogue_state.py (+k:V  -k:V  k:V  k:-  reset), so the result is applied with apply_ops and replayed
against the 136 hand-written conversations (evaluation/run_eval.py). `operation` is the headline for humans:

    ADD · REMOVE · CHANGE · KEEP · RESET · REFERENCE · UNCLEAR · NONE (message does not touch the food state)

This is a RULE-BASED PROTOTYPE written for the Lab. It is not a trained component and its accuracy is whatever evaluation/run_eval.py says.
It never reads tests/blind. Only the model's own outputs (intent / avoid / ...) are used for semantics; this module adds negation, removal,
reset, reference and scalar-change rules around them. Policy decisions it implements (see docs/ai-behavior-spec.md section 7):
  * "không X nữa" removes X from the request (it does NOT turn into "avoid X");
  * "không X" with no "nữa" adds an avoidance; if X is currently WANTED it is a CHANGE (want -> avoid);
  * a reference ("quán thứ hai", "cái rẻ hơn") is valid only if results were shown, otherwise it is reported as dangling;
  * an out-of-scope or invalid turn never changes the state (the pipeline does not call this module for them).
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common import labels_v02 as V  # noqa: E402
from common.constraints import strip_accents  # noqa: E402
from common.dialogue_state import VOCAB, new_state  # noqa: E402

NEG = r"(?:khong|ko|k|dung|tranh|chang|cha|kieng|khoi|ngan|bot)"
FILL = r"(?:\s+(?:an|duoc|lay|co|dung|muon|can|thich|qua|mon|do|nhieu))*"

# keyword -> (intents dropped when negated, avoid label)
AVOID_LEX = {
    r"cay": (["SPICY"], "SPICY"), r"hai san|tom\b|cua\b|ca\b(?! phe)": (["SEAFOOD"], "SEAFOOD"), r"ngot": (["DESSERT"], "SWEET"),
    r"hanh|toi\b": ([], "ONION_GARLIC"), r"rau mui|ngo\b": ([], "CILANTRO"), r"dau phong|lac\b": ([], "PEANUT"), r"thit bo|\bbo\b": ([], "BEEF"),
    r"thit heo|thit lon|\bheo\b": ([], "PORK"), r"thit\b": (["HIGH_PROTEIN"], "MEAT"), r"trung\b": ([], "EGG"), r"\bsua\b": ([], "DAIRY"), r"gluten": ([], "GLUTEN"),
    r"dau mo|nhieu dau": ([], "OILY"),
}
ALLERGY = r"di ung (voi )?"
RESET_RE = (r"bo het (yeu cau|nhung gi|moi thu)|quen (het |di )?(yeu cau|nhung gi|cai) (luc nay|truoc|ban dau|vua roi)|quen yeu cau|tim lai tu dau|lam lai tu dau|bat dau lai|"
            r"xoa het|huy (yeu cau|het|di)|reset|bo (het )?(cac )?yeu cau (truoc|luc nay)|tim mon khac|toi muon tim mon khac|thoi.{0,12}(bo het|tinh lai)|bo het di|tinh lai tu dau|"
            r"khong lien quan|quen (cai|mon) (do|vua|luc nay)|(thoi|bo) .{0,20}(di|roi),? (tim|cho|doi|minh can|toi can)")
CHANGE_CUE = r"\b(doi sang|chuyen sang|thay (bang|vao)|doi thanh|thoi.{0,30}(sang|qua)|nham|khong phai)\b"
DISH_INTENTS = ["RICE", "NOODLES", "BREAD_SNACK", "SEAFOOD", "DRINK", "DESSERT", "SOUP_WARM", "SPICY", "VEGETARIAN", "HIGH_PROTEIN"]
RESET_FORCE = r"\btim (lai )?(mon|do an) khac|muon tim (mon|do an|thu) khac"      # "find a different dish" starts a new search (brief, section R)
ORDINALS = [(r"thu (hai|2)|cai (thu )?2|so 2|thu nhi", "2"), (r"thu (ba|3)|so 3", "3"), (r"thu (bon|tu|4)|so 4", "4"), (r"thu (nam|5)", "5"),
            (r"dau tien|thu nhat|thu 1|so 1|(?:cai|mon|quan) dau\b(?!\s+(?:hu|phu|phong|nanh|xanh|do|den|que))", "1"), (r"cuoi cung|cai cuoi|mon cuoi|quan cuoi", "last")]
LAST_RE = r"(cai|mon|quan|tui|thu) (vua|luc) (nay|roi)|cai (do|kia)\b(?! an\b)|mon (do|kia)\b(?! an\b)|quan (do|kia)\b|tui (do|kia)\b(?! an\b)|cai ban dau"
DISCARD_RE = r"(cai|mon|thu|quan|tui|lua chon|phuong an) khac|doi (sang )?(cai|mon|thu|quan) khac|khong thich (cai|mon|may)|khong hop|khong (muon|can) (cai|mon|may) (nay|do)|bo (cai|mon) (nay|do|vua)|khong (ung|vua y)|loai (cai|mon)"
REL_RE = [(r"re hon|ruat hon|giam gia hon|gia mem hon|it tien hon", ("pprice", "cheaper")), (r"gan hon|gan (chut|them)", ("dist", "closer"))]
RANK_RE = r"cai nao (ngon|tot|hop|re) nhat|quan nao (ngon|tot|hop|re) nhat|ngon nhat|hop nhat|nen chon (cai|quan|mon) nao"
COMPARE_RE = r"so sanh|khac nhau (gi|the nao)|(cai|quan|mon) nao (tot|re|ngon|gan) hon"
ASK_RE = r"(cai|mon|quan|tui|lua chon).{0,12}(con bao nhieu|\bo dau\b|mo cua|dia chi|gia bao nhieu)|con bao nhieu|mo (cua )?den may gio|sao lai goi y|dua vao dau|vi sao goi y"
MORE_RE = r"con gi nua|them lua chon|con (cai|mon|quan) nao khac|xem them|cho (toi|minh) them"


def _price_value(num: str, unit: str | None) -> int | None:
    n = float(num.replace(",", ".")) if not re.fullmatch(r"\d{1,3}(?:\.\d{3})+", num) else float(num.replace(".", ""))
    if unit in ("k", "nghin", "ngan"):
        return int(n * 1000)
    if unit in ("tr", "trieu"):
        return int(n * 1_000_000)
    return int(n) if n >= 1000 else int(n * 1000) if 5 <= n <= 999 else None


def extract_extra(text: str) -> dict:
    """min_price, price_preference, location_mode: small regexes the v0.1 parsers do not have."""
    t = strip_accents(text)
    out = {"min_price": None, "price_preference": None, "location_mode": None}
    m = re.search(r"(\d+(?:[.,]\d+)?)\s*(?:k|nghin|ngan)?\s*(?:-|den|toi)\s*(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|tr|trieu)", t)
    if m:
        out["min_price"] = _price_value(m.group(1), m.group(3))
    else:
        m = re.search(r"\b(?:tren|it nhat|toi thieu)\s*(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan|tr|trieu)?", t) or re.search(r"\btu\s*(\d+(?:[.,]\d+)?)\s*(k|nghin|ngan)?\s*tro len", t)
        if m:
            out["min_price"] = _price_value(m.group(1), m.group(2))
    if re.search(r"gia sinh vien|\bre\b(?! hon)|tiet kiem|binh dan|bao re|re re", t):
        out["price_preference"] = "cheap"
    if re.search(r"gan day|quanh day|gan cho (toi|minh)|gan nha|gan toi|gan cho nay|ngay day|gan cho em|gan t\b", t):
        out["location_mode"] = "NEARBY"
    if re.search(r"quanh do|khong can dung|xa hon|xa mot chut|xa chut|cung duoc", t) and re.search(r"quanh|xa|khong can dung|gan|khu", t):
        out["location_mode"] = "FLEXIBLE"
    return out


def negated_avoids(text: str) -> tuple[list[str], list[str]]:
    """(avoid items the user excludes, intents that must not be treated as 'wanted'). Vocabulary: inference/food_lexicon.py.
    Skips "không X nữa" (a removal) and "bỏ X" (a withdrawal): those are handled as REMOVE."""
    import food_lexicon as F
    clean, spans = F.split_negated(text)
    avoid, drop = [], []
    for sp in spans:
        withdrawn = sp["followed_by_nua"] or sp["kind"] in ("remove", "deny")      # "không bị dị ứng tôm" names an item to NOT avoid
        for item in F.items_in(sp["text"]):
            if item not in avoid and not withdrawn:
                avoid.append(item)
            drop += F.INTENT_DROP.get(item, [])          # a negated / withdrawn word is never a wanted intent
    return avoid, drop


def withdrawn_items(text: str) -> list[tuple[str, bool]]:
    """(item, lifts_the_avoidance) for what the user withdraws: "không ăn cay nữa" / "bỏ cay" drop the WISH; "bỏ yêu cầu không tôm" also lifts the avoidance.
    An avoidance is never lifted by a bare "bỏ X" - that is a safety rule."""
    import food_lexicon as F
    clean, spans = F.split_negated(text)
    out = []
    for sp in spans:
        if sp["followed_by_nua"] or sp["kind"] == "remove":
            explicit = bool(re.search(r"\b(?:không|ko|tránh|kiêng|dị ứng)\b", sp["text"].split(" ", 1)[-1])) if sp["kind"] == "remove" else False
            out += [(i, explicit) for i in F.items_in(sp["text"])]
    return out


FOOD_TEXT_RE = re.compile(r"(?:muốn ăn|muốn|thèm|thèm ăn|ăn|tìm|kiếm|cho (?:tôi|mình|em)|lấy|đặt)\s+(?:một\s+|1\s+)?(?:món\s+|phần\s+|suất\s+|tô\s+|đĩa\s+)?"
                          r"(?P<f>[\w][\w ]{1,24}?)(?=\s+(?:dưới|trên|tầm|khoảng|ở|gần|không|ko|cho|nhé|nha|đi|được|với|vào|lúc|tối|sáng|trưa|nữa|giúp|giùm|hôm|nay|mai|và|nhưng|mà)\b|[,.!?]|$)")
FOOD_TEXT_STOP = {"gi", "nao", "do", "cai", "thu", "mon", "may", "bat", "bua", "toi", "sang", "trua", "mot", "chut", "tui", "goi", "vai", "ngon", "re", "no", "nhe", "an",
                  "xem", "vai", "quan", "cho", "minh", "gi do", "cai gi", "mon gi", "thu gi", "do an", "mon an", "gi ngon", "gi cung", "cai nao", "mon nao", "dai", "chon", "ban", "tuy", "thoi", "luon"}


def extract_food_text(text: str) -> str | None:
    """A named dish / cuisine the v0.1 labels cannot express ('sushi', 'món Việt'). Heuristic: the noun phrase after an eating verb when no
    intent keyword is in it. Returns None for 'ăn gì', 'món nào', 'đồ cay' (an intent), 'bữa tối'."""
    raw = text.lower().strip()
    m = FOOD_TEXT_RE.search(raw)
    if not m:
        return None
    f = m.group("f").strip()
    ft = strip_accents(f)
    toks = ft.split()
    if not toks or ft in FOOD_TEXT_STOP or toks[0] in FOOD_TEXT_STOP or any(w in {"gi", "nao", "cay", "chay", "ngot", "nhe", "re", "no", "khac", "lai"} for w in toks) or "tu dau" in ft:
        return None
    from baseline import LEXICON  # local import: baseline imports nothing from here
    if any(re.search(pat, ft) for k, pat in LEXICON.items() if k != "GENERAL_FOOD"):
        return None
    return f


def _rm(state: dict, key: str, val: str) -> list[str]:
    return [f"-{key}:{val}"] if val in state[key] else []


def removal_ops(target: str, state: dict) -> list[str]:
    """Ops that drop what `target` (accent-stripped fragment such as 'an cay', 'gia', 'chay', 'gan') refers to."""
    ops: list[str] = []
    tg = target
    for kw, (intents, label) in AVOID_LEX.items():
        if re.search(kw, tg):
            for i in intents:
                ops += _rm(state, "intent", i)
            if re.search(r"\b(?:khong|ko|tranh|kieng|di ung)\b", tg):     # "bỏ cay" drops the WISH; only "bỏ yêu cầu không cay" lifts the avoidance (safety)
                ops += _rm(state, "avoid", label)
    if re.search(r"\bchay\b", tg):
        ops += _rm(state, "intent", "VEGETARIAN") + _rm(state, "diet", "VEGETARIAN") + _rm(state, "diet", "VEGAN") + _rm(state, "avoid", "MEAT")
    if re.search(r"\bgia\b|ngan sach|tien|gioi han", tg) and not re.search(r"gia (re|sinh)", tg):
        if state["price"] is not None:
            ops.append("price:-")
        if state["minprice"] is not None:
            ops.append("minprice:-")
        if state["pprice"] is not None:
            ops.append("pprice:-")
        ops += _rm(state, "intent", "BUDGET")
    if re.search(r"\bre\b|tiet kiem", tg):
        ops += _rm(state, "intent", "BUDGET") + (["pprice:-"] if state["pprice"] else [])
    if re.search(r"gan|khu vuc|dia diem|noi nao|quan huyen|\bo (dau|cau giay|dong da|ba dinh|thanh xuan)|cau giay|dong da|ba dinh|thanh xuan", tg):
        if state["loc"] is not None:
            ops.append("loc:-")
        if state["nearby"]:
            ops.append("nearby:-")
        if state["locflex"]:
            ops.append("locflex:-")
        if state["loctext"] is not None:
            ops.append("loctext:-")
        ops += _rm(state, "intent", "NEARBY")
    for word, meal in (("sang", "BREAKFAST"), ("trua", "LUNCH"), ("toi", "DINNER"), ("khuya", "LATE_NIGHT"), ("an vat", "SNACK")):
        if re.search(rf"\b{word}\b", tg):
            ops += _rm(state, "meal", meal)
    if re.search(r"\bcom\b", tg):
        ops += _rm(state, "intent", "RICE")
    if re.search(r"\bbun\b|\bpho\b|\bmi\b|hu tieu|\bmien\b", tg):
        ops += _rm(state, "intent", "NOODLES")
    if re.search(r"do uong|\btra\b|ca phe|nuoc", tg):
        ops += _rm(state, "intent", "DRINK")
    if re.search(r"banh mi|\bxoi\b|an vat", tg):
        ops += _rm(state, "intent", "BREAD_SNACK")
    return list(dict.fromkeys(ops))


def find_removal_target(t: str) -> str | None:
    for pat in (r"(?:khong|ko|dung|thoi|bo|het|dung)\s+(.{0,34}?)\s+nua\b", r"\b(?:bo|bo di|xoa|huy|thoi)\s+(?:cai\s+|het\s+)?(?:yeu cau|dieu kien|y)\s+(.+?)(?:[,.]|$)",
                r"\bkhong can\s+(.+?)(?:\s+nua)?(?:[,.]|$)", r"\b(gia|khu vuc|noi)\b.{0,14}\b(thoi|khong can|khong gioi han)", r"^(?:thoi\s+)?bo\s+(?:cai\s+)?(.+?)(?:[,.]|$)"):
        m = re.search(pat, t)
        if m:
            return " ".join(g for g in m.groups() if g) if m.lastindex else t
    if re.search(r"\bdau cung duoc\b|khong can chon (khu vuc|noi)", t):
        return "khu vuc"
    return None


def derive(text: str, u: dict, state: dict, results_shown: bool) -> dict:
    t = strip_accents(text)
    res = {"operation": "NONE", "ops": [], "reference": None, "dangling": False, "notes": []}

    # 1 ---- RESET
    if (re.search(RESET_RE, t) and not re.search(DISCARD_RE, t)) or re.search(RESET_FORCE, t):
        res.update(operation="RESET", ops=["reset"])
        state = new_state()  # additions below apply on an empty state
        results_shown = False
        res["notes"].append("reset")
        reset_done = True
    else:
        reset_done = False

    ops: list[str] = list(res["ops"])
    adds: list[str] = []
    removes: list[str] = []

    # 2 ---- REFERENCE (only meaningful with results)
    ref = None
    for pat, val in ORDINALS:
        if re.search(pat, t):
            ref = ("select", f"focus:{val}")
            break
    if ref is None and re.search(LAST_RE, t):
        ref = ("select", "focus:last")
    if ref is None and re.search(DISCARD_RE, t):
        ref = ("discard", "+excl:last")
    if ref is None:
        for pat, (k, v) in REL_RE:
            if re.search(pat, t):
                ref = ("rel", f"{k}:{v}")
                break
    if ref is None and re.search(RANK_RE, t):
        ref = ("rank", None)
    if ref is None and re.search(COMPARE_RE, t):
        ref = ("rank", None)
    if ref is None and re.search(ASK_RE, t):
        ref = ("ask", None)
    if ref is None and re.search(MORE_RE, t):
        ref = ("more", None)
    if ref and not (reset_done):
        res["reference"] = {"kind": ref[0], "valid": results_shown, "op": ref[1]}
        if not results_shown:
            res.update(operation="REFERENCE", dangling=True)
            res["notes"].append("reference but nothing was shown yet -> ask, do not guess")
            return res
        if ref[1]:
            ops.append(ref[1])
        # "Đổi sang cái khác, chay" may also add; fall through to adds

    # 3 ---- REMOVE
    tgt = None if reset_done else find_removal_target(t)
    if tgt is not None and not (ref and ref[0] == "discard"):
        rops = removal_ops(tgt, state)
        import food_lexicon as F
        for item, lifts in withdrawn_items(text):
            rops += (_rm(state, 'avoid', item) if lifts else []) + [o for i in F.INTENT_DROP.get(item, []) for o in _rm(state, 'intent', i)]
        rops += [f"-food:{f}" for f in state["food"] if re.search(r"\b" + re.escape(strip_accents(f)) + r"\b", tgt)]      # "không ăn gà nữa" drops the named dish too
        rops = list(dict.fromkeys(rops))
        removes += rops
        if not rops:
            res["notes"].append(f"remove target {tgt!r} not in state")

    # 4 ---- ADD / CHANGE from the understanding
    neg_avoid, neg_drop = negated_avoids(text)
    intents = [i for i in u.get("intent", []) if i not in V.NOT_IN_STATE and i != "UNKNOWN"]
    intents = [i for i in intents if i not in neg_drop]
    if res["reference"] and res["reference"]["kind"] in ("rel", "rank", "ask", "more"):   # "rẻ hơn" is a comparison, not a new BUDGET request
        intents = [i for i in intents if i not in ("BUDGET", "NEARBY")]
    # an intent that the user just asked to drop must not be re-added by the classifier
    dropped_words = set(op.split(":")[1] for op in removes if op.startswith("-intent:"))
    intents = [i for i in intents if i not in dropped_words]
    changed = False
    if re.search(CHANGE_CUE, t) and intents:
        for old in state["intent"]:
            if old in DISH_INTENTS and old not in intents:
                removes.append(f"-intent:{old}")
                changed = True
    if not [i for i in intents if i not in V.VAGUE_INTENTS] and not reset_done and ref is None and tgt is None:     # control messages carry no dish
        import food_lexicon as F
        dish = u.get("food_text") or extract_food_text(F.split_negated(text)[0])      # "không ăn trứng" excludes eggs, it does not ask for them
        if dish and dish not in state["food"]:
            adds.append(f"+food:{dish}")
    for i in intents:
        if i == "NEARBY":
            if not state["nearby"] and "nearby:true" not in adds:
                adds.append("nearby:true")
        elif i not in state["intent"]:
            adds.append(f"+intent:{i}")
    # the lexicon decides when it recognises the negated word; the classifier's avoid head is used only when the lexicon has nothing
    # (it over-predicts: "Không cay." alone also fires CILANTRO / ONION_GARLIC / SWEET)
    avoid_pool = neg_avoid if neg_avoid else [x for x in u.get("avoid", []) if re.search(NEG, t) or re.search(ALLERGY, t)]
    if tgt is not None:
        avoid_pool = []          # a removal ("không cay nữa") never adds an avoidance
    for a in avoid_pool:
        if a not in VOCAB["avoid"]:
            continue
        if a in intents:
            continue
        if a in state["avoid"]:
            continue
        adds.append(f"+avoid:{a}")
        if a in state["intent"]:
            removes.append(f"-intent:{a}")
            changed = True
    for d in u.get("dietary_preferences", []):
        if d not in state["diet"]:
            adds.append(f"+diet:{d}")
    for h in u.get("health_context", []):
        if h not in state["health"]:
            adds.append(f"+health:{h}")
    # meal: replace on an explicit change cue, else add
    for m_ in u.get("meal_type", []):
        if m_ not in state["meal"]:
            if state["meal"] and re.search(CHANGE_CUE, t):
                removes += [f"-meal:{old}" for old in state["meal"] if old != m_]
                changed = True
            adds.append(f"+meal:{m_}")
    tc = u.get("time_context")
    if tc and tc != state["time"]:
        changed = changed or state["time"] is not None
        adds.append(f"time:{tc}")
    ex = extract_extra(text)
    price = u.get("max_price")
    if price is not None and price != state["price"]:
        changed = changed or state["price"] is not None
        adds.append(f"price:{price}")
    if ex["min_price"] is not None and ex["min_price"] != state["minprice"]:
        adds.append(f"minprice:{ex['min_price']}")
    if ex["price_preference"] == "cheap" and "BUDGET" not in state["intent"] and "+intent:BUDGET" not in adds:
        adds.append("+intent:BUDGET")
    loc = u.get("location")
    if loc and loc != state["loc"]:
        changed = changed or state["loc"] is not None
        adds.append(f"loc:{loc}")
    if ex["location_mode"] == "NEARBY" and not state["nearby"] and "nearby:true" not in adds:
        adds.append("nearby:true")
    if ex["location_mode"] == "FLEXIBLE" and not state["locflex"]:
        adds.append("locflex:true")
        if not removes and not loc and state["nearby"] is False and state["loc"] is None and "nearby:true" not in adds:
            pass

    # a removed key must not be re-added in the same turn
    removed_keys = {op.split(":")[0].lstrip("-") + ":" + op.split(":")[1] for op in removes if op.startswith("-")}
    adds = [a for a in adds if not (a.startswith("+") and a[1:] in removed_keys)]
    ops += removes + adds
    res["ops"] = list(dict.fromkeys(ops))

    # 5 ---- headline
    if res["operation"] == "RESET":
        pass
    elif res["reference"]:
        res["operation"] = "REFERENCE"
    elif removes and adds:
        dish_out = any(o.startswith(("-intent:", "-food:")) for o in removes)
        dish_in = any(o.startswith(("+intent:", "+food:")) for o in adds)
        named = tgt is not None or bool(re.search(r"\b(?:doi|chuyen|thay) (?!sang\b|qua\b|mon\b)\w+(?: \w+)? (?:sang|thanh|bang)\b", t))      # the old dish is NAMED
        res["operation"] = "REPLACE" if dish_out and dish_in and named else "CHANGE"      # one named dish for another ("không ăn gà nữa, cho tôi cá"); "đổi sang chè" and a moved limit ("dưới 50k") stay CHANGE
    elif removes or tgt is not None:
        res["operation"] = "REMOVE" if removes else "UNCLEAR"
    elif changed:
        res["operation"] = "CHANGE"
    elif adds:
        res["operation"] = "ADD"
    else:
        res["operation"] = "KEEP" if any(state[k] for k in V.STATE_LIST_KEYS) else "UNCLEAR"
    return res
