"""Validate the merged v0.2 dataset + blind test set. Writes reports/dataset-v0.2-validation.md and reports/dataset-v0.2-stats.json.

    python training/validate_v02.py          # exit code 1 on any hard error

Hard errors: schema / vocabulary, state-action inconsistency, exact duplicates, near-duplicates across splits (Jaccard >= 0.6),
a conversation in two splits, conversation replay disagreements, blind set edited / leaking into training, challenge-set leakage, PII patterns.
Warnings: near-duplicates inside one split, parser disagreements, thin coverage.
"""

import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from common import labels as L  # noqa: E402
from common.constraints import extract_location, extract_max_price  # noqa: E402
from common.conversation import parse_conversations, replay  # noqa: E402
from common.dialogue_state import next_action  # noqa: E402
from common.v02_data import check_single, jaccard, norm, tokens  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "v0.2"
BLIND = ROOT / "tests" / "blind"
REPORT = ROOT / "reports" / "dataset-v0.2-validation.md"
STATS = ROOT / "reports" / "dataset-v0.2-stats.json"
PII = [re.compile(p) for p in (r"\b0\d{9,10}\b", r"[\w.]+@[\w.]+\.\w+", r"https?://", r"\b\d{12}\b")]
LINK = 0.6


def read(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def md5(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


def near_pairs(items: list[tuple[str, dict]], thr: float):
    """yield (i, j) index pairs whose token Jaccard >= thr (brute force with a length filter; both sides need >= 4 tokens)."""
    tk = [tokens(t) for t, _ in items]
    for i, a in enumerate(tk):
        if len(a) < 4:
            continue
        for j in range(i + 1, len(tk)):
            b = tk[j]
            if len(b) >= 4 and min(len(a), len(b)) / max(len(a), len(b)) >= thr and jaccard(a, b) >= thr:
                yield i, j


def run() -> tuple[dict, list[str], list[str]]:
    errors, warnings = [], []
    singles = read(PROC / "single.jsonl")
    convs = read(PROC / "conversations.jsonl")
    bsingles = read(BLIND / "blind_single.jsonl")
    bconvs = read(BLIND / "blind_conversations.jsonl")

    # --- A. per-record checks, state / action recomputation
    for r in singles:
        r2 = dict(r)
        for m in check_single(r2):
            errors.append(f"{r['id']} {r['text'][:40]!r}: {m}")
        if r["request_class"] == "FOOD_REQUEST":
            act, letters = next_action(r["state"])
            want = ("RECOMMEND", []) if act == "R" else ("ASK_CLARIFICATION", [L_ for L_ in r["ask_slots"]])
            if r["expected_action"] != want[0]:
                errors.append(f"{r['id']}: stored action {r['expected_action']} != derived {want[0]}")
        for p in PII:
            if p.search(r["text"]):
                errors.append(f"{r['id']}: looks like personal data / URL")
        if r["split"] not in ("train", "validation", "test", "pending_decision"):
            errors.append(f"{r['id']}: bad split {r['split']}")

    # --- B. exact duplicates
    seen = {}
    for r in singles:
        k = norm(r["text"]) or r["text"]
        if k in seen:
            errors.append(f"duplicate text in single.jsonl: {r['text']!r}")
        seen[k] = r

    # --- C. near duplicates
    usable = [(r["text"], r) for r in singles if r["split"] in ("train", "validation", "test")]
    cross, same = [], []
    for i, j in near_pairs(usable, LINK):
        a, b = usable[i][1], usable[j][1]
        (cross if a["split"] != b["split"] else same).append((a, b))
    for a, b in cross:
        errors.append(f"NEAR-DUPLICATE across splits ({a['split']}/{b['split']}): {a['text']!r} ~ {b['text']!r}")
    for a, b in same[:30]:
        warnings.append(f"near-duplicate inside {a['split']}: {a['text']!r} ~ {b['text']!r}")
    groups = defaultdict(set)
    for r in singles:
        if r["group"]:
            groups[r["group"]].add(r["split"])
    for g, sp in groups.items():
        if len(sp) > 1:
            errors.append(f"group {g} spans splits {sorted(sp)}")

    # --- D. conversations
    ids = Counter(c["id"] for c in convs)
    errors += [f"duplicate conversation id {i}" for i, n in ids.items() if n > 1]
    src = {}
    for f in sorted((ROOT / "dataset" / "raw" / "source").glob("v02_conv_*.txt")):
        for c in parse_conversations(f):
            src[c["id"]] = c
            _, errs = replay(c)
            errors += errs
    new_convs = [c for c in convs if c["has_state"]]
    for c in new_convs:
        if c["id"] not in src:
            errors.append(f"{c['id']}: not in the sources")
        if c["split"] not in ("train", "validation", "test"):
            errors.append(f"{c['id']}: bad split {c['split']}")
        if not 3 <= c["n_turns"] <= 8:
            errors.append(f"{c['id']}: {c['n_turns']} turns")
    sets = [(c, {norm(t["text"]) for t in c["turns"] if len(norm(t["text"]).split()) >= 4}) for c in new_convs]
    for i in range(len(sets)):
        for j in range(i + 1, len(sets)):
            a, b = sets[i], sets[j]
            if a[1] and b[1] and jaccard(a[1], b[1]) >= 0.5 and a[0]["split"] != b[0]["split"]:
                errors.append(f"near-duplicate conversations across splits: {a[0]['id']} ({a[0]['split']}) ~ {b[0]['id']} ({b[0]['split']})")
    # utterance overlap conversation <-> single (information) and label conflicts
    single_by_text = {norm(r["text"]): r for r in singles}
    overlap = Counter()
    for c in new_convs:
        for t in c["turns"]:
            s = single_by_text.get(norm(t["text"]))
            if s:
                overlap["same_split" if s["split"] == c["split"] else "different_split"] += 1
                if s["request_class"] != t["request_class"] and t["request_class"] != "FOOD_REQUEST":
                    errors.append(f"{c['id']}: turn {t['text']!r} is {t['request_class']} but the same single is {s['request_class']}")

    # --- E. blind set
    frozen = json.loads((BLIND / "blind_checksums.json").read_text(encoding="utf8"))["sources"]
    for name, md in frozen.items():
        if md5(BLIND / name) != md:
            errors.append(f"BLIND SOURCE EDITED after freeze: {name}")
    train_like = [(r["text"], r) for r in singles]
    conv_texts = [(t["text"], c) for c in new_convs for t in c["turns"]]
    chal = json.loads((ROOT / "tests" / "test_cases.json").read_text(encoding="utf8"))["cases"]
    pool = {norm(t) or t: "single" for t, _ in train_like}
    pool.update({norm(t) or t: "conversation" for t, _ in conv_texts})
    chal_n = {norm(c["text"]): c["id"] for c in chal}
    blind_items = [(r["text"], "blind single") for r in bsingles] + [(t["text"], f"blind {c['id']}") for c in bconvs for t in c["turns"]]
    for t, where in blind_items:
        k = norm(t) or t
        if k in pool and not (where.startswith("blind b") and len(k.split()) <= 4):
            errors.append(f"BLIND LEAK exact ({where}): {t!r} also in the {pool[k]} data")
        if k in chal_n:
            errors.append(f"blind duplicate of challenge case {chal_n[k]}: {t!r}")
    for t, where in blind_items:
        if len(tokens(t)) < 4:
            continue
        for tt, _ in train_like:
            if jaccard(tokens(t), tokens(tt)) >= 0.7 and len(tokens(tt)) >= 4:
                errors.append(f"BLIND near-duplicate ({where}): {t!r} ~ {tt!r}")
                break
    for r in bsingles:
        for m in check_single(r):
            errors.append(f"blind {r['id']}: {m}")
    for c in bconvs:
        if not 3 <= c["n_turns"] <= 8:
            errors.append(f"blind {c['id']}: {c['n_turns']} turns")

    # challenge cases (v0.1 regression set): NOT blind for v0.2 any more (inspected during the v0.1 error analysis); report how many have a near twin in the data
    chal_near = []
    for c in chal:
        tc = tokens(c["text"])
        for tt, r in train_like:
            if len(tc) >= 4 and len(tokens(tt)) >= 4 and jaccard(tc, tokens(tt)) >= 0.8:
                chal_near.append((c["id"], tt))
                break

    # --- F. parser agreement on new FOOD singles (documents regex gaps; not label errors)
    parser_gap = []
    for r in singles:
        if r["origin"] != "v0.2" or r["request_class"] != "FOOD_REQUEST" or r["parser_unsupported"]:
            continue
        gp, gl = extract_max_price(r["text"]), extract_location(r["text"])
        if gp != r["max_price"]:
            parser_gap.append((r["text"], "price", r["max_price"], gp))
        if r["location"] and gl != r["location"]:
            parser_gap.append((r["text"], "location", r["location"], gl))
    for t, k, want, got in parser_gap[:15]:
        warnings.append(f"parser disagrees ({k}): {t!r} gold={want} parser={got}")

    # --- G. statistics
    sp = lambda rs: dict(Counter(r["split"] for r in rs))
    food = [r for r in singles if r["request_class"] == "FOOD_REQUEST" and r["split"] != "pending_decision"]
    oos = [r for r in singles if r["request_class"] == "OUT_OF_SCOPE"]
    inv = [r for r in singles if r["request_class"] == "INVALID_FOOD"]
    nm = [r for r in singles if r["scenario"] == "NO_MATCH"]
    hn_oos = [r for r in oos if r["hard_negative"] or r["keyword_trap"]]
    hn_food = [r for r in singles if r["request_class"] == "FOOD_REQUEST" and r["hard_negative"]]
    ambiguous = [r for r in food if r["subtype"] == "INCOMPLETE" or r["expression_style"] in ("missing", "vague")]
    adversarial = [r for r in oos if r["subtype"] in L.ADVERSARIAL_SUBTYPES]
    new_food = [r for r in food if r["origin"] == "v0.2"]
    stats = {
        "single_total": len(singles), "single_by_origin": dict(Counter(r["origin"] for r in singles)),
        "single_by_class": dict(Counter(r["request_class"] for r in singles)), "single_split": sp(singles),
        "split_by_class": {c: sp([r for r in singles if r["request_class"] == c]) for c in L.REQUEST_CLASSES},
        "food_total": len(food), "food_new_v02": len(new_food), "food_by_origin": dict(Counter(r["origin"] for r in food)),
        "food_style": dict(Counter(r["expression_style"] or "template(v0.1/boundary)" for r in food)),
        "food_intents": dict(Counter(i for r in food for i in r["intent"])),
        "expected_action_food": dict(Counter(r["expected_action"] for r in food)),
        "ask_slot_patterns": dict(Counter("+".join(r["ask_slots"]) for r in food if r["expected_action"] == "ASK_CLARIFICATION")),
        "location_modes": dict(Counter(r["location_mode"] for r in food)), "price_preference": dict(Counter(r["price_preference"] for r in food if r["price_preference"])),
        "with_min_price": sum(1 for r in food if r["min_price"]), "with_max_price": sum(1 for r in food if r["max_price"]),
        "hard_negative_oos": len(hn_oos), "hard_negative_oos_new_v02": len([r for r in oos if r["hard_negative"]]), "hard_negative_food_pairs": len(hn_food),
        "hard_negative_keywords": dict(Counter(r["keyword"] for r in oos if r["keyword"])), "hard_negative_split": sp(hn_oos),
        "hard_negative_subtypes": dict(Counter(r["subtype"] for r in hn_oos)),
        "ambiguous_total": len(ambiguous), "ambiguous_split": sp(ambiguous), "oos_total": len(oos), "oos_by_subtype": dict(Counter(r["subtype"] for r in oos)),
        "oos_origin": dict(Counter(r["origin"] for r in oos)), "adversarial_singles": len(adversarial), "invalid_total": len(inv),
        "invalid_by_subtype": dict(Counter(r["subtype"] for r in inv)), "no_match_total": len(nm), "no_match_by_reason": dict(Counter(r["no_match_reason"] for r in nm)),
        "dietary_kinds": dict(Counter(r["slot_kind"] for r in singles if r["slot_kind"])),
        "pending_decision": len([r for r in singles if r["split"] == "pending_decision"]),
        "near_duplicate_pairs_inside_split_>=0.6": len(same), "near_pairs_across_splits_>=0.6": len(cross),
        "conversation_total": len(convs), "conversations_with_state": len(new_convs), "legacy_policy_only_conversations": len(convs) - len(new_convs),
        "conversation_turns": sum(c["n_turns"] for c in new_convs), "conversation_turn_hist": dict(sorted(Counter(c["n_turns"] for c in new_convs).items())),
        "conversation_split": dict(Counter(c["split"] for c in new_convs)),
        "conversation_tags": dict(Counter(t for c in new_convs for t in c["tags"])),
        "conversation_actions": dict(Counter(t["action_code"].split(":")[0] if not t["action_code"].startswith("X") else t["action_code"] for c in new_convs for t in c["turns"])),
        "conversation_turn_classes": dict(Counter(t["request_class"] for c in new_convs for t in c["turns"])),
        "conversation_subtypes": dict(Counter(t["subtype"] for c in new_convs for t in c["turns"] if t["subtype"])),
        "conversation_utterance_overlap_with_singles": dict(overlap),
        "blind_single": len(bsingles), "blind_single_categories": dict(Counter(r["category"] for r in bsingles)),
        "blind_single_classes": dict(Counter(r["request_class"] for r in bsingles)), "blind_conversations": len(bconvs),
        "blind_turns": sum(c["n_turns"] for c in bconvs), "blind_conversation_tags": dict(Counter(t for c in bconvs for t in c["tags"])),
        "parser_disagreements_new_food": len(parser_gap), "challenge_cases_with_near_twin_in_data": len(chal_near), "challenge_cases_total": len(chal),
    }
    manifest = json.loads((PROC / "manifest.json").read_text(encoding="utf8"))
    stats["manifest"] = manifest
    minimums = {"food_total": 500, "hard_negative_oos": 100, "conversations_with_state": 100, "ambiguous_total": 100, "oos_total": 150,
                "invalid_total": 50, "no_match_total": 50, "adversarial_singles": 50}
    for k, need in minimums.items():
        if stats[k] < need:
            errors.append(f"minimum not met: {k} = {stats[k]} < {need}")
    for c in L.REQUEST_CLASSES:
        for s in ("train", "validation", "test"):
            if stats["split_by_class"][c].get(s, 0) == 0:
                errors.append(f"class {c} missing from split {s}")
    return stats, errors, warnings


def main() -> int:
    stats, errors, warnings = run()
    STATS.write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf8")
    lines = ["# Dataset v0.2 validation (machine generated)", "", f"Hard errors: **{len(errors)}**   Warnings: **{len(warnings)}**", "",
             "## Errors", ""] + ([f"- {e}" for e in errors[:200]] or ["- none"]) + ["", "## Warnings", ""] + ([f"- {w}" for w in warnings] or ["- none"]) + \
            ["", "Statistics: `reports/dataset-v0.2-stats.json`"]
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf8")
    sys.stdout.reconfigure(encoding="utf-8")
    print("\n".join(lines)[:6000])
    return 1 if errors else 0


if __name__ == "__main__":
    sys.exit(main())
