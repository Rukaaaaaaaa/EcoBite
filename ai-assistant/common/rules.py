"""Deterministic rules shared by the dataset builder and by inference (so they cannot drift)."""


def derive_response_type(intents: list[str], health_context: list[str], has_constraint: bool) -> str:
    """has_constraint = price / location / avoid / dietary preference present (meal & time do not count)."""
    if "UNKNOWN" in intents:
        return "UNKNOWN"
    if health_context:
        return "CAUTION"
    if "MYSTERY_BAG_INFO" in intents:
        return "INFO"
    if intents == ["GENERAL_FOOD"] and not has_constraint:
        return "CLARIFICATION"
    return "RECOMMENDATION"
