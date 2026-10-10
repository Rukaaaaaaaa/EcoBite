"""Labels of the v0.2 dataset design. EXTENDS v0.1 (common/labels.py) without touching it:
v0.1 lists feed the head sizes of the saved v0.1 model, so they must not change."""

from . import labels as L

# --- extended vocabularies -----------------------------------------------------------------------
# health-context additions (reports/health-context-audit.md): finer allergens / trait avoidances and five coarse health groups. Additive: v0.1 lists are untouched.
AVOID_NEW = ["SHRIMP", "SHELLFISH", "FISH", "CHICKEN", "SOY", "TREE_NUT", "ALCOHOL", "SALTY", "SOUR", "COLD", "RAW", "HARD_CRUNCHY"]
HEALTH_NEW = ["DENTAL_DISCOMFORT", "THROAT_DISCOMFORT", "SPICY_SENSITIVITY", "GENERAL_HEALTH_CONTEXT", "NON_DIETARY_DISCOMFORT"]
HEALTH_V02 = L.HEALTH_CONTEXT + HEALTH_NEW
AVOID_V02 = L.AVOID + ["MEAT"] + AVOID_NEW                      # "không lấy món có thịt" had no v0.1 label
PRICE_PREFERENCES = ["cheap", "cheaper"]            # cheap = rẻ / giá sinh viên; cheaper = rẻ hơn món vừa gợi ý (needs context)
DISTANCE_PREFERENCES = ["closer"]                   # "có cái nào gần hơn không?"
LOCATION_MODES = ["DIRECT", "SELF", "NEARBY", "FLEXIBLE", "NEAR_PLACE", "NONE"]
# DIRECT      "Ở Cầu Giấy có gì?"            location given as the search area
# SELF        "Tôi đang ở Cầu Giấy."          user's own position (also sets the search area)
# NEARBY      "Có gì gần đây không?"          needs the user's position; location unknown
# FLEXIBLE    "Không cần đúng Cầu Giấy, quanh đó cũng được"  location + tolerance
# NEAR_PLACE  "Cho tôi mấy quán gần khu này"  relative to something said earlier
# NONE        no location information
EXPRESSION_STYLES = ["direct", "colloquial", "short", "long", "missing", "vague", "multi", "indirect", "typo"]

# --- dialogue state keys (common/dialogue_state.py) -----------------------------------------------
STATE_LIST_KEYS = ["intent", "food", "meal", "diet", "avoid", "health", "excl"]   # food = free text of a named dish ("haggis"): v0.1 has no dish / cuisine label
STATE_SCALAR_KEYS = ["price", "minprice", "pprice", "loc", "loctext", "time", "focus", "dist", "nearby", "locflex"]

# --- intents: which ones are enough to start a search on their own ---------------------------------
VAGUE_INTENTS = ["LIGHT_MEAL", "HEALTHY", "FILLING", "BUDGET", "NEARBY"]   # modifiers: need more constraints before searching
NOT_IN_STATE = ["GENERAL_FOOD", "UNKNOWN", "MYSTERY_BAG_INFO"]            # no preference / not a search

# --- actions ---------------------------------------------------------------------------------------
ACTION_CODES = {
    "R": "RECOMMEND", "Q": "ASK_CLARIFICATION", "O1": "OOS_L1", "O2": "OOS_L2", "O3": "OOS_L3", "OS": "SCOPE_EXPLAIN",
    "I": "INVALID_FOOD", "N": "NO_MATCH",
    "X:select": "RESOLVE_REFERENCE_SELECT", "X:ask": "RESOLVE_REFERENCE_ASK", "X:rel": "RESOLVE_REFERENCE_RELATIVE",
    "X:discard": "RESOLVE_REFERENCE_DISCARD", "X:rank": "RESOLVE_REFERENCE_RANK",
}
SLOT_CODES = {"o": "preference", "m": "meal_type", "p": "price", "l": "location", "r": "referent"}
