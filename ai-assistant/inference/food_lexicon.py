"""Food items, food characteristics (traits) and negation spans - the vocabulary of the health-context policy.

Patterns are written WITH diacritics. They run on the lower-cased text when it carries diacritics, and as their accent-stripped copies when the user typed
without any ("an cay", "di ung tom"): that keeps "của" (of) from being read as "cua" (crab) and "chưa" (not yet) from being read as "chua" (sour) in normal
text. Everything here is a plain lexicon: no model, no medical knowledge. It is used by inference/health_policy.py and inference/context_manager.py.
"""

from __future__ import annotations

import re
import sys
import unicodedata
from functools import lru_cache
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common.constraints import strip_accents  # noqa: E402

# item -> pattern (what the user can WANT or AVOID)
ITEMS = {
    "SHRIMP": r"\btôm\b",
    "SHELLFISH": r"\b(?:cua|ghẹ|ốc|sò|nghêu|hến|hàu|bào ngư)\b",
    "FISH": r"\bcá\b",
    "SEAFOOD": r"hải sản|đồ biển|\bmực\b|bạch tuộc",
    "BEEF": r"thịt bò|(?<!sữa )\bbò\b",
    "PORK": r"thịt heo|thịt lợn|\bheo\b|\blợn\b|sườn|ba chỉ|chả giò|xá xíu|bún chả|cơm tấm",
    "CHICKEN": r"\bgà\b",
    "MEAT": r"\bthịt\b(?! (?:bò|heo|lợn|gà|vịt|dê|cừu|chó|mèo))",
    "PEANUT": r"đậu phộng|\blạc\b",
    "TREE_NUT": r"hạt điều|hạnh nhân|óc chó|hạt dẻ|mắc ca|có hạt|đồ ăn có hạt|các loại hạt",
    "EGG": r"\btrứng\b|ốp la",
    "DAIRY": r"\bsữa\b|phô mai|yaourt|trà sữa|cà phê sữa",
    "SOY": r"đậu nành|đậu hũ|đậu phụ|tàu hũ|tào phớ",
    "GLUTEN": r"gluten|bột mì|bánh mì|\bmì\b|\bmỳ\b|bánh bao|pizza|mì ý",
    "ALCOHOL": r"\brượu\b|\bbia\b",
    "ONION_GARLIC": r"\bhành\b|\btỏi\b|hành tỏi|hành phi",
    "CILANTRO": r"rau mùi|\bngò\b",
    # characteristics that can also be avoided
    "SPICY": r"\bcay\b|\bớt\b|sa tế|kim chi|tokbokki",
    "SWEET": r"\bngọt\b|\bđường\b|\bchè\b|\bkẹo\b|trà sữa|bánh kem|\bflan\b|su kem|trung thu|nước ngọt|tráng miệng|socola",
    "OILY": r"chiên|\brán\b|dầu mỡ|nhiều dầu|nhiều mỡ|xối mỡ|\bxào\b|cơm rang|gà rán",
    "SALTY": r"\bmặn\b|\bmắm\b|\bmuối\b|cá kho|thịt kho|\bkho\b|cá khô|khô mặn",
    "SOUR": r"\bchua\b|\bchanh\b|\bgiấm\b|dưa muối|dưa cải|dưa góp|cà muối|\btắc\b",
    "COLD": r"\blạnh\b|\bđá\b|sinh tố|\bkem\b|đá bào|đá xay|mát lạnh",
    "RAW": r"đồ sống|ăn sống|cá sống|thịt sống|\bgỏi\b|\btái\b|sushi|sashimi|tiết canh|nem chua",
    "HARD_CRUNCHY": r"đồ cứng|ăn cứng|\bcứng\b|giòn|bim bim|snack|bánh quy|gặm|xương|\bmía\b",
}
INTENT_DROP = {"SPICY": ["SPICY"], "SEAFOOD": ["SEAFOOD"], "SWEET": ["DESSERT"], "MEAT": ["HIGH_PROTEIN"], "SHRIMP": [], "ALCOHOL": []}
TRAIT_ITEMS = {"SPICY", "SWEET", "OILY", "SALTY", "SOUR", "COLD", "RAW", "HARD_CRUNCHY"}      # items that are also traits of a requested food

# characteristics of what the user ASKS for (neutral descriptions, no judgement)
TRAITS = {
    "SPICY": r"\bcay\b|\bớt\b|sa tế|kim chi|tokbokki|lẩu thái",
    "SOFT_LIGHT": r"\bmềm\b|cháo|\bsúp\b|\bxúp\b|\bnhừ\b|dễ nuốt|dễ nhai|dễ tiêu|dễ ăn|nhạt\b|thanh đạm|ăn nhẹ|món nhẹ|đồ ăn nhẹ|nhẹ bụng|nhẹ nhàng|nhẹ nhẹ|\bloãng\b|\blỏng\b|cơm nhão|yến mạch|bột lọc",
    "HARD_CRUNCHY": r"giòn|\bcứng\b|\bdai\b|nhai nhiều|snack|bim bim|bánh quy|bánh tráng nướng|hạt dẻ|xương|sụn|\bmía\b|khoai tây chiên|cơm cháy",
    "SWEET": r"\bngọt\b|bánh ngọt|\bchè\b|\bkem\b|\bkẹo\b|trà sữa|tráng miệng|socola|bánh kem|\bflan\b|su kem|trung thu|nước ngọt|sinh tố bơ|đồ ngọt|bánh su",
    "COLD": r"\blạnh\b|\bđá\b|sinh tố|\bkem\b|đá bào|đá xay|mát lạnh|nước đá|trà đá|chè đá",
    "HOT_TEMP": r"\bnóng\b|nóng hổi|\blẩu\b|\bcanh\b|hot pot",
    "OILY": r"chiên|\brán\b|xối mỡ|nhiều dầu|dầu mỡ|nhiều mỡ|\bxào\b|cơm rang|gà rán|khoai tây chiên|bánh xèo|chả giò|mì xào",
    "SALTY": r"\bmặn\b|\bmắm\b|\bmuối\b|cá kho|thịt kho|\bkho\b|cá khô|khô mặn|mì tôm",
    "SOUR": r"\bchua\b|\bchanh\b|\bgiấm\b|dưa muối|dưa cải|dưa góp|cà muối|\btắc\b|nước cam|canh chua",
    "RAW": r"đồ sống|ăn sống|cá sống|thịt sống|\bgỏi\b|\btái\b|sushi|sashimi|tiết canh|nem chua",
}

NEG_WORDS = r"(?:bỏ qua|bỏ|không nên|nên tránh|không dùng|không|ko|\bk\b|đừng có|đừng|tránh|kiêng|chẳng|trừ|bị dị ứng|dị ứng|hạn chế|không thể|không muốn|không thích|cấm)"
NEG_WORDS_PLAIN = NEG_WORDS.replace("bỏ qua|bỏ|", "").replace("|cấm", "")      # typed without diacritics, "bo" is bò / bỏ / bố: no removal semantics from the lexicon
NEG_STOP = r"nhưng|mà|và|nên|vì|để|thì|lại|muốn|thèm|thích|tìm|cho|cần|hôm|tối|trưa|sáng|nay|mình|tôi|em|nhé|nha|với|rồi|cũng|còn|chỉ|nữa|đi|giúp"
_TOK = rf"(?:(?!(?:{NEG_STOP})\b)[^\s,.;!?]+\s*)"
# the speaker or the patient may stand between the negation and the food ("bác sĩ cấm TÔI ăn đồ cay"), and an allergy takes a connector ("dị ứng VỚI tôm", "dị ứng do sữa")
PRON_GAP = r"(?:(?:(?:tôi|mình|em|con|cháu|bé|anh|chị|ông|bà|bố|mẹ|ba|má|chồng|vợ|nhà)\s+){1,3}(?=(?:ăn|uống|dùng|đụng|được)\b))?"
CONNECT_GAP = r"(?:(?:với|bởi|do|vì|từ)\s+)?"
NEG_SPAN = rf"{NEG_WORDS}\s+{PRON_GAP}{CONNECT_GAP}(?:(?:cho|có|để|dùng|thêm|nêm)\s+)?{_TOK}{{1,5}}(?:(?:và|hoặc|với|cùng)\s+{_TOK}{{1,3}})?"        # "đừng gợi ý mì với bánh mì", "dị ứng sữa và trứng"
NEG_SPAN_PLAIN = NEG_SPAN.replace(NEG_WORDS, NEG_WORDS_PLAIN)


@lru_cache(maxsize=None)
def _compiled(pattern: str, plain: bool) -> re.Pattern:
    return re.compile(strip_accents(pattern) if plain else pattern)


def prep(text: str) -> tuple[str, bool]:
    """(lower-cased text, plain). plain=True: the user typed without any diacritic, so patterns are used in accent-stripped form."""
    low = unicodedata.normalize("NFC", text).lower()
    return low, all(ord(c) < 128 for c in low)


def search(pattern: str, text: str) -> bool:
    body, plain = prep(text)
    return bool(_compiled(pattern, plain).search(body))


ALLERGY_CUE = r"dị ứng|bị dị|cơ địa dị ứng"
REQUEST_CUE = r"muốn|thèm|cho (?:tôi|mình|em|bé|con)|tìm|kiếm|lấy|gợi ý|đặt|mua|cần|order|xin"
MEDICAL_CUE = r"bác sĩ|bác sỹ|bác sy|y tá|dược sĩ|thầy thuốc|chuyên gia dinh dưỡng|chỉ định của|theo chỉ định|bệnh viện"


# a denial: "không (bị) dị ứng tôm", "tôi chẳng hề dị ứng gì": says what the user is NOT allergic to, never creates a constraint
_DENY = r"(?:không|ko|chẳng|chả|chưa|đâu)\s+(?:(?:hề|bị|có|từ|còn)\s+)*(?:bị\s+)?dị ứng"


def allergy_affirmed(text: str) -> bool:
    """True when some clause declares an allergy that is not denied ("Mình dị ứng, cho tôi tôm" yes; "Mình không bị dị ứng tôm", "Tôi không dị ứng với tôm" no)."""
    body, plain = prep(text)
    cue = _compiled(ALLERGY_CUE, plain)
    deny = _compiled(_DENY, plain)
    for cs, ce in _clauses(body):
        clause = body[cs:ce]
        if cue.search(clause) and not deny.search(clause):
            return True
    return False


def _clause_of(body: str, pos: int) -> str:
    """The clause (between , ; . ! ? and a contrast word) that holds position `pos`."""
    cut = [m.end() for m in re.finditer(r"[,;.!?]|\b(?:nhưng|nhung|mà|ma)\b", body[:pos])]
    start = cut[-1] if cut else 0
    m = re.search(r"[,;.!?]|\b(?:nhưng|nhung|mà|ma)\b", body[pos:])
    return body[start: pos + m.start()] if m else body[start:]


def _clauses(body: str):
    pos = 0
    for m in re.finditer(r"[,;.!?]|\b(?:nhưng|nhung|mà|ma)\b", body):
        yield pos, m.start()
        pos = m.end()
    yield pos, len(body)


def split_negated(text: str) -> tuple[str, list[dict]]:
    """Remove negation spans ("không ăn cay", "dị ứng tôm") from the text. Returns (affirmed text, spans) where each span has
    `text`, `kind` (allergy | medical | avoid | restriction | remove | deny) and `followed_by_nua` ("không ăn cay NỮA" = a removal, not an avoidance)."""
    body, plain = prep(text)
    rx = _compiled(NEG_SPAN_PLAIN if plain else NEG_SPAN, plain)
    found = []                                                      # (start, end, span)
    for m in rx.finditer(body):
        s = m.group(0)
        head = body[m.start():m.start() + 12]
        def starts(p: str) -> bool:
            return bool(re.match(strip_accents(p) if plain else p, head))

        kind = "allergy" if starts(r"(?:bị )?dị ứng") else "restriction" if starts(r"(?:kiêng|hạn chế)") else "remove" if starts(r"bỏ") else "avoid"
        if kind == "avoid" and _compiled(_DENY, plain).match(body[m.start():m.start() + 40]):       # "không (bị) dị ứng tôm": the user says what they are NOT allergic to: no constraint
            kind = "deny"
        if kind in ("avoid", "restriction"):          # the CLAUSE decides: "không ăn được tôm do dị ứng" is an allergy, "bác sĩ cấm tôi ăn đồ cay" a medical prohibition
            clause = _clause_of(body, m.start())
            if re.search(strip_accents(ALLERGY_CUE) if plain else ALLERGY_CUE, clause):
                kind = "allergy"
            elif re.search(strip_accents(MEDICAL_CUE) if plain else MEDICAL_CUE, clause):
                kind = "medical"
        tail = body[m.end():m.end() + 14]
        nua = bool(re.match(r"\s*(?:\w+\s+){0,2}" + ("nua" if plain else "nữa") + r"\b", tail))
        found.append((m.start(), m.end(), {"text": s.strip(), "kind": kind, "followed_by_nua": nua}))
    # the allergen named BEFORE the allergy word: "Tôm làm mình dị ứng", "Ăn tôm là bị dị ứng" - a clause that holds the allergy cue and a food but no request
    cue = re.compile(strip_accents(ALLERGY_CUE) if plain else ALLERGY_CUE)
    req = re.compile(strip_accents(REQUEST_CUE) if plain else REQUEST_CUE)
    for cs, ce in _clauses(body):
        clause = body[cs:ce]
        if cue.search(clause) and not req.search(clause) and not _compiled(_DENY, plain).search(clause) and not any(a < ce and cs < b for a, b, _ in found):
            if items_in(cue.sub(" ", clause)):
                found.append((cs, ce, {"text": clause.strip(), "kind": "allergy", "followed_by_nua": False}))
    found.sort(key=lambda f: f[0])
    spans, out, last = [], [], 0
    for a, b, sp in found:
        spans.append(sp)
        out.append(body[last:a])
        last = b
    out.append(body[last:])
    return " ".join(out), spans


def items_in(text: str, only: set[str] | None = None) -> list[str]:
    body, plain = prep(text)
    return [k for k, p in ITEMS.items() if (only is None or k in only) and _compiled(p, plain).search(body)]


def traits_in(text: str) -> list[str]:
    body, plain = prep(text)
    return [k for k, p in TRAITS.items() if _compiled(p, plain).search(body)]
