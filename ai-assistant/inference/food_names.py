"""Conservative food-name resolver: 'sushi', 'cho tôi sushi', 'thèm su shi', 'sushi dưới 50k ở Cầu Giấy', 'shushi'.

A per-message neural model sees no request frame in a bare food name and says UNKNOWN. This layer recognises a message that is *only* a food name plus a
request frame plus constraints (price / place / meal / time) and nothing else, and hands the pipeline a normal sentence to understand.

Tiers (the only two ways a name is accepted)
  exact  the canonical name, its accent-less form, a listed informal form, case / repeated letters ('sushiii'), or a spacing variant ('su shi' -> 'sushi')
  typo   a listed misspelling ('shushi', 'susi') or ONE edit away from a long single-word name (>= 6 letters, unique candidate).
         A typo is never silently accepted: the pipeline asks "Bạn muốn tìm món sushi phải không?" and only a yes continues (docs/ai-behavior-spec.md section 13).

What it refuses on purpose (returns None, the normal pipeline decides)
  * any word that is not a request filler / constraint around the name ("Sushi hôm nay ngon thật", "sushi là gì", "lịch sử sushi")
  * two different foods in the message, a food inside a longer unknown phrase
  * fuzzy matching of short words (nothing under 6 letters is ever corrected by distance)
Scope rules (privacy, coding, writing, chatting ...) run BEFORE this layer, so a task verb with a food word ("viết code bán sushi") never reaches it.
"""

from __future__ import annotations

import re
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common.constraints import strip_accents  # noqa: E402

# canonical (with diacritics) -> (intents the v0.1 labels can express, extra exact forms, listed typos)
FOODS: dict[str, tuple[list[str], list[str], list[str]]] = {
    "sushi": (["GENERAL_FOOD"], ["suschi"], ["shushi", "susi", "suchi", "sushy", "sushii", "xushi", "shusi", "sussi", "sush"]),
    "sashimi": (["SEAFOOD"], [], ["sasimi", "sashimy", "sasimi"]),
    "pizza": (["GENERAL_FOOD"], ["pitza", "piza"], ["pizzza", "pizaa", "pizz", "pitsa"]),
    "hamburger": (["BREAD_SNACK"], ["burger", "humberger"], ["hambuger", "hamburgur", "hamburge"]),
    "mì ý": (["NOODLES"], ["spaghetti", "mì spaghetti"], ["spagetti", "spagheti"]),
    "ramen": (["NOODLES"], ["mì ramen"], ["ramem", "raman"]),
    "phở": (["NOODLES"], ["pho"], []),
    "bún": (["NOODLES"], [], []),
    "bún chả": (["NOODLES"], [], ["bún chã"]),
    "bún bò": (["NOODLES"], ["bún bò huế"], []),
    "hủ tiếu": (["NOODLES"], ["hu tieu"], ["hũ tiếu", "hủ tíu"]),
    "miến": (["NOODLES"], [], []),
    "cơm": (["RICE"], [], ["cớm"]),
    "cơm tấm": (["RICE"], ["cơm sườn"], ["cơm tắm"]),
    "cơm gà": (["RICE"], [], []),
    "cơm cháy": (["GENERAL_FOOD"], [], []),          # crispy rice: strips to the same letters as "cơm chay" (vegetarian) - see AMBIGUOUS
    "cháo": (["SOUP_WARM"], [], []),
    "lẩu": (["SOUP_WARM"], [], ["lấu"]),
    "gà": (["GENERAL_FOOD"], [], []),
    "gà rán": (["GENERAL_FOOD"], ["gà chiên", "gà chiên giòn"], ["gà rám"]),
    "cá": (["SEAFOOD"], [], []),
    "tôm": (["SEAFOOD"], [], []),
    "hải sản": (["SEAFOOD"], [], ["hải sãn"]),
    "bánh mì": (["BREAD_SNACK"], ["bánh mỳ"], ["bánh mi"]),
    "xôi": (["BREAD_SNACK"], [], []),
    "bánh cuốn": (["BREAD_SNACK"], [], []),
    "bánh xèo": (["BREAD_SNACK"], [], []),
    "sandwich": (["BREAD_SNACK"], ["sanwich"], ["sandwish", "sanwhich"]),
    "trà sữa": (["DRINK"], ["tra sua"], ["trà sửa", "chà sữa", "trà xữa"]),
    "cà phê": (["DRINK"], ["cafe", "café", "caphe", "cà fê"], ["cà phế", "cafee"]),
    "sinh tố": (["DRINK"], [], []),
    "nước ép": (["DRINK"], [], []),
    "chè": (["DESSERT"], [], []),
    "kem": (["DESSERT"], [], []),
    "bánh ngọt": (["DESSERT"], [], []),
    "bánh flan": (["DESSERT"], ["flan"], []),
    "salad": (["LIGHT_MEAL"], ["xa lát", "xà lách trộn"], ["salat", "sallad"]),
    "dimsum": (["BREAD_SNACK"], ["dim sum", "há cảo"], ["dimsun"]),
    "kimbap": (["RICE"], ["kim bap", "cơm cuộn"], ["kinbap"]),
    "tokbokki": (["SPICY"], ["tteokbokki", "bánh gạo cay"], ["tokbokky", "tokbokkii"]),
    "takoyaki": (["BREAD_SNACK"], [], ["takoyaky", "takoiaki"]),
    "thịt nướng": (["GENERAL_FOOD"], ["nướng"], []),
    "nem rán": (["BREAD_SNACK"], ["nem chua rán", "chả giò"], []),
    "mì": (["NOODLES"], ["mì tôm", "mì gói"], []),
    "đồ chay": (["VEGETARIAN"], ["món chay", "cơm chay"], []),
}

# tokens that may stay around the name without changing its meaning: request frame + politeness + filler
FILLER = set("""cho toi minh em anh chi muon them an hom nay mot phan suat to dia tim kiem mua lay di nhe nha nhi voi giup gium xin can order dat goi mon do doi qua
oi a ah vao ngay luon ha hen duoc khong ko co phai khong nao bua sang trua chieu toi khuya am""".split())
FILLER -= {"khong", "ko", "co", "phai", "nao"}                    # question words are NOT filler: "có sushi không?" is a question, not a request frame
FILLER |= {"hom", "nay", "troi", "thoi", "chi", "ban", "me", "lam", "cai", "coi", "tui", "e", "nho", "tu", "nhien", "nong", "thu", "ham", "hong", "da", "xiu", "du", "roi", "doi", "nhe", "on", "gium", "ho"}
FILLER -= {"on", "ho", "e"}
_PRICE = re.compile(r"\b(?:gia |muc gia |ngan sach |khoang gia )?(?:chi )?(?:co )?(?:duoi|toi da|khong qua|tam|khoang|re hon|tren|hon)?\s*\d+(?:[.,]\d+)?\s*(?:k|nghin|ngan|d|dong|tr|trieu|cu)?\b")
_QFRAME = {"co", "tui", "quan", "mon", "nao", "khong", "ko", "chua", "duoc", "xem", "may", "vai"}
_PLACE_WORDS = {"o", "tai", "gan", "khu", "vuc", "quan", "phuong", "cau", "giay", "dong", "da", "ba", "dinh", "thanh", "xuan", "hai", "trung", "hoan", "kiem", "tay", "ho", "cg"}
_QUESTION = {"gi", "sao", "the", "nao", "khong", "ko", "ma", "la", "vi", "bao", "nhieu"}


def _canon_forms():
    """stripped alias -> (display, tier)"""
    table: dict[str, tuple[str, str]] = {}
    for name, (_, forms, typos) in FOODS.items():
        for f in [name, *forms]:
            table[strip_accents(f)] = (name, "exact")
        for f in typos:
            table.setdefault(strip_accents(f), (name, "typo"))
        # a typo that equals another food's exact form must stay exact (e.g. "sush" vs nothing)
    for name, (_, forms, typos) in FOODS.items():
        for f in [name, *forms]:
            table[strip_accents(f)] = (name, "exact")
    return table


TABLE = _canon_forms()
for _n, (_i, _f, _t) in list(FOODS.items()):          # a "typo" that differs from the exact name only by diacritics IS the accent-less form: not a typo
    FOODS[_n] = (_i, _f, [x for x in _t if TABLE.get(strip_accents(x), (None, "typo"))[1] == "typo" and TABLE.get(re.sub(r"(.)\1{2,}", r"\1", strip_accents(x)), (None, "typo"))[1] == "typo"])
ORIG = {unicodedata.normalize("NFC", f.lower()) for name, (_, forms, _) in FOODS.items() for f in [name, *forms]}
ORIG_OF = {name: {unicodedata.normalize("NFC", f.lower()) for f in [name, *forms]} for name, (_, forms, _) in FOODS.items()}
# accent-stripped forms that two different foods share ("cơm cháy" / "cơm chay"): typed WITH diacritics the accents decide; typed without any, the message is ambiguous and is confirmed
AMBIGUOUS: dict[str, list[str]] = {}
for _name, _forms in ORIG_OF.items():
    for _f in _forms:
        AMBIGUOUS.setdefault(strip_accents(_f), [])
        if _name not in AMBIGUOUS[strip_accents(_f)]:
            AMBIGUOUS[strip_accents(_f)].append(_name)
AMBIGUOUS = {k: v for k, v in AMBIGUOUS.items() if len(v) > 1}
AMBIGUOUS_DEFAULT = {"com chay": "đồ chay"}
assert set(AMBIGUOUS) <= set(AMBIGUOUS_DEFAULT), "every ambiguous form needs a default to ask about: " + str(set(AMBIGUOUS) - set(AMBIGUOUS_DEFAULT))
MAX_WORDS = max(len(k.split()) for k in TABLE)
FUZZY_NAMES = {strip_accents(n): n for n in FOODS if " " not in n and len(strip_accents(n)) >= 6}


def _squash(text: str) -> str:
    return re.sub(r"(.)\1+", r"\1", text)               # every repeated letter: 'comm tam' -> 'com tam'


SQUASHED: dict[str, str | None] = {}                    # squashed exact form -> display name (None when two foods collide)
for _form, (_name, _tier) in TABLE.items():
    if _tier == "exact" and len(_form.replace(" ", "")) >= 3:
        _k = _squash(_form)
        SQUASHED[_k] = _name if SQUASHED.get(_k, _name) == _name else None


def _collapse(tok: str) -> str:
    return re.sub(r"(.)\1{2,}", r"\1", tok)             # 'sushiii' -> 'sushi', 'phoooo' -> 'pho' (3+ repeats only)


def _dist1(a: str, b: str) -> bool:
    """Damerau-Levenshtein distance exactly 1 (substitution, insertion, deletion, adjacent swap)."""
    if a == b or abs(len(a) - len(b)) > 1:
        return False
    if len(a) == len(b):
        d = [i for i in range(len(a)) if a[i] != b[i]]
        return len(d) == 1 or (len(d) == 2 and d[1] == d[0] + 1 and a[d[0]] == b[d[1]] and a[d[1]] == b[d[0]])
    s, l = (a, b) if len(a) < len(b) else (b, a)
    i = 0
    while i < len(s) and s[i] == l[i]:
        i += 1
    return s[i:] == l[i + 1:]


def _tokens(msg: str):
    return [(m.group(0), m.start(), m.end()) for m in re.finditer(r"[^\W_]+", msg)]


def _core(msg: str) -> dict | None:
    """One clause that is ONLY a food name + request frame + price / place. -> {food, tier, changed, span, accented} or None."""
    toks = _tokens(msg)
    if not toks or len(toks) > 14:
        return None
    plain = [_collapse(strip_accents(t)) for t, _, _ in toks]
    accented = strip_accents(msg) != unicodedata.normalize("NFC", msg.lower()).replace("đ", "d")
    has_q = any(p in _QUESTION and p not in FILLER for p in plain)          # a question WORD makes it a question; a bare "?" after a name ("Cơm cháy?") does not
    # leftmost-longest food span, with spacing variants ('su shi' joins to 'sushi')
    best = None
    for i in range(len(plain)):
        for n in range(min(MAX_WORDS + 1, len(plain) - i), 0, -1):
            span = plain[i:i + n]
            for form, joined in ((" ".join(span), False), ("".join(span), True)):
                if joined and n == 1:
                    continue
                hit = TABLE.get(form)
                if hit and hit[1] == "exact" and accented and len(form) <= 4 and unicodedata.normalize("NFC", " ".join(_collapse(t.lower()) for t, _, _ in toks[i:i + n])) not in ORIG:
                    hit = None          # "cả nhà" is not "cá": a short name typed without accents counts only when the whole message is typed without accents
                if hit and form in AMBIGUOUS:
                    typed = unicodedata.normalize("NFC", " ".join(t.lower() for t, _, _ in toks[i:i + n]))
                    if strip_accents(typed) != typed:           # accents were typed: they decide ("cơm cháy" is not "cơm chay")
                        pick = next((nm for nm in AMBIGUOUS[form] if typed in ORIG_OF[nm]), None)
                        hit = (pick, "exact") if pick else None
                    else:                                       # no accents: either dish - ask
                        hit = (AMBIGUOUS_DEFAULT[form], "typo")
                if hit and (best is None or n > best[1] - best[0]):
                    best = (i, i + n, hit[0], hit[1], joined or any(s != strip_accents(t) for s, (t, _, _) in zip(span, toks[i:i + n])))
            if best and best[0] == i:
                break
        if best:
            break
    if best is None:                                    # doubled letters: 'comm tấm', 'phoo' -> the same name, but never silently (tier typo)
        sq = [_squash(p) for p in plain]
        for i in range(len(sq)):
            for n in range(min(MAX_WORDS, len(sq) - i), 0, -1):
                name = SQUASHED.get(" ".join(sq[i:i + n]))
                if name and len("".join(sq[i:i + n])) > 3 and sq[i:i + n] != plain[i:i + n]:
                    best = (i, i + n, name, "typo", True)
                    break
            if best:
                break
    if best is None:                                    # one-edit typo of a long single-word name, unique candidate
        cands = []
        for i, p in enumerate(plain):
            if len(p) >= 6 and p not in TABLE:
                cands += [(i, name) for key, name in FUZZY_NAMES.items() if key[0] == p[0] and _dist1(p, key)]
        if len({n for _, n in cands}) != 1 or len({i for i, _ in cands}) != 1:
            return None
        i, name = cands[0]
        best = (i, i + 1, name, "typo", True)
    a, b, name, tier, changed = best
    rest = plain[:a] + plain[b:]
    left, right = plain[:a], plain[b:]
    # availability question "Có phở không bạn?", "Có túi nào có sushi không?": a request in question form, but only in this exact shape
    qframe = bool(left and right and "co" in left and (left.index("co") == 0 or left[left.index("co") - 1] not in ("toi", "minh", "em", "tui")) and right[0] in ("khong", "ko", "chua", "duoc") and all(w in FILLER or w in _QFRAME for w in rest))
    if has_q and not qframe:
        return None
    # everything else must be frame / constraint
    rest_text = " ".join(rest)
    rest_text = _PRICE.sub(" ", rest_text)
    rest_text = re.sub(r"\b(?:sang|trua|chieu|toi|khuya|ngay) mai\b", " ", rest_text)      # 'sáng mai' is a time; a bare 'mai' (phô mai) is not filler
    for w in rest_text.split():
        if w in FILLER or w in _PLACE_WORDS or (qframe and w in _QFRAME):
            continue
        return None
    if not qframe and any(w in _QUESTION for w in rest_text.split() if w not in FILLER):
        return None
    # a second, different food in the message -> not a single-name request
    for j, p in enumerate(plain):
        if a <= j < b:
            continue
        for n in (2, 1):
            hit = TABLE.get(" ".join(plain[j:j + n]))
            if hit and hit[0] != name:
                return None
    return {"food": name, "tier": tier, "changed": bool(changed), "span": (toks[a][1], toks[b - 1][2]), "accented": accented}


CLAUSE_SPLIT = re.compile(r"[,;.!]+|\s(?:và|nhưng|mà|rồi|thì)\s|\s(?:va|nhung|ma|roi|thi)\s", re.I)


def _benign(seg: str) -> bool:
    """A clause next to the food clause that adds a constraint and no other request: avoidance, health statement, diet, price / place, pure politeness."""
    import food_lexicon as F
    import health_policy as HP
    plain = strip_accents(seg)
    words = [w for w in _PRICE.sub(" ", plain).split() if w not in FILLER and w not in _PLACE_WORDS]
    if not words:
        return True
    if "?" in seg:
        return False
    clean, spans = F.split_negated(seg)
    if spans and not [w for w in strip_accents(clean).split() if w not in FILLER and w not in {"nhung", "ma", "nua"}]:
        return True
    return bool(HP.detect_groups(seg) or HP.detect_diets(seg))


def resolve(msg: str) -> dict | None:
    """-> {food, intents, tier, changed, span, rewritten} or None.  `rewritten` is the message with the name replaced by its canonical form (a normal sentence
    for the model).  Other clauses ("tôi dị ứng tôm", "nhưng không cay", "tôi bị đau dạ dày") may stay, but only constraints: they are kept verbatim."""
    if not msg or len(msg) > 160:
        return None
    parts, last = [], 0
    for m in CLAUSE_SPLIT.finditer(msg):
        parts.append((last, m.start()))
        last = m.end()
    parts.append((last, len(msg)))
    hits, others = [], []
    for st, en in parts:
        seg = msg[st:en]
        if not seg.strip():
            continue
        r = _core(seg)
        (hits if r else others).append((st, r) if r else seg)
    if len(hits) != 1 or not all(_benign(seg) for seg in others):
        return None
    off, r = hits[0]
    name, start, end = r["food"], off + r["span"][0], off + r["span"][1]
    typed_plain = strip_accents(msg) == unicodedata.normalize("NFC", msg.lower()).replace("đ", "d")      # a message typed without accents keeps its alphabet (mixed text confuses the lexicons)
    rewritten = msg[:start] + (strip_accents(name) if typed_plain else name) + msg[end:]
    return {"food": name, "intents": list(FOODS[name][0]), "tier": r["tier"], "changed": r["changed"], "span": (start, end), "rewritten": rewritten.strip()}


OPEN_PHRASE = re.compile(r"\b(?:(?:khong|chua) biet |chua nghi ra )?(?:nen )?an (?:cai |mon )?(?:gi|j)(?: day| bay gio| nhi| ta| cung duoc)?\b")
OPEN_ALLOWED = (FILLER - {"do", "nhe"}) | _PLACE_WORDS | {"bay", "gio"}


def open_request(msg: str) -> bool:
    """"Hôm nay ăn gì?", "ăn gì đây", "Tôi không biết ăn gì": an open-ended request (approved: it may be answered with a recommendation, not a slot interview).
    Only that phrase + request frame + price / place; "ăn gì đó nhẹ", "ăn gì cay cay" carry a preference and go the normal way."""
    if not msg or len(msg) > 120:
        return False
    plain = " ".join(strip_accents(msg).replace("?", " ").replace(",", " ").replace(".", " ").replace("!", " ").split())
    m = OPEN_PHRASE.search(plain)
    if not m:
        return False
    rest = _PRICE.sub(" ", (plain[:m.start()] + " " + plain[m.end():]))
    return all(w in OPEN_ALLOWED for w in rest.split())


YES_RE = re.compile(r"^\s*(?:vâng|dạ|ừ|ừm|uh|uhm|ok|oke|okay|đúng|đúng rồi|đúng vậy|phải|phải rồi|chuẩn|chính xác|yes|y|có|có chứ|ừ đúng rồi|đúng thế)\s*[.!]*\s*$", re.I)
NO_RE = re.compile(r"^\s*(?:không|ko|không phải|không phải vậy|sai|sai rồi|no|nope|không đúng|đâu phải|k)\s*[.!]*\s*$", re.I)


def confirm_text(food: str) -> str:
    return f"Bạn muốn tìm món {food} phải không?"
