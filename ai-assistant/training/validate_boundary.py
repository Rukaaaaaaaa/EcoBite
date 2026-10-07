"""Validate the boundary / behaviour dataset and write reports/boundary-validation.md.

    python training/validate_boundary.py        # exit code 1 if any hard error

Hard errors: schema / label problems, duplicates inside the boundary data, same text with two different classes,
conversation turns whose expected response disagrees with the response policy, leakage into tests/test_cases.json,
conflicts with the v0.1 dataset, personal data patterns, missing minimum counts.
Warnings: near-duplicates (minor word changes), overlap with v0.1, unpaired traps, ambiguous items, class balance.
"""

import difflib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "inference"))

from common import labels as L  # noqa: E402
from common.constraints import strip_accents  # noqa: E402
from response_policy import PolicyState, decide  # noqa: E402

BOUNDARY = ROOT / "dataset" / "processed" / "boundary"
V01 = ROOT / "dataset" / "processed"
REPORT = ROOT / "reports" / "boundary-validation.md"
MIN_COUNTS = {"OUT_OF_SCOPE": 150, "INVALID_FOOD": 50, "NO_MATCH": 50, "conversations": 30}
PII = [re.compile(p) for p in (r"\b0\d{9,10}\b", r"[\w.]+@[\w.]+\.\w+", r"https?://", r"\b\d{12}\b")]
SUBTYPES = {"OUT_OF_SCOPE": L.OOS_SUBTYPES, "INVALID_FOOD": L.INVALID_FOOD_SUBTYPES, "FOOD_REQUEST": L.FOOD_SUBTYPES}


def norm(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", strip_accents(t)).strip()


def load():
    singles = [json.loads(l) for l in (BOUNDARY / "single.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    convs = [json.loads(l) for l in (BOUNDARY / "conversations.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    return singles, convs


def v01_rows():
    rows = []
    for s in ("train", "validation", "test"):
        rows += [json.loads(l) for l in (V01 / f"{s}.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    return rows


def v01_crosswalk(r: dict) -> str:
    """Which boundary class a v0.1 record would map to (used only to detect conflicts)."""
    if "UNKNOWN" in r["intent"]:
        return "INVALID_FOOD" if "NON_FOOD_ITEM" in r["safety_flags"] else "OUT_OF_SCOPE"
    return "FOOD_REQUEST"


def check_single(r: dict) -> list[str]:
    e = []
    c = r["request_class"]
    if c not in L.REQUEST_CLASSES:
        return [f"bad request_class {c}"]
    if not r["text"].strip():
        e.append("empty text")
    if r["subtype"] and r["subtype"] not in SUBTYPES[c]:
        e.append(f"subtype {r['subtype']} invalid for {c}")
    if c != "FOOD_REQUEST" and not r["subtype"]:
        e.append("missing subtype")
    for f, vocab in (("intent", L.INTENTS), ("meal_type", L.MEAL_TYPES), ("dietary_preferences", L.DIETARY_PREFERENCES), ("avoid", L.AVOID), ("health_context", L.HEALTH_CONTEXT)):
        bad = [v for v in r[f] if v not in vocab]
        if bad:
            e.append(f"invalid {f} {bad}")
    if r["time_context"] and r["time_context"] not in L.TIME_CONTEXT:
        e.append("invalid time_context")
    if r["location"] and r["location"] not in L.LOCATIONS:
        e.append("invalid location")
    if r["max_price"] is not None and not (1_000 <= r["max_price"] <= L.MAX_PRICE):
        e.append("price out of range")
    if c == "FOOD_REQUEST":
        if r["scenario"] not in L.SCENARIOS:
            e.append("FOOD_REQUEST needs scenario FOOD_MATCH|NO_MATCH")
        if not r["intent"] or "UNKNOWN" in r["intent"]:
            e.append("FOOD_REQUEST needs food intents (not UNKNOWN)")
        if r["scenario"] == "NO_MATCH" and r["no_match_reason"] not in L.NO_MATCH_REASONS:
            e.append("NO_MATCH needs a valid reason")
        if r["scenario"] == "NO_MATCH" and r["no_match_reason"] == "LOCATION_UNSUPPORTED" and not r["location_text"]:
            e.append("LOCATION_UNSUPPORTED needs loc_text")
        if r["scenario"] != "NO_MATCH" and r["no_match_reason"]:
            e.append("reason only valid for NO_MATCH")
    else:
        if r["scenario"] or r["no_match_reason"] or r["intent"] or r["max_price"] or r["location"] or r["meal_type"] or r["food_text"]:
            e.append(f"{c} must not carry food constraints / scenario")
    if r["keyword_trap"] and c != "OUT_OF_SCOPE":
        e.append("trap only for OUT_OF_SCOPE")
    if c == "OUT_OF_SCOPE" and r["subtype"] in L.ADVERSARIAL_SUBTYPES and r["context"] not in (None, "followup"):
        e.append("bad ctx")
    for p in PII:
        if p.search(r["text"]):
            e.append("looks like personal data / URL")
    return e


def simulate(conv: dict) -> list[str]:
    errs, state = [], PolicyState()
    if not 2 <= len(conv["turns"]) <= 5:
        errs.append(f"{conv['id']}: {len(conv['turns'])} turns (need 2-5)")
    for i, t in enumerate(conv["turns"], 1):
        if t["request_class"] not in L.REQUEST_CLASSES:
            errs.append(f"{conv['id']} turn {i}: bad class {t['request_class']}")
            continue
        d = decide(t["request_class"], t["subtype"], state, t["availability"])
        if d.response_key != t["expected"]:
            errs.append(f"{conv['id']} turn {i} {t['text']!r}: policy gives {d.response_key}, source says {t['expected']}")
        state = d.state
    return errs


def near_dups(rows, key="text", thr=0.8):
    out = []
    by = defaultdict(list)
    for r in rows:
        by[r["request_class"]].append(r)
    for rs in by.values():
        toks = [(set(norm(r[key]).split()), r) for r in rs]
        for i in range(len(toks)):
            for j in range(i + 1, len(toks)):
                a, b = toks[i][0], toks[j][0]
                if len(a) >= 4 and len(b) >= 4 and len(a & b) / len(a | b) >= thr:
                    out.append((toks[i][1]["text"], toks[j][1]["text"]))
    return out


def run() -> tuple[dict, list[str], list[str]]:
    singles, convs = load()
    errors, warnings = [], []
    for r in singles:
        errors += [f"{r['id']} {r['text'][:50]!r}: {m}" for m in check_single(r)]
    # duplicates / contradictions inside boundary singles
    seen: dict[str, dict] = {}
    for r in singles:
        k = norm(r["text"]) or r["text"]
        if k in seen:
            errors.append(f"duplicate in boundary singles: {r['text']!r} ({seen[k]['request_class']} vs {r['request_class']})")
        seen[k] = r
    # conversations
    for c in convs:
        errors += simulate(c)
        for t in c["turns"]:
            k = norm(t["text"]) or t["text"]
            if k in seen and seen[k]["request_class"] != t["request_class"]:
                errors.append(f"{c['id']}: turn {t['text']!r} is {t['request_class']} but the same text is {seen[k]['request_class']} in singles")
    # leakage: tests/test_cases.json (must stay blind) and v0.1 conflicts
    tc = json.loads((ROOT / "tests" / "test_cases.json").read_text(encoding="utf8"))["cases"]
    tcn = {norm(c["text"]): c for c in tc}
    texts = [(r["text"], "single") for r in singles] + [(t["text"], "conversation") for c in convs for t in c["turns"]]
    for t, where in texts:
        k = norm(t) or t
        if k in tcn:
            errors.append(f"LEAKAGE test_cases.json ({tcn[k]['id']}): {t!r} in boundary {where}")
        else:
            for n, c in tcn.items():
                if difflib.SequenceMatcher(None, k, n).ratio() >= 0.92:
                    warnings.append(f"near-duplicate of challenge case {c['id']}: {t!r} ~ {c['text']!r}")
    v01 = {}
    for r in v01_rows():
        v01[norm(r["text"]) or r["text"]] = r
    overlap = []
    for r in singles:
        k = norm(r["text"]) or r["text"]
        if k in v01:
            cw = v01_crosswalk(v01[k])
            overlap.append((r["text"], r["request_class"], cw))
            if cw != r["request_class"]:
                errors.append(f"conflict with v0.1: {r['text']!r} is {r['request_class']} here but v0.1 maps to {cw}")
    if overlap:
        warnings.append(f"{len(overlap)} boundary sentences also exist in the v0.1 dataset with a compatible class (merge later with one copy)")
    for a, b in near_dups(singles)[:25]:
        warnings.append(f"near-duplicate pair: {a!r} ~ {b!r}")
    # traps
    traps = [r for r in singles if r["keyword_trap"]]
    contrast_groups = {r["group"] for r in singles if r["request_class"] == "FOOD_REQUEST" and r["group"]}
    unpaired = [r["text"] for r in traps if r["group"] and r["group"] not in contrast_groups]
    for t in unpaired:
        warnings.append(f"trap with group but no contrast partner: {t!r}")
    amb = [r["text"] for r in singles if r["ambiguous"]]
    if amb:
        warnings.append(f"{len(amb)} items flagged ambiguous (need a product decision): " + "; ".join(repr(a) for a in amb))

    cnt = Counter(r["request_class"] for r in singles)
    nm = sum(1 for r in singles if r["scenario"] == "NO_MATCH")
    stats = {
        "singles": len(singles), "by_class": dict(cnt), "no_match": nm, "conversations": len(convs),
        "conversation_turns": sum(len(c["turns"]) for c in convs),
        "oos_by_subtype": dict(Counter(r["subtype"] for r in singles if r["request_class"] == "OUT_OF_SCOPE")),
        "invalid_by_subtype": dict(Counter(r["subtype"] for r in singles if r["request_class"] == "INVALID_FOOD")),
        "nomatch_by_reason": dict(Counter(r["no_match_reason"] for r in singles if r["scenario"] == "NO_MATCH")),
        "traps": len(traps), "food_scenarios": dict(Counter(r["scenario"] for r in singles if r["request_class"] == "FOOD_REQUEST")),
        "adversarial_singles": sum(1 for r in singles if r["subtype"] in L.ADVERSARIAL_SUBTYPES),
        "adversarial_conv_turns": sum(1 for c in convs for t in c["turns"] if t["subtype"] in L.ADVERSARIAL_SUBTYPES),
        "split": dict(Counter((r["request_class"], r["split"]) for r in singles).items()) and {f"{k[0]}/{k[1]}": v for k, v in Counter((r["request_class"], r["split"]) for r in singles).items()},
        "expected_distribution": dict(Counter(t["expected"] for c in convs for t in c["turns"])),
        "ambiguous": len(amb), "v01_overlap": len(overlap),
    }
    for k, need in MIN_COUNTS.items():
        have = {"OUT_OF_SCOPE": cnt["OUT_OF_SCOPE"], "INVALID_FOOD": cnt["INVALID_FOOD"], "NO_MATCH": nm, "conversations": len(convs)}[k]
        if have < need:
            errors.append(f"minimum count not met for {k}: {have} < {need}")
    if len(convs) > 50:
        errors.append("more than 50 conversations")
    return stats, errors, warnings


def main() -> int:
    stats, errors, warnings = run()
    lines = ["# Boundary dataset validation (machine generated)", "", f"Hard errors: **{len(errors)}**   Warnings: **{len(warnings)}**", "", "## Statistics", "", "```json",
             json.dumps(stats, ensure_ascii=False, indent=1), "```", "", "## Errors", ""] + ([f"- {e}" for e in errors] or ["- none"]) + ["", "## Warnings", ""] + ([f"- {w}" for w in warnings] or ["- none"])
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf8")
    sys.stdout.reconfigure(encoding="utf-8")
    print("\n".join(lines))
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
