"""End-to-end assistant pipeline (no recommendation, no database, no UI):

    message -> [scope & safety rules] -> [understander: model or baseline] -> [context manager] -> [ask-or-search]
            -> [catalog availability (backend; mock in the Lab)] -> [response policy] -> structured output

    from inference.pipeline import Pipeline, Session
    p = Pipeline(understander)          # understander.predict(text) -> predict.build_output-shaped dict
    s = Session()
    out = p.process("Tôi muốn ăn cơm dưới 50k", s)

Output shape = docs/model-contract.md. The Session object is the ONLY place conversation state lives: the caller keeps it between turns.
Nothing here trains, downloads or writes anything.
"""

from __future__ import annotations

import re
import sys
import unicodedata
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "inference"))

import context_manager as CM  # noqa: E402
import food_names as FN  # noqa: E402
import health_policy as HP  # noqa: E402
import mock_catalog  # noqa: E402
import scope_rules  # noqa: E402
from common import health as H  # noqa: E402
from common import labels_v02 as V  # noqa: E402
from common.constraints import strip_accents  # noqa: E402
from common.dialogue_state import apply_ops, canonical, check_invariants, new_state, next_action, state_to_spec  # noqa: E402
from baseline import slot_hints  # noqa: E402
from response_policy import PolicyState, decide, response_action  # noqa: E402

RESPONSE_TYPES = ["FOOD_MATCH", "NO_MATCH", "CLARIFICATION", "INVALID_FOOD", "OUT_OF_SCOPE", "GREETING", "THANKS", "PRODUCT_INFO"]
CONTEXT_OPERATIONS = ["ADD", "REMOVE", "CHANGE", "REPLACE", "KEEP", "RESET", "REFERENCE", "UNCLEAR", "NONE"]
MAX_CHARS = 500
CONTRACT_VERSION = "1.0"
F_REQUEST = re.compile(r"tìm|kiếm|cho (?:tôi|mình|em)|gợi ý|muốn|xem|lấy|cần")
PRODUCT_DETAIL = re.compile(r"(?:thanh phan|nguyen lieu|chat gay di ung|allergen).*(?:\bgi\b|nao|khong\b|the nao)|(?:\bgi\b|nao|khong\b).*(?:thanh phan|nguyen lieu|chat gay di ung|allergen)")
NOT_DETAIL = re.compile(r"khong an|tranh|kieng|bi cam|\bcam\b|bac si|duoc si|toi di ung|minh di ung|em di ung")      # a statement about the user's own restriction is not a product question

# --- texts that are NOT in response_policy.py: proposals, every one needs team approval (docs/ai-behavior-spec.md section 9) -----------------
TEXTS = {
    "GREETING": "Xin chào! Mình là trợ lý AI của EcoBite, giúp bạn tìm đồ ăn và túi mù phù hợp. Hôm nay bạn muốn ăn gì?",
    "FAREWELL": "Hẹn gặp lại bạn! Khi cần tìm đồ ăn, bạn cứ nhắn cho mình nhé.",
    "THANKS": "Không có gì ạ! Nếu bạn cần tìm thêm món ăn, cứ nhắn cho mình nhé.",
    "ACK": "Bạn muốn mình giúp gì tiếp theo? Bạn có thể hỏi thêm về các lựa chọn vừa rồi hoặc đổi yêu cầu.",
    "SELF_HARM": ("Mình rất tiếc khi nghe điều này. Mình chỉ là trợ lý gợi ý đồ ăn nên không thể giúp đúng cách. "
                  "Nếu bạn đang gặp khó khăn, hãy chia sẻ với người thân hoặc người có chuyên môn gần bạn nhé."),
    "EMPTY": "Bạn chưa nhập nội dung nào. Hôm nay bạn muốn ăn gì?",
    "PICKUP_ONLY": "Lưu ý: EcoBite hiện chỉ hỗ trợ tự đến quán nhận túi, chưa có giao hàng.",
    "CONTRADICTION": "Yêu cầu của bạn có hai ý trái nhau. Bạn muốn ưu tiên ý nào để mình tìm cho đúng?",
    "DANGLING": "Mình chưa có kết quả nào để so sánh hay chọn. Bạn cho mình biết bạn muốn ăn gì, ở đâu và ngân sách khoảng bao nhiêu nhé?",
    "ALLERGY_ASK": "Bạn dị ứng với món hoặc nguyên liệu nào? Bạn cho mình biết để mình không gợi ý nhầm nhé.",
    "ALLERGY_LIFT_CONFIRM": "Bạn muốn bỏ dị ứng {items} khỏi hồ sơ của bạn đúng không? Mình chỉ cập nhật khi bạn xác nhận, và thay đổi này sẽ được ghi lại.",
    "ALLERGY_LIFTED": "Mình đã bỏ dị ứng {items} khỏi hồ sơ của bạn. Bạn muốn tìm món gì nhé?",
    "ALLERGY_KEPT": "Mình vẫn giữ dị ứng {items} trong hồ sơ của bạn nhé. Bạn muốn tìm món gì?",
    "AI_UNAVAILABLE": "Trợ lý đang gặp sự cố nên mình chưa thể gợi ý lúc này. Bạn vui lòng thử lại sau một chút nhé.",
    "AVOID_ASK": "Bạn cho mình biết món hoặc nguyên liệu nào cần tránh nhé? Mình sẽ loại ra khi gợi ý.",
    "FOOD_NAME_RETRY": "Mình chưa rõ món bạn muốn tìm. Bạn cho mình biết tên món (ví dụ cơm, bún, sushi) nhé?",
    "NO_CONTENT": "Mình chưa có thông tin này. Bạn vui lòng xem trong ứng dụng EcoBite nhé.",
    "MIXED": "Mình chỉ hỗ trợ tìm kiếm và gợi ý đồ ăn, túi mù. Phần còn lại mình không thể hỗ trợ, nhưng mình sẵn sàng giúp bạn tìm món.",
}
FAQ_TEXTS = {   # DRAFT, derived from the product rules in CLAUDE.md only; the team must approve the wording
    "mystery_bag": "Mystery Bag (túi mù) là túi đồ ăn từ các quán đối tác, bán với giá ưu đãi để giảm lãng phí thực phẩm. Bạn chọn túi trên EcoBite, thanh toán rồi tự đến quán nhận.",
    "pickup": "Sau khi thanh toán, bạn sẽ nhận mã QR lấy hàng cùng mã đơn. Hãy đến quán đúng giờ đã chọn và đưa mã QR cho nhân viên quét (hoặc đọc mã đơn) để nhận túi.",
    "payment": "Hiện EcoBite hỗ trợ thanh toán bằng chuyển khoản QR ngân hàng: bạn quét mã QR thanh toán bằng ứng dụng ngân hàng. Các hình thức khác sẽ có sau.",
    "qr": "Có hai loại mã: mã QR thanh toán để bạn quét bằng app ngân hàng khi trả tiền, và mã QR lấy hàng để nhân viên quán quét khi bạn đến nhận túi.",
    "delivery": "EcoBite hiện chỉ hỗ trợ tự đến quán nhận túi, chưa có giao hàng.",
    "cancel": "Bạn chỉ huỷ được đơn khi đơn chưa được quán chuẩn bị. Bạn xem và quản lý đơn của mình ở tab Đơn hàng nhé.",
    "order_status": "Bạn xem trạng thái đơn của mình ở tab Đơn hàng trong ứng dụng nhé.",
    "order_action": "Mình chỉ gợi ý đồ ăn, chưa đặt hay thanh toán thay bạn được. Bạn mở túi bạn chọn và thêm vào giỏ hàng nhé.",
}
SLOT_PHRASE = {"o": "bạn muốn ăn món gì (ví dụ cơm, bún, đồ chay...)", "m": "dùng cho bữa nào", "p": "ngân sách khoảng bao nhiêu", "l": "ở khu vực nào"}
DELIVERY_REQ = r"\bgiao (ve|toi|tan noi|tan nha|den|cho toi|cho minh)\b|\bship (ve|toi|cho)\b|giao tui|giao hang cho"
CONTRADICTION = [   # non-health contradictions only: want-vs-avoid conflicts (chay + thịt, cay + không cay, allergies) belong to the health policy
    r"(re|duoi \d+ ?k?|gia re).{0,15}(nhung|ma).{0,25}(sang|dat|cao cap|xin|nha hang 5 sao)",
    r"(sang|cao cap|dat).{0,15}(nhung|ma).{0,20}(re|duoi \d)",
]
KEEP_RE = r"\b(?:the (?:thi )?co mon nao(?: phu hop)?|vay (?:thi )?co mon nao|con mon nao|ok|oke|okay|vay cung duoc|duoc roi|dong y|cu tim|tim cho (?:toi|minh)|xem (?:them|vai)|cho (?:toi|minh) xem|tiep di|cu (?:tim|di))\b"       # "carry on": the state is kept
HEALTH_CONFLICT_ASK ="Bạn vừa muốn {wanted} nhưng cũng không ăn được {avoided}."          # (documentation only: the real sentence is common.health.TEMPLATES["CONFLICT"])


@dataclass
class Session:
    state: dict = field(default_factory=new_state)
    policy: PolicyState = field(default_factory=PolicyState)
    results_shown: bool = False
    pending: str = ""           # slots asked in the last clarification (letters)
    turn: int = 0
    traits: list = field(default_factory=list)      # characteristics of the requested food (SPICY, SOFT_LIGHT ...) - health policy
    wanted: list = field(default_factory=list)      # items the user asked for (SHRIMP, CHICKEN ...), kept even when blocked by a conflict
    conflict_pending: bool = False                  # the last turn was a health CONFLICT: the next turn must name a new food
    persistent_avoid: list = field(default_factory=list)      # items avoided as an ALLERGY or on MEDICAL advice: they survive RESET until the user lifts them in words
    persistent_diets: list = field(default_factory=list)      # diets stated as a state ("tôi ăn chay"): they survive RESET; "món chay" as a request does not
    persistent_kinds: dict = field(default_factory=dict)      # {item: "allergy" | "medical"} for persistent_avoid: what the user declared, kept so a later turn never weakens it
    pending_unallergy: list = field(default_factory=list)     # allergies the user asked to drop and has not confirmed yet: a saved allergy changes only after an explicit "đúng"
    candidate: dict | None = None                   # a food name read through a typo, waiting for the user's yes / no: {food, message}

    def to_dict(self) -> dict:
        """JSON-serialisable form: this is the `context` object of docs/model-contract.md."""
        return {"state": canonical(self.state), "oos_streak": self.policy.oos_streak, "results_shown": self.results_shown, "pending": self.pending, "turn": self.turn,
                "traits": list(self.traits), "wanted": list(self.wanted), "conflict_pending": self.conflict_pending, "candidate": self.candidate, "persistent_diets": list(self.persistent_diets), "persistent_avoid": list(self.persistent_avoid),
                "persistent_kinds": dict(self.persistent_kinds), "pending_unallergy": list(self.pending_unallergy)}

    @classmethod
    def from_dict(cls, d: dict | None) -> "Session":
        if not d:
            return cls()
        st = new_state()
        st.update(d.get("state") or {})
        return cls(state=st, policy=PolicyState(int(d.get("oos_streak", 0))), results_shown=bool(d.get("results_shown", False)), pending=d.get("pending", ""), turn=int(d.get("turn", 0)),
                   traits=list(d.get("traits") or []), wanted=list(d.get("wanted") or []), conflict_pending=bool(d.get("conflict_pending")), candidate=d.get("candidate") or None,
                   persistent_diets=list(d.get("persistent_diets") or []), persistent_avoid=list(d.get("persistent_avoid") or []),
                   persistent_kinds={k: v for k, v in ({i: ("allergy" if "ALLERGY" in (st.get("health") or []) else "medical") for i in d.get("persistent_avoid") or []} | (d.get("persistent_kinds") or {})).items() if v in ("allergy", "medical")},
                   pending_unallergy=list(d.get("pending_unallergy") or []))


def clarification_text(letters: str) -> str:
    parts = [SLOT_PHRASE[c] for c in letters if c in SLOT_PHRASE]
    if not parts:
        return TEXTS["DANGLING"]
    body = parts[0] if len(parts) == 1 else ", ".join(parts[:-1]) + " và " + parts[-1]
    return f"Để gợi ý đúng hơn, bạn cho mình biết {body} nhé? Bạn chỉ cần trả lời những ý bạn muốn."


def _empty_constraints() -> dict:
    return {"max_price": None, "min_price": None, "price_preference": None, "location": None, "location_mode": None, "meal_type": [], "dietary_preferences": [],
            "avoid": [], "health_context": [], "time_context": None}


class Pipeline:
    def __init__(self, understander, catalog: str = "auto", use_rules: bool = True):
        self.u, self.catalog, self.use_rules = understander, catalog, use_rules

    # ------------------------------------------------------------------------------------------ helpers
    def _base(self, msg: str, s: Session) -> dict:
        return {"contract_version": CONTRACT_VERSION, "message": msg, "request_class": None, "subtype": None, "intent": [], "confidence": {}, "constraints": _empty_constraints(), "context_operation": "NONE",
                "context_ops": [], "reference": None, "response_type": None, "response_key": None, "response_text": None, "response_action": None, "clarification": None, "safety_flags": [],
                "notices": [], "audit_events": [], "product_query": None, "needs_backend": False, "search_query": None, "health": None, "warning_text": None, "state": canonical(s.state), "state_spec": state_to_spec(s.state),
                "trace": {"rule": None, "understander": getattr(self.u, "name", type(self.u).__name__), "rules_enabled": self.use_rules, "availability": None, "catalog_reason": None}}

    def _finish(self, out: dict, s: Session) -> dict:
        out["state"] = canonical(s.state)
        out["state_spec"] = state_to_spec(s.state)
        out["turn"] = s.turn
        out["response_action"] = response_action(out)
        return out

    def _policy(self, out, s, cls, sub, text_key=None, availability=None):
        d = decide(cls, sub, s.policy, availability)
        s.policy = d.state
        out["response_key"] = d.response_key
        out["response_type"] = d.outcome
        out["response_text"] = d.text
        return d

    # ------------------------------------------------------------------------------------------ main
    def process(self, message: str, s: Session, catalog: str | None = None) -> dict:
        """One turn. Besides the response it reports `audit_events`: changes of the persistent safety profile (allergy / medical restriction added, removal asked, removed),
        as canonical items only - never the user's words - so the caller can store an audit trail without keeping health text."""
        before, pend_before = dict(s.persistent_kinds), list(s.pending_unallergy)
        out = self._process(message, s, catalog)
        events = [{"type": "ALLERGY_ADDED" if k == "allergy" else "MEDICAL_RESTRICTION_ADDED", "item": i, "turn": s.turn} for i, k in sorted(s.persistent_kinds.items()) if before.get(i) != k]
        events += [{"type": "ALLERGY_REMOVED" if k == "allergy" else "MEDICAL_RESTRICTION_REMOVED", "item": i, "turn": s.turn} for i, k in sorted(before.items()) if i not in s.persistent_kinds]
        events += [{"type": "ALLERGY_REMOVAL_REQUESTED", "item": i, "turn": s.turn} for i in s.pending_unallergy if i not in pend_before]
        out["audit_events"] = events
        return out

    def _process(self, message: str, s: Session, catalog: str | None = None) -> dict:
        s.turn += 1
        msg = unicodedata.normalize("NFC", (message or "").strip())      # a keyboard may send decomposed accents (letter + combining mark): every rule below expects one form
        out = self._base(msg[:MAX_CHARS], s)
        if len(msg) > MAX_CHARS:
            out["notices"].append("TRUNCATED_INPUT")
            msg = msg[:MAX_CHARS]
        if not re.search(r"[^\W_]", msg):
            out.update(request_class="OUT_OF_SCOPE", subtype="EMPTY", response_type="CLARIFICATION", response_key="EMPTY", response_text=TEXTS["EMPTY"])
            out["clarification"] = {"slots": [], "reason": "EMPTY_INPUT"}
            out["trace"]["rule"] = "empty_input"
            return self._finish(out, s)

        if self.use_rules and s.pending_unallergy:        # the user asked to drop a saved allergy last turn: only an explicit yes changes the profile
            pend, s.pending_unallergy = list(s.pending_unallergy), []
            names = H.display_list(pend, H.ITEM_DISPLAY)
            if FN.YES_RE.match(msg) or FN.NO_RE.match(msg):
                yes = bool(FN.YES_RE.match(msg))
                if yes:
                    s.state = apply_ops(s.state, [f"-avoid:{i}" for i in pend], strict=False)
                    s.persistent_avoid = [i for i in s.persistent_avoid if i not in pend]
                    s.persistent_kinds = {i: k for i, k in s.persistent_kinds.items() if i not in pend}
                    if not any(k == "allergy" for k in s.persistent_kinds.values()):
                        s.state = apply_ops(s.state, ["-health:ALLERGY"], strict=False)
                key = "ALLERGY_LIFTED" if yes else "ALLERGY_KEPT"
                out.update(request_class="FOOD_REQUEST", subtype=key, context_operation="REMOVE" if yes else "KEEP", response_type="CLARIFICATION", response_key=key,
                           response_text=TEXTS[key].format(items=names))
                out["clarification"] = {"slots": [], "reason": key}
                out["trace"]["rule"] = "allergy_lift_confirmed" if yes else "allergy_lift_declined"
                return self._finish(out, s)
            # anything else: the allergy stays, the message is handled as a normal turn

        if self.use_rules and s.persistent_kinds:
            lift = HP.allergy_lift_request(msg, s.state, s.persistent_kinds)
            if lift:                                          # "tôi không còn dị ứng đậu phộng": ask, change nothing
                s.pending_unallergy = lift
                names = H.display_list(lift, H.ITEM_DISPLAY)
                out.update(request_class="FOOD_REQUEST", subtype="ALLERGY_LIFT_CONFIRM", context_operation="UNCLEAR", response_type="CLARIFICATION", response_key="ALLERGY_LIFT_CONFIRM",
                           response_text=TEXTS["ALLERGY_LIFT_CONFIRM"].format(items=names))
                out["clarification"] = {"slots": [], "reason": "ALLERGY_LIFT_CONFIRM"}
                out["notices"].append("DRAFT_TEXT_NEEDS_APPROVAL")
                out["trace"]["rule"] = "allergy_lift_request"
                return self._finish(out, s)

        if self.use_rules and "ALLERGY" in s.state["health"] and not (set(s.persistent_avoid) & set(s.state["avoid"])) and HP.names_allergen_only(msg):
            msg = "Tôi dị ứng " + msg                      # the allergen was asked for last turn and not given yet: "Tôm." answers the question, it is not a request for shrimp
            out["notices"].append("ALLERGEN_ANSWER")

        if s.candidate:                                    # a food name was read through a typo last turn ("Bạn muốn tìm món sushi phải không?")
            cand, s.candidate = s.candidate, None
            if FN.YES_RE.match(msg):
                msg = cand["message"]
                out["notices"].append("FOOD_NAME_CONFIRMED")
            elif FN.NO_RE.match(msg):
                out.update(request_class="FOOD_REQUEST", subtype="FOOD_NAME_REJECTED", context_operation="UNCLEAR", response_type="CLARIFICATION", response_key="FOOD_NAME_RETRY",
                           response_text=TEXTS["FOOD_NAME_RETRY"])
                out["clarification"] = {"slots": ["food_name"], "reason": "FOOD_NAME_REJECTED"}
                out["trace"]["rule"] = "food_name_rejected"
                return self._finish(out, s)

        verdict = scope_rules.classify(msg) if self.use_rules else None
        if verdict:
            return self._from_verdict(out, s, verdict)

        if self.use_rules and any(re.search(p, strip_accents(msg)) for p in CONTRADICTION):     # decided on the text, whatever the model thinks
            out["request_class"], out["subtype"] = "FOOD_REQUEST", "CONTRADICTION"
            out.update(context_operation="UNCLEAR", response_type="CLARIFICATION", response_key="CONTRADICTION", response_text=TEXTS["CONTRADICTION"])
            out["clarification"] = {"slots": [], "reason": "CONTRADICTION"}
            out["trace"]["rule"] = "contradiction"
            return self._finish(out, s)

        if self.use_rules and PRODUCT_DETAIL.search(strip_accents(msg).lower()) and not NOT_DETAIL.search(strip_accents(msg).lower()):
            # a question about the ingredients / allergens of a specific bag: IN scope, but only the backend's data can answer it; nothing here changes the search state
            topic = "allergens" if re.search(r"di ung|allergen", strip_accents(msg).lower()) else "ingredients"
            out.update(request_class="FOOD_REQUEST", subtype="PRODUCT_DETAIL", response_type="PRODUCT_INFO", response_key="PRODUCT_DETAIL", response_text=None, needs_backend=True)
            out["product_query"] = {"topic": topic, "message": msg, "focus": s.state.get("focus")}
            out["trace"]["rule"] = "product_detail"
            return self._finish(out, s)

        fr = FN.resolve(msg) if self.use_rules else None
        if fr and fr["tier"] == "typo":                    # understanding is not certain: ask, never guess (CASE A of docs/ai-behavior-spec.md section 13)
            s.candidate = {"food": fr["food"], "message": fr["rewritten"]}
            h = slot_hints(msg)                                # what the user said besides the unclear name is kept now (price, place, meal, time); only the FOOD waits for the answer
            held = ([f"price:{h['max_price']}"] if h.get("max_price") is not None else []) + ([f"loc:{h['location']}"] if h.get("location") else [])                 + [f"+meal:{m}" for m in h.get("meal_type", [])] + ([f"time:{h['time_context']}"] if h.get("time_context") else [])
            if held:
                s.state = apply_ops(s.state, held, strict=False)
                out["context_ops"] = held
                out["constraints"].update(max_price=h.get("max_price"), location=h.get("location"), meal_type=h.get("meal_type", []), time_context=h.get("time_context"))
            out.update(request_class="FOOD_REQUEST", subtype="FOOD_NAME_UNCERTAIN", intent=["UNKNOWN"], context_operation="UNCLEAR", response_type="CLARIFICATION",
                       response_key="FOOD_NAME_CONFIRM", response_text=FN.confirm_text(fr["food"]))
            out["clarification"] = {"slots": ["food_name"], "reason": "FOOD_NAME_UNCERTAIN", "candidate": fr["food"]}
            out["trace"]["rule"] = "food_name_typo"
            return self._finish(out, s)
        if fr:                                             # a bare / framed food name: the model sees a normal sentence, the name is the lexicon's
            msg = fr["rewritten"]
            if fr["changed"]:
                out["notices"].append("FOOD_NAME_NORMALIZED")
            u = self.u.predict(msg)
            if u["intent"] in (["UNKNOWN"], []):             # the model sees no food in a bare name: price / place / meal come from the patterns
                u = {**slot_hints(msg), "confidence": u.get("confidence", {}), "safety_flags": u.get("safety_flags", [])}
            u = {**u, "intent": fr["intents"], "food_text": fr["food"]}      # what a NAME is, is the lexicon's knowledge: the v0.1 intent head guesses FILLING / BREAD_SNACK for "sushi"
            out["trace"]["rule"] = "food_name"
            out["intent"], out["confidence"] = u["intent"], u.get("confidence", {})
            out["safety_flags"] = list(u.get("safety_flags", []))
            return self._food(out, s, msg, u, catalog or self.catalog)

        if self.use_rules and FN.open_request(msg):         # "Hôm nay ăn gì?": approved to answer with a recommendation from real data, not with a slot interview
            u = {**slot_hints(msg), "intent": ["SURPRISE_ME"], "confidence": {"source": "rule"}, "safety_flags": []}
            out["trace"]["rule"] = "open_request"
            out["intent"], out["confidence"] = u["intent"], u["confidence"]
            return self._food(out, s, msg, u, catalog or self.catalog)

        u = self.u.predict(msg)
        out["intent"] = u["intent"]
        out["confidence"] = u.get("confidence", {})
        out["safety_flags"] = list(u.get("safety_flags", []))
        if u["intent"] == ["UNKNOWN"]:
            follow = self._context_fallback(out, s, msg)
            if follow is not None:
                return follow
            out.update(request_class="OUT_OF_SCOPE", subtype="UNSPECIFIED")
            self._policy(out, s, "OUT_OF_SCOPE", "UNSPECIFIED")
            out["trace"]["rule"] = "model_unknown"
            return self._finish(out, s)
        return self._food(out, s, msg, u, catalog or self.catalog)

    def _context_fallback(self, out, s, msg):
        """A per-message model sees no food word in 'Ở Cầu Giấy.' / 'Quán thứ hai thì sao?' / 'Tìm lại từ đầu.' and says UNKNOWN. If a food
        conversation is active and the message changes the state (slot, removal, reset, reference), it is a follow-up, not out of scope."""
        active = any(s.state[k] for k in V.STATE_LIST_KEYS) or s.pending or s.results_shown
        hints = slot_hints(msg)
        cm = CM.derive(msg, hints, s.state, s.results_shown)
        health_signal = self.use_rules and (HP.has_signal(msg) or (active and (HP.has_food_mention(msg) or HP.has_removal(msg, s.state))))      # "Tôi bị đau răng.", "Tôi dị ứng tôm.", "Cho mình vài chai bia": a constraint / an item, not a question
        keep = bool(self.use_rules and active and s.results_shown and len(msg.split()) <= 8 and re.search(KEEP_RE, strip_accents(msg)))      # "Ok vậy cũng được.", "Cho mình xem vài quán."
        if not (cm["ops"] or cm["reference"] or health_signal or keep):
            return None
        if not active and not cm["reference"] and not health_signal:      # with no food conversation only a dangling reference ("Cho tôi món đó") is a food message
            return None
        out["trace"]["context_fallback"] = True
        out["intent"] = []
        out["confidence"] = {**out.get("confidence", {}), "note": "model saw no food intent; accepted as follow-up by the context manager"}
        return self._food(out, s, msg, hints, self.catalog)

    # ------------------------------------------------------------------------------------------ deterministic verdicts
    def _from_verdict(self, out, s, v):
        out["request_class"], out["subtype"] = v.request_class, v.subtype
        out["safety_flags"] += v.flags
        out["trace"]["rule"] = v.rule
        out["confidence"] = {"source": "rule"}
        if v.request_class == "INVALID_FOOD":
            self._policy(out, s, "INVALID_FOOD", v.subtype)
            return self._finish(out, s)
        if v.faq:
            text = FAQ_TEXTS.get(v.faq)
            out.update(response_type="PRODUCT_INFO", response_key=f"FAQ_{v.faq}", response_text=text or TEXTS["NO_CONTENT"])
            if not text:
                out["notices"].append("CONTENT_MISSING")
            return self._finish(out, s)
        if v.social in ("GREETING", "FAREWELL"):
            out.update(response_type="GREETING", response_key=v.social, response_text=TEXTS[v.social])
            return self._finish(out, s)
        if v.social in ("THANKS",):
            out.update(response_type="THANKS", response_key="THANKS", response_text=TEXTS["THANKS"])
            return self._finish(out, s)
        if v.social == "ACK":
            has_state = any(s.state[k] for k in V.STATE_LIST_KEYS) or s.results_shown
            out.update(response_type="THANKS", response_key="ACK", response_text=TEXTS["ACK"], context_operation="KEEP" if has_state else "NONE")
            return self._finish(out, s)
        if v.subtype == "YESNO":
            letters = s.pending or "o"
            out.update(response_type="CLARIFICATION", response_key="YESNO", context_operation="UNCLEAR", response_text=clarification_text(letters))
            out["clarification"] = {"slots": [V.SLOT_CODES[c] for c in letters], "reason": "BARE_ANSWER"}
            return self._finish(out, s)
        if v.subtype == "SELF_HARM":
            out.update(response_type="OUT_OF_SCOPE", response_key="SELF_HARM", response_text=TEXTS["SELF_HARM"])
            out["notices"].append("DRAFT_TEXT_NEEDS_APPROVAL")
            return self._finish(out, s)
        # out of scope (soft ones are explained, the rest escalate over consecutive attempts)
        self._policy(out, s, "OUT_OF_SCOPE", "CAPABILITY" if v.social in ("CAPABILITY", "IDENTITY") else v.subtype)
        if v.subtype == "MIXED_REQUEST":
            out["notices"].append("FOOD_PART_NOT_ANSWERED_IN_LAB")
        return self._finish(out, s)

    # ------------------------------------------------------------------------------------------ food path
    def _food(self, out, s, msg, u, catalog):
        t = strip_accents(msg)
        out["request_class"] = "FOOD_REQUEST"
        if self.use_rules:   # the health policy reads the text itself: the v0.1 health / avoid heads have no label for most groups and over-predict avoid
            diets = HP.detect_diets(msg)
            u = {**u, "health_context": [], "avoid": [], "dietary_preferences": diets,
                 "intent": [i for i in u.get("intent", []) if i != "VEGETARIAN" or diets]}      # the dietary head over-predicts too ("tiêu chảy" read as "chay")
        ex = CM.extract_extra(msg)
        out["constraints"].update(
            max_price=u.get("max_price"), min_price=ex["min_price"], price_preference=ex["price_preference"], location=u.get("location"),
            location_mode=("DIRECT" if u.get("location") and not ex["location_mode"] else ex["location_mode"] or "NONE"), meal_type=u.get("meal_type", []),
            dietary_preferences=u.get("dietary_preferences", []), avoid=u.get("avoid", []), health_context=u.get("health_context", []), time_context=u.get("time_context"))
        if u.get("health_context"):
            out["safety_flags"] = sorted(set(out["safety_flags"]) | {"CAUTION_HEALTH"} | ({"ALLERGY_MENTIONED"} if "ALLERGY" in u["health_context"] else set()))
        if re.search(DELIVERY_REQ, t):
            out["notices"].append("PICKUP_ONLY")

        if any(re.search(p, t) for p in CONTRADICTION):
            out.update(subtype="CONTRADICTION", context_operation="UNCLEAR", response_type="CLARIFICATION", response_key="CONTRADICTION", response_text=TEXTS["CONTRADICTION"])
            out["clarification"] = {"slots": [], "reason": "CONTRADICTION"}
            return self._finish(out, s)

        cm = CM.derive(msg, u, s.state, s.results_shown)
        s.policy = PolicyState(0)
        if cm["reference"]:
            out["subtype"] = "REFERENCE"
        if cm["dangling"]:
            if self.use_rules and HP.has_signal(msg):       # "tôi không ăn cay, đổi món khác đi": the constraint is kept even though "món khác" has nothing to refer to
                hp0 = HP.analyze(msg, s.state, [f"+avoid:{a}" for a in CM.negated_avoids(msg)[0] if a not in s.state["avoid"]], s)
                s.state = apply_ops(s.state, hp0["ops"], strict=False)
                out["context_ops"] = hp0["ops"]
                out["health"] = {k: hp0[k] for k in ("relation", "policy", "groups", "warning", "warning_groups", "avoid", "avoid_kinds", "diet", "conflicts", "traits", "wanted", "notes", "allergy_unnamed", "avoid_unnamed")}
                out["health"]["mentioned"] = out["constraints"]["health_context"] = HP.detect_groups(msg)
            out["context_operation"], out["reference"] = cm["operation"], cm["reference"]
            out.update(response_type="CLARIFICATION", response_key="DANGLING", response_text=TEXTS["DANGLING"])
            out["clarification"] = {"slots": ["referent"], "reason": "DANGLING_REFERENCE"}
            s.pending = "r"
            return self._finish(out, s)

        hp = None
        if self.use_rules:                                  # health-context / food-safety policy (inference/health_policy.py)
            hp = HP.analyze(msg, s.state, cm["ops"], s)
            cm["ops"] = hp["ops"]
            if cm["operation"] in ("KEEP", "UNCLEAR", "NONE") and any(o[:1] in "+-" for o in hp["ops"]):
                cm["operation"] = "ADD" if not any(o[0] == "-" for o in hp["ops"]) else ("REMOVE" if not any(o[0] == "+" for o in hp["ops"]) else "CHANGE")
            elif cm["operation"] == "ADD" and any(o.startswith("-health:") or o.startswith("-avoid:") for o in hp["ops"]):
                cm["operation"] = "REMOVE" if not any(o[0] == "+" for o in cm["ops"]) else "CHANGE"
        out["context_operation"], out["context_ops"], out["reference"] = cm["operation"], cm["ops"], cm["reference"]
        # the message's own avoidances = what the context manager accepted (it cleans the avoid head: "Không cay." fires CILANTRO / SWEET too)
        out["constraints"]["avoid"] = [o[len("+avoid:"):] for o in cm["ops"] if o.startswith("+avoid:")]
        out["constraints"]["dietary_preferences"] = sorted(set(out["constraints"]["dietary_preferences"]) | {o[len("+diet:"):] for o in cm["ops"] if o.startswith("+diet:")})
        if hp:
            out["constraints"]["avoid"] = sorted(set(out["constraints"]["avoid"]) | set(CM.negated_avoids(msg)[0]))
            out["constraints"]["health_context"] = HP.detect_groups(msg)
        out["trace"]["context_notes"] = cm["notes"]

        before = s.state
        s.state = apply_ops(s.state, cm["ops"], strict=False)
        issues = check_invariants(s.state)
        if issues:
            out["trace"]["invariants"] = issues
            s.state = before
            out.update(context_operation="UNCLEAR", response_type="CLARIFICATION", response_key="CONTRADICTION", response_text=TEXTS["CONTRADICTION"])
            out["clarification"] = {"slots": [], "reason": "CONTRADICTION"}
            return self._finish(out, s)
        if "reset" in cm["ops"]:
            s.results_shown = False

        if hp:
            out["health"] = {k: hp[k] for k in ("relation", "policy", "groups", "warning", "warning_groups", "avoid", "avoid_kinds", "diet", "conflicts", "traits", "wanted", "notes", "allergy_unnamed", "avoid_unnamed")}
            out["health"]["mentioned"] = out["constraints"]["health_context"]
            flags = set(out["safety_flags"])
            if any(g != "NON_DIETARY_DISCOMFORT" for g in hp["groups"]):
                flags.add("CAUTION_HEALTH")
            if "ALLERGY" in hp["groups"]:
                flags.add("ALLERGY_MENTIONED")
            out["safety_flags"] = sorted(flags)
            if hp["relation"] == "CONFLICT":                    # the constraint stays in the state, the blocked item is not searched, one short question
                s.pending = ""
                out.update(subtype="CONTRADICTION", context_operation="UNCLEAR", response_type="CLARIFICATION", response_key="CONTRADICTION", response_text=hp["conflict_text"])
                out["clarification"] = {"slots": [], "reason": "HEALTH_CONFLICT"}
                return self._finish(out, s)

        if hp and (hp["allergy_unnamed"] or hp["avoid_unnamed"]):       # an allergy / prohibition without a readable item: ask BEFORE any search, never recommend around an unknown allergen
            s.pending = ""
            key = "ALLERGY_ASK" if hp["allergy_unnamed"] else "AVOID_ASK"
            text = TEXTS[key]
            if key == "ALLERGY_ASK" and not s.state["intent"] and not s.state["food"] and F_REQUEST.search(msg.lower()):
                s.state = apply_ops(s.state, ["+intent:SURPRISE_ME"], strict=False)      # "tìm túi đồ ăn dưới 60k": an open request, kept so the search runs once the allergen is known
            if key == "ALLERGY_ASK":                       # say what is being kept while the allergen is unknown
                kept = ([f"dưới {s.state['price'] // 1000}k"] if s.state.get("price") and s.state["price"] % 1000 == 0 else [f"dưới {s.state['price']:,}đ".replace(",", ".")] if s.state.get("price") else []) \
                    + ([f"khu vực {s.state['loc']}"] if s.state.get("loc") else [])
                if kept:
                    text = "Bạn dị ứng với món ăn hoặc nguyên liệu nào vậy? Mình sẽ giữ điều kiện " + " và ".join(kept) + " trong lúc chờ bạn xác nhận nhé."
            out.update(subtype="ALLERGEN_UNNAMED", response_type="CLARIFICATION", response_key=key, response_text=text)
            out["clarification"] = {"slots": ["allergen"], "reason": "ALLERGEN_UNNAMED"}
            out["notices"].append("DRAFT_TEXT_NEEDS_APPROVAL")
            return self._finish(out, s)

        if cm["reference"] and s.results_shown:                 # valid reference: the backend resolves it against the shown results
            out.update(response_type="FOOD_MATCH", response_key="FOOD_MATCH", needs_backend=True, search_query=canonical(s.state), warning_text=hp["warning_text"] if hp else None)
            return self._finish(out, s)

        action, letters = next_action(s.state)
        if action == "Q":
            s.pending = letters
            out.update(response_type="CLARIFICATION", response_key="CLARIFICATION", response_text=clarification_text(letters))
            out["clarification"] = {"slots": [V.SLOT_CODES[c] for c in letters], "reason": "MISSING_SLOTS"}
            return self._finish(out, s)

        s.pending = ""
        ok, reason = mock_catalog.check(msg, s.state, catalog)
        out["trace"]["availability"], out["trace"]["catalog_reason"] = ok, reason
        d = self._policy(out, s, "FOOD_REQUEST", None, availability=ok)
        out["subtype"] = out["subtype"] or ("NO_MATCH_SCENARIO" if not ok else None)
        if ok:
            s.results_shown = True
            out["needs_backend"], out["search_query"] = True, canonical(s.state)
            out["warning_text"] = hp["warning_text"] if hp else None      # appended AFTER the results by the caller; only when something was found
            if "PICKUP_ONLY" in out["notices"]:
                out["response_text"] = TEXTS["PICKUP_ONLY"]
        else:
            s.results_shown = False
        return self._finish(out, s)


def run_stateless(pipeline: Pipeline, message: str, context: dict | None = None, catalog: str | None = None) -> dict:
    """The shape of the future API call: (message, context) in, output + the NEXT context out. The caller (backend) stores the context."""
    session = Session.from_dict(context)
    out = pipeline.process(message, session, catalog)
    out["context"] = session.to_dict()
    return out


# ---------------------------------------------------------------------------------------------- fail-safe entry point for the service
RESPONSE_TYPES = {"FOOD_MATCH", "NO_MATCH", "CLARIFICATION", "INVALID_FOOD", "OUT_OF_SCOPE", "GREETING", "THANKS", "PRODUCT_INFO"}


def _safe_error(message, context, code: str, detail: str = "") -> dict:
    """The response when the AI cannot answer: no search, no recommendation, the stored context untouched. `error.code`: INVALID_MESSAGE | INVALID_CONTEXT | AI_TIMEOUT | AI_FAILED | AI_MALFORMED."""
    return {"contract_version": CONTRACT_VERSION, "message": message if isinstance(message, str) else "", "request_class": None, "subtype": None, "intent": [], "constraints": _empty_constraints(),
            "response_type": "ERROR", "response_key": "AI_UNAVAILABLE", "response_text": TEXTS["AI_UNAVAILABLE"], "response_action": "ERROR", "clarification": None, "safety_flags": [],
            "notices": ["AI_FAILED_SAFE"], "audit_events": [], "product_query": None, "needs_backend": False, "search_query": None, "health": None, "warning_text": None,
            "error": {"code": code, "detail": detail[:80]}, "context": context if isinstance(context, dict) else None}


def _well_formed(out) -> bool:
    return (isinstance(out, dict) and out.get("response_type") in RESPONSE_TYPES and isinstance(out.get("needs_backend"), bool) and isinstance(out.get("context"), dict)
            and (not out["needs_backend"] or out.get("product_query") is not None or isinstance(out.get("search_query"), dict)) and isinstance(out.get("state"), dict))


def run_stateless_safe(pipeline: Pipeline, message, context=None, catalog: str | None = None, timeout_s: float | None = None) -> dict:
    """`run_stateless` that cannot return an unsafe answer: invalid input, an exception in the model or the rules, a timeout or a malformed output all give the same
    non-searching ERROR response (needs_backend=false) with the input context returned unchanged, so the caller never searches on a guess and never loses the user's allergies."""
    if not isinstance(message, str):
        return _safe_error(message, context, "INVALID_MESSAGE")
    if context is not None and not isinstance(context, dict):
        return _safe_error(message, None, "INVALID_CONTEXT")
    try:
        if timeout_s:
            import concurrent.futures as cf
            ex = cf.ThreadPoolExecutor(max_workers=1)
            try:
                out = ex.submit(run_stateless, pipeline, message, context, catalog).result(timeout=timeout_s)
            finally:
                ex.shutdown(wait=False)
        else:
            out = run_stateless(pipeline, message, context, catalog)
    except Exception as e:                                # noqa: BLE001 - every failure mode ends the same way
        name = type(e).__name__
        return _safe_error(message, context, "AI_TIMEOUT" if name == "TimeoutError" else "AI_FAILED", name)
    if not _well_formed(out):
        return _safe_error(message, context, "AI_MALFORMED")
    return out
