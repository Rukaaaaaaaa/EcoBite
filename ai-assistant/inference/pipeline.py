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
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "inference"))

import context_manager as CM  # noqa: E402
import mock_catalog  # noqa: E402
import scope_rules  # noqa: E402
from common import labels_v02 as V  # noqa: E402
from common.constraints import strip_accents  # noqa: E402
from common.dialogue_state import apply_ops, canonical, check_invariants, new_state, next_action, state_to_spec  # noqa: E402
from baseline import slot_hints  # noqa: E402
from response_policy import PolicyState, decide  # noqa: E402

RESPONSE_TYPES = ["FOOD_MATCH", "NO_MATCH", "CLARIFICATION", "INVALID_FOOD", "OUT_OF_SCOPE", "GREETING", "THANKS", "PRODUCT_INFO"]
CONTEXT_OPERATIONS = ["ADD", "REMOVE", "CHANGE", "KEEP", "RESET", "REFERENCE", "UNCLEAR", "NONE"]
MAX_CHARS = 500
CONTRACT_VERSION = "lab-0.1"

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
CONTRADICTION = [
    r"chay (nhung|ma|but).{0,30}(thit|bo\b|ga\b|heo|ca\b)", r"(thit|bo\b|ga\b|heo).{0,25}(nhung|ma).{0,15}(an )?chay",
    r"cay nhung (khong|ko) (duoc )?cay|khong cay nhung (that )?cay", r"(re|duoi \d+ ?k?|gia re).{0,15}(nhung|ma).{0,25}(sang|dat|cao cap|xin|nha hang 5 sao)",
    r"(sang|cao cap|dat).{0,15}(nhung|ma).{0,20}(re|duoi \d)",
]


@dataclass
class Session:
    state: dict = field(default_factory=new_state)
    policy: PolicyState = field(default_factory=PolicyState)
    results_shown: bool = False
    pending: str = ""           # slots asked in the last clarification (letters)
    turn: int = 0

    def to_dict(self) -> dict:
        """JSON-serialisable form: this is the `context` object of docs/model-contract.md."""
        return {"state": canonical(self.state), "oos_streak": self.policy.oos_streak, "results_shown": self.results_shown, "pending": self.pending, "turn": self.turn}

    @classmethod
    def from_dict(cls, d: dict | None) -> "Session":
        if not d:
            return cls()
        st = new_state()
        st.update(d.get("state") or {})
        return cls(state=st, policy=PolicyState(int(d.get("oos_streak", 0))), results_shown=bool(d.get("results_shown", False)), pending=d.get("pending", ""), turn=int(d.get("turn", 0)))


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
                "context_ops": [], "reference": None, "response_type": None, "response_key": None, "response_text": None, "clarification": None, "safety_flags": [],
                "notices": [], "needs_backend": False, "search_query": None, "state": canonical(s.state), "state_spec": state_to_spec(s.state),
                "trace": {"rule": None, "understander": getattr(self.u, "name", type(self.u).__name__), "rules_enabled": self.use_rules, "availability": None, "catalog_reason": None}}

    def _finish(self, out: dict, s: Session) -> dict:
        out["state"] = canonical(s.state)
        out["state_spec"] = state_to_spec(s.state)
        out["turn"] = s.turn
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
        s.turn += 1
        msg = (message or "").strip()
        out = self._base(msg[:MAX_CHARS], s)
        if len(msg) > MAX_CHARS:
            out["notices"].append("TRUNCATED_INPUT")
            msg = msg[:MAX_CHARS]
        if not re.search(r"[^\W_]", msg):
            out.update(request_class="OUT_OF_SCOPE", subtype="EMPTY", response_type="CLARIFICATION", response_key="EMPTY", response_text=TEXTS["EMPTY"])
            out["clarification"] = {"slots": [], "reason": "EMPTY_INPUT"}
            out["trace"]["rule"] = "empty_input"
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
        if not (cm["ops"] or cm["reference"]):
            return None
        if not active and not cm["reference"]:      # with no food conversation only a dangling reference ("Cho tôi món đó") is a food message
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
        out["context_operation"], out["context_ops"], out["reference"] = cm["operation"], cm["ops"], cm["reference"]
        # the message's own avoidances = what the context manager accepted (it cleans the avoid head: "Không cay." fires CILANTRO / SWEET too)
        out["constraints"]["avoid"] = [o[len("+avoid:"):] for o in cm["ops"] if o.startswith("+avoid:")]
        out["constraints"]["dietary_preferences"] = sorted(set(out["constraints"]["dietary_preferences"]) | {o[len("+diet:"):] for o in cm["ops"] if o.startswith("+diet:")})
        out["trace"]["context_notes"] = cm["notes"]
        s.policy = PolicyState(0)
        if cm["reference"]:
            out["subtype"] = "REFERENCE"
        if cm["dangling"]:
            out.update(response_type="CLARIFICATION", response_key="DANGLING", response_text=TEXTS["DANGLING"])
            out["clarification"] = {"slots": ["referent"], "reason": "DANGLING_REFERENCE"}
            s.pending = "r"
            return self._finish(out, s)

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

        if cm["reference"] and s.results_shown:                 # valid reference: the backend resolves it against the shown results
            out.update(response_type="FOOD_MATCH", response_key="FOOD_MATCH", needs_backend=True, search_query=canonical(s.state))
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
