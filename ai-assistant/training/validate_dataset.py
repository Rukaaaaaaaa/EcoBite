"""Validate Dataset V0 and print / save a quality report.

    python training/validate_dataset.py            # exit code 1 if any hard error is found

Hard errors (fail): missing fields, bad types, empty text, labels outside the schema, impossible
combinations, invalid prices, duplicates, train/validation/test leakage.
Warnings (do not fail, but read them): class imbalance, rare labels, parser disagreements.
A passing validation does NOT prove the dataset is good: it proves it is well-formed.
"""

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from common import labels as L  # noqa: E402
from common.constraints import extract_constraints, strip_accents  # noqa: E402

PROCESSED = ROOT / "dataset" / "processed"
REPORT = ROOT / "reports" / "dataset_validation.md"
SPLITS = ("train", "validation", "test")
FIELDS = {
    "id": str, "text": str, "intent": list, "meal_type": list, "max_price": (int, type(None)),
    "location": (str, type(None)), "dietary_preferences": list, "avoid": list, "health_context": list,
    "time_context": (str, type(None)), "safety_flags": list, "response_type": str,
    "caution_required": bool, "source": str, "split": str,
}
LIST_VOCAB = {
    "intent": L.INTENTS, "meal_type": L.MEAL_TYPES, "dietary_preferences": L.DIETARY_PREFERENCES,
    "avoid": L.AVOID, "health_context": L.HEALTH_CONTEXT, "safety_flags": L.SAFETY_FLAGS,
}


def norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", strip_accents(text)).strip()


def load() -> dict[str, list[dict]]:
    out = {}
    for s in SPLITS:
        path = PROCESSED / f"{s}.jsonl"
        if not path.exists():
            raise SystemExit(f"Missing {path}. Run: python dataset/build_dataset.py")
        rows = []
        for n, line in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
            try:
                rows.append(json.loads(line))
            except json.JSONDecodeError as e:
                rows.append({"_malformed": f"{path.name}:{n}: {e}"})
        out[s] = rows
    return out


def check_record(r: dict) -> list[str]:
    if "_malformed" in r:
        return [f"malformed JSON {r['_malformed']}"]
    errs = []
    for f, t in FIELDS.items():
        if f not in r:
            errs.append(f"missing field {f}")
        elif not isinstance(r[f], t) or (t is int and isinstance(r[f], bool)):
            errs.append(f"field {f} has wrong type {type(r[f]).__name__}")
    if errs:
        return errs
    if not r["text"].strip():
        errs.append("empty text")
    for f, vocab in LIST_VOCAB.items():
        bad = [v for v in r[f] if v not in vocab]
        if bad:
            errs.append(f"invalid {f} labels {bad}")
        if len(set(r[f])) != len(r[f]):
            errs.append(f"duplicate labels in {f}")
    if not r["intent"]:
        errs.append("no intent")
    if r["response_type"] not in L.RESPONSE_TYPES:
        errs.append(f"invalid response_type {r['response_type']}")
    if r["time_context"] is not None and r["time_context"] not in L.TIME_CONTEXT:
        errs.append(f"invalid time_context {r['time_context']}")
    if r["location"] is not None and r["location"] not in L.LOCATIONS:
        errs.append(f"invalid location {r['location']}")
    if r["max_price"] is not None and not (L.MIN_PRICE <= r["max_price"] <= L.MAX_PRICE):
        errs.append(f"price out of range {r['max_price']}")
    # impossible / inconsistent combinations
    if "UNKNOWN" in r["intent"]:
        if len(r["intent"]) > 1:
            errs.append("UNKNOWN mixed with other intents")
        if r["response_type"] != "UNKNOWN":
            errs.append("UNKNOWN intent must have response_type UNKNOWN")
        for f in ("max_price", "location", "time_context"):
            if r[f] is not None:
                errs.append(f"UNKNOWN must not carry {f}")
        for f in ("meal_type", "dietary_preferences", "avoid"):
            if r[f]:
                errs.append(f"UNKNOWN must not carry {f}")
    elif r["response_type"] == "UNKNOWN":
        errs.append("response_type UNKNOWN without UNKNOWN intent")
    if r["health_context"]:
        if "CAUTION_HEALTH" not in r["safety_flags"]:
            errs.append("health_context without CAUTION_HEALTH")
        if "UNKNOWN" not in r["intent"] and r["response_type"] != "CAUTION" and r["response_type"] != "INFO":
            errs.append("health_context on a food request must have response_type CAUTION")
        if not r["caution_required"]:
            errs.append("caution_required must be true when health_context is set")
    if ("ALLERGY" in r["health_context"]) != ("ALLERGY_MENTIONED" in r["safety_flags"]):
        errs.append("ALLERGY / ALLERGY_MENTIONED mismatch")
    if "MEDICAL_ADVICE_REQUEST" in r["safety_flags"] and "UNKNOWN" not in r["intent"]:
        errs.append("MEDICAL_ADVICE_REQUEST must be UNKNOWN")
    if "NON_FOOD_ITEM" in r["safety_flags"] and "UNKNOWN" not in r["intent"]:
        errs.append("NON_FOOD_ITEM must be UNKNOWN")
    if "VEGETARIAN" in r["intent"] and not {"VEGETARIAN", "VEGAN"} & set(r["dietary_preferences"]):
        errs.append("VEGETARIAN intent without vegetarian/vegan diet")
    for both in ("SPICY", "SEAFOOD"):  # wanting and avoiding the same thing in one message is contradictory
        if both in r["intent"] and both in r["avoid"]:
            errs.append(f"intent {both} contradicts avoid {both}")
    if "VEGAN" in r["dietary_preferences"] and "VEGETARIAN" in r["dietary_preferences"]:
        errs.append("VEGAN and VEGETARIAN both set")
    if r["response_type"] == "INFO" and r["intent"] != ["MYSTERY_BAG_INFO"] and "MYSTERY_BAG_INFO" not in r["intent"]:
        errs.append("INFO only valid with MYSTERY_BAG_INFO")
    if "MYSTERY_BAG_INFO" in r["intent"] and r["response_type"] not in ("INFO", "CAUTION"):
        errs.append("MYSTERY_BAG_INFO must be INFO (or CAUTION with health context)")
    return errs


def main() -> int:
    data = load()
    errors, warnings = [], []
    all_rows = [r for s in SPLITS for r in data[s]]
    for s in SPLITS:
        for r in data[s]:
            for e in check_record(r):
                errors.append(f"[{s}] {r.get('id', '?')} {r.get('text', '')[:50]!r}: {e}")
            if r.get("split") not in (None, s):
                errors.append(f"[{s}] {r.get('id')} stored split {r.get('split')} != file")

    # duplicates + leakage (accent / punctuation / case-insensitive)
    where: dict[str, list[str]] = {}
    for s in SPLITS:
        for r in data[s]:
            if "text" in r:
                where.setdefault(norm(r["text"]) or r["text"], []).append(s)
    dups = {k: v for k, v in where.items() if len(v) > 1}
    for k, v in dups.items():
        kind = "LEAKAGE across splits" if len(set(v)) > 1 else "duplicate"
        errors.append(f"{kind}: {k!r} in {v}")

    tc_file = ROOT / "tests" / "test_cases.json"
    if tc_file.exists():  # the challenge set must stay unseen
        seen = {norm(r["text"]) for r in all_rows if "text" in r}
        for c in json.loads(tc_file.read_text(encoding="utf8"))["cases"]:
            if norm(c["text"]) in seen:
                errors.append(f"LEAKAGE test_cases.json -> dataset: {c['text']!r}")

    ok_rows = [r for r in all_rows if "_malformed" not in r and not check_record(r)]
    n = len(ok_rows)
    intent_count = Counter(i for r in ok_rows for i in r["intent"])
    primary_count = Counter(r["intent"][0] for r in ok_rows)
    for i in L.INTENTS:
        if intent_count[i] < 25:
            warnings.append(f"intent {i} has only {intent_count[i]} examples (< 25)")
    if intent_count:
        hi, lo = max(intent_count.values()), min(v for v in intent_count.values() if v)
        if hi / lo > 4:
            warnings.append(f"class imbalance: largest/smallest intent ratio = {hi / lo:.1f}")
    for field, vocab in LIST_VOCAB.items():
        c = Counter(v for r in ok_rows for v in r[field])
        for label in vocab:
            if c[label] < 5 and field != "intent":
                warnings.append(f"{field}={label} has only {c[label]} examples (< 5)")
    for s in SPLITS:
        c = Counter(i for r in data[s] if "intent" in r for i in r["intent"])
        for label in L.INTENTS:
            if c[label] == 0:
                warnings.append(f"intent {label} missing from {s} split")

    # parser agreement: gold price/location vs deterministic parser (independent gold labels)
    parser_diff = []
    for r in ok_rows:
        got = extract_constraints(r["text"])
        want = {"max_price": r["max_price"], "location": r["location"]}
        if "UNKNOWN" in r["intent"]:
            want = {"max_price": None, "location": None}
            got = {"max_price": got["max_price"], "location": got["location"]}
        else:
            pass
        if got != want and "UNKNOWN" not in r["intent"]:
            parser_diff.append((r["text"], want, got))
    for t, w, g in parser_diff[:15]:
        warnings.append(f"parser disagrees with gold: {t!r} gold={w} parser={g}")

    missing = Counter()
    for r in ok_rows:
        missing["max_price"] += r["max_price"] is None
        missing["location"] += r["location"] is None
        missing["time_context"] += r["time_context"] is None
        missing["meal_type"] += not r["meal_type"]
    lines = [
        "# Dataset V0 validation report", "",
        f"Records: **{n}** valid of {len(all_rows)} "
        f"(train {len(data['train'])}, validation {len(data['validation'])}, test {len(data['test'])})",
        f"Hard errors: **{len(errors)}**    Warnings: **{len(warnings)}**", "",
        "## Examples per intent (multi-label: one record can count for several)", "",
        "| intent | all | train | validation | test | as primary |", "|---|---:|---:|---:|---:|---:|",
    ]
    for i in L.INTENTS:
        per = [sum(i in r["intent"] for r in data[s] if "intent" in r) for s in SPLITS]
        lines.append(f"| {i} | {intent_count[i]} | {per[0]} | {per[1]} | {per[2]} | {primary_count[i]} |")
    lines += ["", "## Response types", ""]
    for k, v in Counter(r["response_type"] for r in ok_rows).most_common():
        lines.append(f"- {k}: {v}")
    lines += ["", "## Label coverage", ""]
    for field in ("meal_type", "dietary_preferences", "avoid", "health_context", "safety_flags"):
        c = Counter(v for r in ok_rows for v in r[field])
        lines.append(f"- {field}: " + ", ".join(f"{k}={c[k]}" for k in LIST_VOCAB[field]))
    lines.append("- time_context: " + ", ".join(f"{k}={sum(r['time_context'] == k for r in ok_rows)}" for k in L.TIME_CONTEXT))
    lines.append(f"- records with max_price: {n - missing['max_price']}; with location: {n - missing['location']}")
    lines += ["", "## Missing values (null / empty is legitimate for optional fields)", ""]
    lines += [f"- {k} empty in {v}/{n} records" for k, v in missing.items()]
    lines += ["", "## Duplicates / leakage", "", f"- duplicate or leaked texts: {len(dups)}"]
    lines += ["", "## Invalid records", ""] + ([f"- {e}" for e in errors] or ["- none"])
    lines += ["", "## Warnings", ""] + ([f"- {w}" for w in warnings] or ["- none"])
    lines += ["", "## Parser agreement (price / location)", "",
              f"- records where the regex parser differs from the gold label: {len(parser_diff)} of {n}"]
    text = "\n".join(lines) + "\n"
    REPORT.parent.mkdir(exist_ok=True)
    REPORT.write_text(text, encoding="utf8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(text)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
