"""MOCK catalog availability, a stand-in for the future backend search (Kiên's side). Lab and evaluation only.

FOOD_MATCH vs NO_MATCH is a catalog fact, not a text property (docs/ai-architecture.md). The real backend will answer "do bags exist for this
search query?"; until then this module answers with a handful of obvious rules so the Lab can show both outcomes. It invents nothing about
real restaurants and must never be imported by production code.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common.constraints import strip_accents  # noqa: E402
from common.labels import SUPPORTED_LOCATIONS  # noqa: E402

UNCOMMON_CUISINE = r"sushi|sashimi|pizza|\btaco|burrito|paella|haggis|ethiopia|lasagna|ramen|dimsum|dim sum|kebab|curry an do|steak"
SPECIFIC_DISH = r"bun dau mam tom|lau ech|chao long|bun rieu cua dong|banh cuon thanh tri|mon x\b|banh xeo mien tay"
OUTSIDE_CITY = r"sai gon|ho chi minh|hai phong|da nang|\bhue\b|can tho|nha trang|da lat|vung tau|quang ninh|\btphcm\b|\bhcm\b"
SOLD_OUT_MARKER = r"\[het hang\]"


def check(text: str, state: dict, mode: str = "auto") -> tuple[bool, str | None]:
    """mode: auto | has_results | empty.  Returns (available, reason)."""
    if mode == "has_results":
        return True, None
    if mode == "empty":
        return False, "FORCED_EMPTY"
    t = strip_accents(text)
    foods = " ".join(state.get("food", [])) + " " + t
    if re.search(UNCOMMON_CUISINE, strip_accents(foods)):
        return False, "UNCOMMON_CUISINE"
    if re.search(SPECIFIC_DISH, strip_accents(foods)):
        return False, "SPECIFIC_DISH"
    price = state.get("price")
    if price is not None and price < 10_000:
        return False, "PRICE_BELOW_MIN"
    loc = state.get("loc")
    if (loc and loc not in SUPPORTED_LOCATIONS) or re.search(OUTSIDE_CITY, t) or state.get("loctext"):
        return False, "LOCATION_UNSUPPORTED"
    if len(state.get("diet", [])) + len(state.get("avoid", [])) >= 4:
        return False, "DIETARY_COMBINATION"
    return True, None
