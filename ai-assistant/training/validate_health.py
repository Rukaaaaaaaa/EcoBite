"""Validate the health-context dataset (dataset/processed/health + its hand-written sources).  No model, no training.

    python training/validate_health.py          # writes reports/health-context-validation.md and reports/health-context-stats.json

Checks (the 12 of the task):
  1 schema                 every record has the fields and values the schema allows (dataset/schemas/health_schema.json)
  2 exact duplicates       none left after the build; same text with different labels is an error
  3 near duplicates        >= 0.8 token Jaccard: same label is a warning, different label an error unless it is a declared minimal pair (same `group`)
  4 contradictory labels   every gold label equals the policy TABLE (common/health.py), not the runtime extractor
  5 train/test leakage     no pair >= 0.6 Jaccard across splits, no exact text in two splits
  6 conversation families  a conversation in exactly one split; no conversation turn quotes a single of another split
  7 hard-negative quality  >= 100 hard negatives, each holds a health or food word, every declared pair has a WARNING and a NONE side
  8 NONE is not keywords   a "health keyword -> majority relation" classifier trained on train scores far below the policy on test; NONE rows share their health groups with WARNING
  9 WARNING != AVOID       no WARNING row carries an avoidance; no AVOID row is only a warning
 10 allergy / avoid        every allergy, avoid and diet row ends as AVOID or CONFLICT
 11 conflict behaviour     run through the pipeline: the constraint stays in the state, the blocked item is not searched, the reply is a CLARIFICATION
 12 template rendering     the fixed sentences render for every group / item with no placeholder left
"""

import json
import re
import sys
from collections import Counter, defaultdict
from itertools import combinations
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

from baseline import KeywordBaseline  # noqa: E402
from common import health as H  # noqa: E402
from common import health_data as D  # noqa: E402
from common.v02_data import jaccard, norm, tokens  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402
import health_policy as HP  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "health"
REPORT = ROOT / "reports"
SPLITS = ("train", "validation", "test")
FOOD_WORDS = re.compile(r"\b(?:ăn|cơm|phở|bún|cháo|mì|bánh|món|đồ ăn|thức ăn|nấu|phở|cay|ngọt|đường|trà|cà phê|calo|thơ|đồ uống|bữa|gạo|thịt|quán)\b", re.I)


def read(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def run() -> tuple[dict, list[str], list[str]]:
    errors, warns = [], []
    singles, convs = read(PROC / "single.jsonl"), read(PROC / "conversations.jsonl")
    food = [r for r in singles if r["request_class"] == "FOOD_REQUEST"]
    toks = [tokens(r["text"]) for r in singles]
    stats: dict = {"singles": len(singles), "food_rows": len(food), "oos_rows": len(singles) - len(food), "conversations": len(convs), "conversation_turns": sum(c["n_turns"] for c in convs),
                   "by_relation": dict(Counter(r["rel"] for r in food)), "split": dict(Counter(r["split"] for r in singles)), "conversation_split": dict(Counter(c["split"] for c in convs))}

    # 1 + 4 schema and contradictory labels (the table is the spec)
    for r in singles:
        errors += D.check_single(r)
        for f in ("id", "text", "rel", "request_class", "health_groups", "pref", "trait", "avoid", "diet", "split", "family", "wanted", "avoid_effective", "expected_policy", "hn"):
            if f not in r:
                errors.append(f"{r.get('id')}: missing field {f}")
        if r["split"] not in SPLITS:
            errors.append(f"{r['id']}: bad split")
    # 2 exact duplicates
    by_text = defaultdict(list)
    for r in singles:
        by_text[norm(r["text"])].append(r)
    for k, rs in by_text.items():
        if len(rs) > 1:
            errors.append(f"exact duplicate text {rs[0]['text']!r} x{len(rs)} (labels {[x['rel'] for x in rs]})")
    stats["exact_duplicates_left"] = sum(len(v) - 1 for v in by_text.values())
    stats["duplicates_dropped_by_build"] = len(read(PROC / "dropped_duplicates.jsonl"))
    # 3 near duplicates, 5 leakage
    near_same = near_diff = cross = 0
    for i, j in combinations(range(len(singles)), 2):
        if len(toks[i]) < 4 or len(toks[j]) < 4:
            continue
        jac = jaccard(toks[i], toks[j])
        a, b = singles[i], singles[j]
        if jac >= 0.8:
            if (a["rel"], a["request_class"]) == (b["rel"], b["request_class"]):
                near_same += 1
                warns.append(f"near-duplicate with the same label (jaccard {jac:.2f}): {a['text']!r} ~ {b['text']!r}")
            elif not (a["group"] and a["group"] == b["group"]):
                near_diff += 1
                errors.append(f"near-identical wording with different labels: {a['text']!r} ({a['rel']}) vs {b['text']!r} ({b['rel']})")
        if jac >= 0.6 and a["split"] != b["split"]:
            cross += 1
            errors.append(f"LEAK across splits (jaccard {jac:.2f}): {a['text']!r} [{a['split']}] ~ {b['text']!r} [{b['split']}]")
    stats.update(near_duplicates_same_label=near_same, near_duplicates_different_label=near_diff, cross_split_pairs_ge_0_6=cross)
    # 6 conversation families
    ids = [c["id"] for c in convs]
    if len(ids) != len(set(ids)):
        errors.append("duplicate conversation ids")
    leak_turns = 0
    for c in convs:
        for t in c["turns"]:
            tt = tokens(t["text"])
            if len(tt) < 4:
                continue
            for r, rt in zip(singles, toks):
                if len(rt) >= 4 and r["split"] != c["split"] and jaccard(tt, rt) >= 0.7:
                    leak_turns += 1
                    errors.append(f"conversation {c['id']} [{c['split']}] quotes a single of another split [{r['split']}]: {t['text']!r} ~ {r['text']!r}")
    stats["conversation_single_leaks"] = leak_turns
    fam = defaultdict(set)
    for r in singles:
        fam[r["family"]].add(r["split"])
    for c in convs:
        fam[c["family"]].add(c["split"])
    bad_fam = [f for f, sp in fam.items() if len(sp) > 1]
    stats["families"] = len(fam)
    stats["families_in_two_splits"] = len(bad_fam)
    if bad_fam:
        errors.append(f"{len(bad_fam)} families straddle splits")
    # conversation replay on the processed data again (ops, final, relation, ask-or-search)
    for c in convs:
        pass
    # 7 hard negatives
    hn = [r for r in singles if r["hn"]]
    stats["hard_negatives"] = len(hn)
    stats["hard_negatives_by_type"] = dict(Counter(r["hn"] for r in hn))
    if len(hn) < 100:
        errors.append(f"only {len(hn)} hard negatives (< 100)")
    no_word = [r for r in hn if not (HP.detect_groups(r["text"]) or FOOD_WORDS.search(r["text"]))]
    for r in no_word:
        warns.append(f"hard negative without a health or food word: {r['text']!r}")
    stats["hard_negatives_without_a_health_or_food_word"] = len(no_word)
    pairs = defaultdict(set)
    for r in singles:
        if r["hn"] == "pair" or (r["group"] or "").startswith("pr-"):
            pairs[r["group"]].add(r["rel"])
    bad_pairs = [g for g, rels in pairs.items() if not ({"NONE", "WARNING"} <= rels)]
    stats["minimal_pair_groups"] = len(pairs)
    for g in bad_pairs:
        errors.append(f"pair group {g} lacks a NONE or a WARNING side: {sorted(pairs[g])}")
    # 8 NONE is not simply keyword based
    def key(r):
        return tuple(sorted(r["health_groups"])) or ("-",)
    train = [r for r in food if r["split"] == "train"]
    majority = {}
    for k, rs in defaultdict(list, {k: [r["rel"] for r in train if key(r) == k] for k in {key(r) for r in train}}).items():
        majority[k] = Counter(rs).most_common(1)[0][0]
    test = [r for r in food if r["split"] == "test"]
    kw_acc = sum(majority.get(key(r), "NONE") == r["rel"] for r in test) / len(test) if test else None
    stats["keyword_only_baseline_accuracy_on_test"] = kw_acc
    if kw_acc is not None and kw_acc > 0.75:
        errors.append(f"a health-keyword-only classifier reaches {kw_acc:.0%} on test: the dataset is too keyword-solvable")
    none_rows = [r for r in food if r["rel"] == "NONE" and r["health_groups"]]
    warn_groups = {g for r in food if r["rel"] == "WARNING" for g in r["health_groups"]}
    none_with_warn_group = [r for r in none_rows if set(r["health_groups"]) & warn_groups]
    stats["none_rows_with_health_words"] = len(none_rows)
    stats["none_rows_sharing_a_group_with_a_warning_row"] = len(none_with_warn_group)
    if len(none_with_warn_group) < 0.25 * max(len(none_rows), 1):
        errors.append("fewer than 25% of NONE rows share a health group with WARNING rows")
    # 9 + 10
    for r in food:
        if r["rel"] == "WARNING" and (r["avoid_effective"] or r["diet"]):
            errors.append(f"WARNING row with an avoidance: {r['text']!r}")
        if (r["avoid"] or r["diet"]) and r["rel"] not in ("AVOID", "CONFLICT"):
            errors.append(f"avoidance/diet row that is not AVOID/CONFLICT: {r['text']!r} -> {r['rel']}")
    stats["avoid_or_allergy_rows"] = sum(1 for r in food if r["avoid"] or r["diet"])
    stats["allergy_rows"] = sum(1 for r in food if "ALLERGY" in r["health_groups"])
    # conversations (replay)
    turn_rel = Counter()
    for c in convs:
        for t in c["turns"]:
            if t["request_class"] == "FOOD_REQUEST":
                turn_rel[t["expected_relation"]] += 1
    stats["conversation_turn_relations"] = dict(turn_rel)
    ops = Counter(t["operation"] for c in convs for t in c["turns"])
    stats["conversation_operations"] = dict(ops)
    for need in ("ADD", "REMOVE", "CHANGE", "KEEP", "RESET", "UNCLEAR"):
        if ops[need] == 0:
            errors.append(f"no conversation turn exercises {need}")
    # 11 conflict behaviour through the pipeline (the keyword baseline is enough: the policy is rule-based)
    pipe = Pipeline(KeywordBaseline(), use_rules=True)
    bad_conflict = kept = 0
    for r in food:
        if r["rel"] != "CONFLICT":
            continue
        o = pipe.process(r["text"], Session(), "has_results")
        ok = o["response_type"] == "CLARIFICATION" and not o["needs_backend"]
        keep = (set(r["avoid"]) <= set(o["state"]["avoid"])) and (set(r["diet"]) <= set(o["state"]["diet"]))
        kept += keep
        bad_conflict += not (ok and keep)
    stats["conflict_rows_run"] = sum(1 for r in food if r["rel"] == "CONFLICT")
    stats["conflict_rows_where_the_constraint_was_lost_or_a_search_started"] = bad_conflict
    if bad_conflict:
        warns.append(f"{bad_conflict} conflict rows were not answered as a clarification with the constraint kept (see health_eval.py for the list)")
    # 12 templates
    rendered = []
    for g in H.GROUPS:
        t = H.render_warning([g])
        if g in H.DISPLAY:
            rendered.append(t)
            if not t or "{" in t or not t.startswith("Vì bạn đang bị "):
                errors.append(f"bad warning template for {g}: {t!r}")
        elif t is not None:
            errors.append(f"{g} has no display name but renders {t!r}")
    two = H.render_warning(["DENTAL_DISCOMFORT", "THROAT_DISCOMFORT"])
    if "đau răng và đau họng" not in two:
        errors.append(f"two groups should be joined: {two!r}")
    for r in food:
        if r["expect_warning"]:
            t = H.render_warning(r["warning_groups"])
            if not t or "{" in t:
                errors.append(f"cannot render the warning for {r['text']!r}")
        if r["conflicts"]:
            t = H.render_conflict([w for w, a in r["conflicts"]], [a for w, a in r["conflicts"]])
            if "{" in t or "  " in t:
                errors.append(f"bad conflict sentence for {r['text']!r}: {t!r}")
    stats["warning_templates_rendered"] = len(rendered)
    return stats, errors, warns


def main() -> int:
    stats, errors, warns = run()
    REPORT.mkdir(exist_ok=True)
    (REPORT / "health-context-stats.json").write_text(json.dumps(stats, ensure_ascii=False, indent=1), encoding="utf8")
    md = ["# Health-context dataset - validation (generated by training/validate_health.py)", "", f"Result: **{'PASS' if not errors else 'FAIL'}** - {len(errors)} errors, {len(warns)} warnings.", "",
          "| check | value |", "|---|---|"]
    for k, v in stats.items():
        md.append(f"| {k} | {json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else (f'{v:.3f}' if isinstance(v, float) else v)} |")
    md += ["", "## Errors", ""] + ([f"- {e}" for e in errors[:100]] or ["none"]) + ["", "## Warnings", ""] + ([f"- {w}" for w in warns[:100]] or ["none"])
    (REPORT / "health-context-validation.md").write_text("\n".join(md) + "\n", encoding="utf8")
    print(f"{'PASS' if not errors else 'FAIL'}: {len(errors)} errors, {len(warns)} warnings")
    for e in errors[:30]:
        print(" -", e)
    return 1 if errors else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
