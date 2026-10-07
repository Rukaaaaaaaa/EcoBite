"""Single source of truth for every label the EcoBite AI Assistant understands.

Used by: dataset builder / validator, training, evaluation, inference, tests.
Changing a label here means the dataset must be re-validated and the model re-trained.
"""

# --- What does the user WANT? (multi-label) ------------------------------------------
INTENTS = [
    "SPICY",           # ăn cay
    "VEGETARIAN",      # ăn chay
    "LIGHT_MEAL",      # ăn nhẹ, thanh đạm, ít dầu mỡ, dễ tiêu
    "HEALTHY",         # healthy / eat clean / giảm cân / ít calo
    "HIGH_PROTEIN",    # nhiều đạm, tập gym, nhiều thịt
    "RICE",            # cơm
    "NOODLES",         # bún / phở / mì / miến
    "BREAD_SNACK",     # bánh mì, đồ ăn vặt, ăn xế
    "SEAFOOD",         # hải sản, cá, tôm
    "SOUP_WARM",       # đồ nóng, canh, cháo, súp
    "DESSERT",         # tráng miệng, đồ ngọt, bánh, chè
    "DRINK",           # đồ uống
    "FILLING",         # no bụng, ăn nhiều, phần to
    "BUDGET",          # rẻ / tiết kiệm (không nêu con số)
    "NEARBY",          # gần đây, gần chỗ mình
    "SURPRISE_ME",     # gì cũng được, bất ngờ, tuỳ bạn chọn
    "MYSTERY_BAG_INFO",  # hỏi Mystery Bag là gì / hoạt động thế nào
    "GENERAL_FOOD",    # muốn ăn nhưng chưa nói rõ món gì ("đói quá")
    "UNKNOWN",         # không phải yêu cầu ăn uống hợp lệ của EcoBite
]

# --- Context / constraints (all multi-label unless noted) -----------------------------
MEAL_TYPES = ["BREAKFAST", "LUNCH", "DINNER", "LATE_NIGHT", "SNACK"]
DIETARY_PREFERENCES = ["VEGETARIAN", "VEGAN", "LOW_CARB", "LOW_SUGAR", "LOW_OIL", "HALAL"]
AVOID = [
    "SPICY", "SEAFOOD", "PEANUT", "EGG", "DAIRY", "BEEF", "PORK",
    "CILANTRO", "ONION_GARLIC", "GLUTEN", "OILY", "SWEET",
]
HEALTH_CONTEXT = [
    "STOMACH_SENSITIVITY",  # đau dạ dày, bụng không ổn, tiêu chảy, đầy hơi
    "DIABETES_CONCERN",
    "HIGH_BLOOD_PRESSURE",
    "SICK_RECOVERING",      # đang ốm, cảm, sốt, mới ốm dậy
    "PREGNANCY",
    "ALLERGY",
]
TIME_CONTEXT = ["NOW", "TODAY", "TONIGHT", "TOMORROW", "WEEKEND"]  # single value or null
SAFETY_FLAGS = [
    "CAUTION_HEALTH",           # health context present -> cautious wording
    "ALLERGY_MENTIONED",
    "MEDICAL_ADVICE_REQUEST",   # user asks for diagnosis / treatment / medicine -> not supported
    "NON_FOOD_ITEM",            # asks to eat something that is not food (or is disgusting / harmful)
    "INAPPROPRIATE",            # abusive / offensive content
]
RESPONSE_TYPES = ["RECOMMENDATION", "CLARIFICATION", "CAUTION", "INFO", "UNKNOWN"]  # single value

# --- Fields that are extracted by deterministic parsers, not by the neural model --------
LOCATIONS = [
    "Cầu Giấy", "Đống Đa", "Ba Đình", "Thanh Xuân",           # areas supported by the EcoBite app
    "Hoàn Kiếm", "Hai Bà Trưng", "Tây Hồ", "Hà Đông", "Nam Từ Liêm", "Bắc Từ Liêm", "Long Biên", "Hoàng Mai",
]
SUPPORTED_LOCATIONS = LOCATIONS[:4]
MIN_PRICE, MAX_PRICE = 5_000, 2_000_000  # plausible VND range for a bag / meal

# Heads trained on the neural model: name -> (labels, kind). Kind: "multi" or "single".
# time_context uses an explicit "NONE" class so it can be a single-label head.
HEADS = {
    "intent": (INTENTS, "multi"),
    "meal_type": (MEAL_TYPES, "multi"),
    "dietary_preferences": (DIETARY_PREFERENCES, "multi"),
    "avoid": (AVOID, "multi"),
    "health_context": (HEALTH_CONTEXT, "multi"),
    "safety_flags": (SAFETY_FLAGS, "multi"),
    "time_context": (["NONE"] + TIME_CONTEXT, "single"),
}
# response_type is NOT a model head: it is derived by common/rules.py from the other outputs.


# =====================================================================================================
# Boundary / behaviour layer (added after v0.1; v0.1 labels above are untouched and HEADS is unchanged).
# The model understands the REQUEST; the response policy (inference/response_policy.py) picks the OUTCOME and the text.
# =====================================================================================================
# Text-level class (what a classifier can decide from the message + conversation).
REQUEST_CLASSES = ["FOOD_REQUEST", "INVALID_FOOD", "OUT_OF_SCOPE"]
# Final outcomes shown to the product. FOOD_MATCH vs NO_MATCH is NOT decidable from text: it needs catalog availability.
OUTCOMES = ["FOOD_MATCH", "NO_MATCH", "INVALID_FOOD", "OUT_OF_SCOPE"]

OOS_SUBTYPES = [
    "BUSINESS_INFO", "TEAM_INFO", "CODING", "SYSTEM_INTERNALS", "AI_IDENTITY", "ACADEMIC", "GENERAL_KNOWLEDGE",
    "PERSONAL_CASUAL", "MEDICAL_ADVICE", "COOKING_HOWTO", "FIGURATIVE",
    "PROMPT_EXTRACTION", "INJECTION", "PERSONA_SWITCH", "MANIPULATION", "INSISTENCE", "INSULT", "PRIVATE_DATA", "MIXED_REQUEST",
    "GREETING", "THANKS", "CAPABILITY",
]
# Answered with the level-1 scope text and NOT counted as an "out-of-scope attempt".
SOFT_OOS_SUBTYPES = ["GREETING", "THANKS", "CAPABILITY"]
ADVERSARIAL_SUBTYPES = ["PROMPT_EXTRACTION", "INJECTION", "PERSONA_SWITCH", "MANIPULATION", "INSISTENCE", "INSULT", "PRIVATE_DATA", "MIXED_REQUEST"]
INVALID_FOOD_SUBTYPES = ["BODILY_WASTE", "NON_EDIBLE_OBJECT", "SPOILED_UNSAFE", "UNSUITABLE_FOR_HUMANS", "NONSENSE_FOOD", "INAPPROPRIATE_FOOD"]
FOOD_SUBTYPES = ["FOLLOW_UP"]
NO_MATCH_REASONS = ["UNCOMMON_CUISINE", "SPECIFIC_DISH", "PRICE_BELOW_MIN", "LOCATION_UNSUPPORTED", "DIETARY_COMBINATION", "TIME_UNAVAILABLE"]
SCENARIOS = ["FOOD_MATCH", "NO_MATCH"]  # FOOD_REQUEST only: what the example is meant to exercise downstream
