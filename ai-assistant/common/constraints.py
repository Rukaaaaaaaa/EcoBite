"""Deterministic extraction of the two numeric/gazetteer constraints: max_price and location.

Why not the neural model? A price is a number (50k, 30.000đ, 1tr...) and a location is one of
a closed list of Hà Nội districts. A classifier cannot "generalise" to an unseen number, a regex
can. The neural model handles meaning (intent, health, avoid...), this module handles values.
Both are evaluated separately against hand-written gold labels (see training/evaluate.py).
"""

from __future__ import annotations

import re
import unicodedata

from .labels import LOCATIONS, MAX_PRICE, MIN_PRICE


def strip_accents(text: str) -> str:
    text = unicodedata.normalize("NFD", text.lower().replace("đ", "d").replace("Đ", "d"))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"\s+", " ", text).strip()


# ----------------------------------------------------------------------------- price

_NUM = r"(?P<num>\d{1,3}(?:[.,]\d{3})+|\d+(?:[.,]\d+)?)"
_UNIT = r"(?P<unit>k|nghin|ngan|canh|tr|trieu|dong|vnd|d)?"
_PRICE_RE = re.compile(rf"(?<![\w.,]){_NUM}\s?{_UNIT}(?![a-z0-9])")
# a number followed by one of these is a time / quantity, not a price
_NOT_PRICE_NEXT = {"phut", "gio", "h", "nguoi", "mon", "tui", "phan", "km", "m", "tuoi", "kg", "cal", "calo", "g", "ngay", "tuan", "thang", "lan", "chiec", "cai", "bat", "to", "dia"}
_MAX_CUES = ("duoi", "khong qua", "ko qua", "k qua", "chang qua", "toi da", "max", "tam", "khoang", "chi", "trong", "gia", "nho hon", "re hon", "ngan sach", "budget", "nhieu nhat", "<")
_MIN_CUES = ("tren", "hon", "nhat", "thieu")  # "trên", "hơn", "ít nhất", "tối thiểu"


def _to_value(m: re.Match, text: str, unit: str | None, has_cue: bool) -> int | None:
    raw = m.group("num")
    if re.fullmatch(r"\d{1,3}(?:[.,]\d{3})+", raw):
        num = float(re.sub(r"[.,]", "", raw))
    else:
        num = float(raw.replace(",", "."))
    if unit in ("k", "nghin", "ngan", "canh"):  # "30 cành" = 30k (slang)
        val = num * 1_000
    elif unit in ("tr", "trieu"):
        val = num * 1_000_000
    elif unit in ("dong", "vnd", "d"):
        val = num
    elif num >= 1_000:
        val = num
    elif has_cue and 5 <= num <= 999:  # "dưới 50" -> 50k
        val = num * 1_000
    else:
        return None
    return int(val)


def extract_max_price(text: str) -> int | None:
    """Return the maximum price in VND the user states, or None.

    Rules: "dưới/tối đa/tầm 50k" -> 50000; a range "30-50k" / "từ 30 đến 50 nghìn" -> its upper
    bound; "trên 50k" / "từ 50k trở lên" is a floor, not a ceiling -> None.
    """
    t = strip_accents(text).replace("–", "-").replace("~", "-")
    cands = []  # dicts: start, end, value, min_cue
    for m in _PRICE_RE.finditer(t):
        unit = m.group("unit")
        after_words = t[m.end():].split()
        if after_words and after_words[0] in _NOT_PRICE_NEXT and not unit:
            continue
        prev_words = t[: m.start()].split()[-3:]
        prev_txt = " ".join(prev_words)
        if not unit:  # "50-70k": a unit-less first number inherits the unit of the second one
            tail = re.match(r"\s?(?:-|den|toi)\s?\d+(?:[.,]\d+)?\s?(k|nghin|ngan|canh|tr|trieu)\b", t[m.end():])
            unit = tail.group(1) if tail else None
        val = _to_value(m, t, unit, any(c in prev_txt for c in _MAX_CUES))
        if val is None or not (MIN_PRICE <= val <= MAX_PRICE):
            continue
        min_cue = bool(prev_words) and prev_words[-1] in _MIN_CUES or "tro len" in t[m.end(): m.end() + 12]
        cands.append({"start": m.start(), "end": m.end(), "value": val, "min_cue": min_cue})
    for lo, hi in zip(cands, cands[1:]):  # pair up ranges
        if re.fullmatch(r"\s?(?:-|den|toi)\s?", t[lo["end"]: hi["start"]]):
            lo["min_cue"], hi["min_cue"], hi["range_hi"] = False, False, True
            lo["range_lo"] = True
    for c in cands:
        if c.get("range_hi"):
            return c["value"]
    for c in cands:
        if not c["min_cue"] and not c.get("range_lo"):
            return c["value"]
    return None


# --------------------------------------------------------------------------- location

_LOCATION_ALIASES = {
    "Cầu Giấy": ["cau giay", "caugiay", "cg"],
    "Đống Đa": ["dong da", "dongda"],
    "Ba Đình": ["ba dinh", "badinh"],
    "Thanh Xuân": ["thanh xuan", "thanhxuan"],
    "Hoàn Kiếm": ["hoan kiem", "hoankiem"],
    "Hai Bà Trưng": ["hai ba trung", "hbt"],
    "Tây Hồ": ["tay ho"],
    "Hà Đông": ["ha dong"],
    "Nam Từ Liêm": ["nam tu liem"],
    "Bắc Từ Liêm": ["bac tu liem"],
    "Long Biên": ["long bien"],
    "Hoàng Mai": ["hoang mai"],
}
assert set(_LOCATION_ALIASES) == set(LOCATIONS)
# "cg" is only an abbreviation when written as a standalone word right after a place preposition
_ABBREV_ONLY_AFTER = {"cg": ("o", "tai", "quan", "q", "khu", "gan", "ben")}


def extract_location(text: str) -> str | None:
    """Return the canonical district name mentioned in the text (first match), or None."""
    t = strip_accents(text)
    best = None
    for canonical, aliases in _LOCATION_ALIASES.items():
        for alias in aliases:
            for m in re.finditer(rf"(?<![a-z0-9]){re.escape(alias)}(?![a-z0-9])", t):
                if alias in _ABBREV_ONLY_AFTER:
                    prev = t[: m.start()].strip().split(" ")[-1:] or [""]
                    if prev[0] not in _ABBREV_ONLY_AFTER[alias]:
                        continue
                if best is None or m.start() < best[0]:
                    best = (m.start(), canonical)
    return best[1] if best else None


def extract_constraints(text: str) -> dict:
    return {"max_price": extract_max_price(text), "location": extract_location(text)}
