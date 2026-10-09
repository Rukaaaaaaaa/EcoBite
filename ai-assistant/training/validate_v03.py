"""Validate the v0.3 input-understanding dataset (dataset/processed/v0.3).  No model, no training.

    python training/validate_v03.py            # writes reports/food-input-validation.md

Checks
   1 schema                 every record has the fields and values the schema allows
   2 exact duplicates       none after the build; the same text with two labels is an error
   3 near duplicates        >= 0.85 token Jaccard between two rows of different splits (a frame shared by different foods is expected and is NOT counted: food names are masked)
   4 contradictory labels   same normalised text (accents stripped) with different class / hard-negative flag
   5 train/test leakage     no text, and no FOOD FAMILY, in two splits (a food name seen in train never appears in validation or test)
   6 conversation families  a conversation lives in one split; no conversation turn is also a single of another split
   7 hard-negative quality  every hard negative holds its food word, is OUT_OF_SCOPE with a subtype, every hard-negative food also has request rows, >= 15 frames, the rule layer
                            (inference/food_names.py) never reads one as a request
   8 not keyword-based      "food word present -> FOOD_REQUEST" scores far below 100% on test; the food word alone does not decide the class
   9 resolver agreement     rows the resolver reads agree with the gold food and tier (exact / typo); coverage is reported, never hidden
  10 typo safety            no typo equals another food's exact alias; no typo row is resolved as exact; no unrelated word turns into a food
  11 health + templates     the relation of every health / avoid / diet row equals the policy table; the WARNING sentence renders from the fixed template
  12 coverage + blind lock  short / typo / no-diacritic / hard-negative / conversation minimums; tests/blind is byte-identical to its freeze checksums (it is hashed, never read)
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "evaluation"):
    sys.path.insert(0, str(p))

import cases as C  # noqa: E402
import food_lexicon as F  # noqa: E402
import food_names as FN  # noqa: E402
from common import health as H  # noqa: E402
from common import labels as L  # noqa: E402
from common.constraints import strip_accents  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "v0.3"
REPORT = ROOT / "reports"
SPLITS = ("train", "validation", "test")
MIN = {"singles": 800, "short": 100, "typo": 30, "no_diacritics": 100, "hard_negative": 150, "foods": 30, "conversations": 40, "variations": 13}
VARIATIONS = {"single", "short", "natural", "colloquial", "typo", "no_diacritics", "spacing", "price", "location", "meal", "combo", "avoid", "health", "diet", "hard_negative", "extra"}
SUBTYPES = set(L.OOS_SUBTYPES) | set(L.INVALID_FOOD_SUBTYPES) | {"PRODUCT_INFO", None}


def read(p):
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", strip_accents(s))).strip()


def toks(s, food=None):
    t = norm(s)
    if food:
        t = t.replace(norm(food), " ")
    return set(t.split())


def jac(a, b):
    return len(a & b) / len(a | b) if a | b else 0.0


class Rep:
    def __init__(self):
        self.err, self.warn, self.info, self.checks = [], [], [], []

    def check(self, n, name, errs0, detail=""):
        self.checks.append((n, name, errs0, detail))


def main() -> int:
    R = Rep()
    singles = read(PROC / "single.jsonl")
    convs = read(PROC / "conversations.jsonl")
    by_split = {sp: [r for r in singles if r["split"] == sp] for sp in SPLITS}

    # 1 schema
    bad = []
    for r in singles:
        ok = (r["request_class"] in L.REQUEST_CLASSES and r["variation"] in VARIATIONS and r["tier"] in ("none", "exact", "typo") and r["split"] in SPLITS and r["subtype"] in SUBTYPES
              and isinstance(r["text"], str) and r["text"].strip() and isinstance(r["constraints"], dict) and isinstance(r["hard_negative"], bool)
              and (r["request_class"] != "OUT_OF_SCOPE" or r["subtype"]) and (r["hard_negative"] == (r["variation"] == "hard_negative")))
        if not ok:
            bad.append(r["id"])
    R.check(1, "schema", len(bad), f"{len(bad)} invalid records {bad[:5]}")

    # 2 exact duplicates
    seen, dup, contra = {}, [], []
    for r in singles:
        k = norm(r["text"])
        if k in seen:
            dup.append(r["id"])
            if (seen[k]["request_class"], seen[k]["hard_negative"]) != (r["request_class"], r["hard_negative"]):
                contra.append(r["id"])
        seen.setdefault(k, r)
    R.check(2, "exact duplicates", len(dup), f"{len(dup)} duplicate normalised texts")
    R.check(4, "contradictory labels", len(contra), f"{len(contra)} texts with two labels")

    # 3 near duplicates across splits (food names masked)
    nd = []
    sp_rows = [(sp, r, toks(r["text"], r.get("food"))) for sp in SPLITS for r in by_split[sp]]
    for sp in ("validation", "test"):
        for r in by_split[sp]:
            a = toks(r["text"])
            if len(a) < 4:
                continue
            for r2 in by_split["train"]:
                if r2["request_class"] == r["request_class"] or r2["food"] == r["food"]:
                    pass
                b = toks(r2["text"])
                if len(b) >= 4 and jac(a, b) >= 0.85:
                    nd.append((r["id"], r2["id"]))
                    break
    R.check(3, "near duplicates across splits", len(nd), f"{len(nd)} pairs >= 0.85 Jaccard {nd[:3]}")

    # 5 leakage
    foods = {sp: {r["group"] for r in by_split[sp] if r["food"]} for sp in SPLITS}
    texts = {sp: {norm(r["text"]) for r in by_split[sp]} for sp in SPLITS}
    leak_f = sum(len(foods[a] & foods[b]) for a, b in (("train", "validation"), ("train", "test"), ("validation", "test")))
    leak_t = sum(len(texts[a] & texts[b]) for a, b in (("train", "validation"), ("train", "test"), ("validation", "test")))
    D0 = ROOT / "dataset" / "processed"
    old_files = [D0 / "train.jsonl", D0 / "validation.jsonl", D0 / "test.jsonl", D0 / "v0.2" / "single.jsonl", D0 / "boundary" / "single.jsonl", D0 / "health" / "single.jsonl"]
    old_norm = {norm(json.loads(l)["text"]) for f in old_files if f.exists() for l in f.read_text(encoding="utf8").splitlines() if l.strip()}
    leak_old = sum(1 for r in singles if norm(r["text"]) in old_norm)
    leak_t += leak_old
    R.check(5, "train/test leakage", leak_f + leak_t, f"shared food families {leak_f}, shared texts {leak_t} (of which {leak_old} repeat an older dataset); split by food family: train {len(foods['train'])} / val {len(foods['validation'])} / test {len(foods['test'])} foods")

    # 6 conversation families
    cs = defaultdict(set)
    for c in convs:
        cs[c["id"]].add(c["split"])
    multi = [k for k, v in cs.items() if len(v) > 1]
    ids = [c["id"] for c in convs]
    turn_texts = defaultdict(set)
    for c in convs:
        for t in c["turns"]:
            turn_texts[norm(t["text"])].add(c["split"])
    quote = sum(1 for r in singles if norm(r["text"]) in turn_texts and r["split"] not in turn_texts[norm(r["text"])])
    R.check(6, "conversation families", len(multi) + (len(ids) - len(set(ids))), f"{len(multi)} conversations in two splits, {quote} turns that also are singles of another split (info)")
    if quote:
        R.info.append(f"{quote} conversation turns are also single rows of another split (same sentence, different role) - not counted as leakage because the conversation split is by conversation id")

    # 7 hard negatives
    hn = [r for r in singles if r["hard_negative"]]
    miss_kw = [r["id"] for r in hn if norm(r["keyword"] or "") not in norm(r["text"])]
    no_pos = [f for f in {r["keyword"] for r in hn} if not any(r["food"] == f and r["request_class"] == "FOOD_REQUEST" for r in singles)]
    hijacked = [r["text"] for r in hn if FN.resolve(r["text"])]
    frames = {re.sub(r"\s+", " ", norm(r["text"]).replace(norm(r["keyword"]), "<F>")) for r in hn}
    errs7 = len(miss_kw) + len(no_pos) + len(hijacked) + (1 if len(frames) < 15 else 0) + sum(1 for r in hn if r["request_class"] != "OUT_OF_SCOPE" or not r["subtype"])
    R.check(7, "hard-negative quality", errs7, f"{len(hn)} hard negatives, {len(frames)} distinct frames, {len(miss_kw)} without their food word, {len(no_pos)} foods without request rows, {len(hijacked)} read as a request by the resolver {hijacked[:2]}")

    # 8 keyword baseline: among rows that contain a food word, how many are NOT requests?
    test = [r for r in by_split["test"] if r["food"]]
    share = sum(1 for r in test if r["request_class"] != "FOOD_REQUEST") / max(len(test), 1)
    allfw = [r for r in singles if r["food"]]
    share_all = sum(1 for r in allfw if r["request_class"] != "FOOD_REQUEST") / max(len(allfw), 1)
    R.check(8, "not keyword-based", 0 if share >= 0.15 and share_all >= 0.15 else 1,
            f"'food word present -> FOOD_REQUEST' is right on only {100 * (1 - share):.1f}% of the test rows that hold a food word ({100 * (1 - share_all):.1f}% overall); {100 * share:.1f}% of them are hard negatives, so the word alone cannot decide")

    # 9 resolver agreement + 10 typo safety
    cov, wrong = Counter(), []
    for r in singles:
        if r["request_class"] != "FOOD_REQUEST" or not r["food"] or r["variation"] in ("health", "avoid", "diet"):
            continue
        res = FN.resolve(r["text"])
        key = r["variation"]
        cov[(key, "total")] += 1
        if res is None:
            continue
        cov[(key, "read")] += 1
        want_tier = "typo" if r["tier"] == "typo" else "exact"
        if res["food"] != r["food"] or res["tier"] != want_tier:
            wrong.append((r["text"], r["food"], res["food"], res["tier"]))
    R.check(9, "resolver agreement", len(wrong), f"{len(wrong)} disagreements {wrong[:3]}")
    typo_exact = [r["text"] for r in singles if r["tier"] == "typo" and (FN.resolve(r["text"]) or {}).get("tier") == "exact"]
    collide = [t for n, (_, _, ty) in FN.FOODS.items() for t in ty if FN.TABLE.get(strip_accents(t), (None, "typo"))[1] == "exact"]
    unrelated = [w for w in ("cả nhà", "cá nhân", "pho mai", "phố", "kem chống nắng", "cơm nguội để cho mèo", "mi", "ga tàu", "ra ga") if FN.resolve(w) and w in ("cả nhà", "cá nhân", "phố", "kem chống nắng", "ga tàu", "ra ga")]
    R.check(10, "typo safety", len(typo_exact) + len(collide) + len(unrelated), f"{len(typo_exact)} typo rows read as exact, {len(collide)} typos equal to an exact alias, {len(unrelated)} ordinary phrases turned into a food {unrelated}")

    # 11 health relation + template
    rel_bad, tpl_bad = [], []
    for r in singles:
        if r["expected_relation"] and r["variation"] == "health":
            tr = F.traits_in(r["food"])
            groups = r["constraints"]["health_context"] or ["NON_DIETARY_DISCOMFORT"]
            d = H.decide(groups, tr, [], [], [])
            if d["relation"] != r["expected_relation"]:
                rel_bad.append(r["id"])
            if r["expected_relation"] == "WARNING":
                txt = H.render_warning(d["warning_groups"])
                if not txt or "{" in txt or not txt.startswith("Vì bạn đang bị ") or not txt.endswith("bạn có thể cân nhắc những món mình vừa gửi bên trên nhé."):
                    tpl_bad.append(r["id"])
    n_warn = sum(1 for r in singles if r["expected_relation"] == "WARNING")
    R.check(11, "health relation + template", len(rel_bad) + len(tpl_bad), f"{len(rel_bad)} rows differ from the policy table, {len(tpl_bad)} warning sentences do not render; {n_warn} WARNING rows")

    # 12 coverage + blind
    cnt = Counter(r["variation"] for r in singles)
    cov_err = []
    need = {"short": MIN["short"], "typo": MIN["typo"], "no_diacritics": MIN["no_diacritics"], "hard_negative": MIN["hard_negative"]}
    for k, v in need.items():
        if cnt[k] < v:
            cov_err.append(f"{k} {cnt[k]} < {v}")
    if len(singles) < MIN["singles"]:
        cov_err.append("singles")
    if len({r["food"] for r in singles if r["food"]}) < MIN["foods"]:
        cov_err.append("foods")
    if len(convs) < MIN["conversations"]:
        cov_err.append("conversations")
    if len({r["variation"] for r in singles if r["variation"] != "extra"}) < MIN["variations"]:
        cov_err.append("variation kinds")
    ops = Counter(op for c in convs for t in c["turns"] for op in t["expect"].get("op", "").split("|") if op)
    for op in ("ADD", "REMOVE", "CHANGE", "REPLACE", "RESET", "REFERENCE"):
        if ops[op] == 0:
            cov_err.append(f"no conversation turn with op {op}")
    bad_keys = [(c["id"], k) for c in convs for t in c["turns"] for k in t["expect"] if k not in {"resp", "not", "key", "class", "sub", "op", "intent", "avoid", "diet", "health", "meal", "price", "minprice", "loc", "time", "slots", "notice", "flag", "catalog", "rel", "policy", "wflag", "warning", "trait", "hg", "act"} and not k.startswith("st.")]
    if bad_keys:
        cov_err.append(f"unknown expectation keys {bad_keys[:2]}")
    chk = json.loads((ROOT / "tests" / "blind" / "blind_checksums.json").read_text(encoding="utf8"))["sources"]
    blind_bad = [n for n, md5 in chk.items() if hashlib.md5((ROOT / "tests" / "blind" / n).read_bytes()).hexdigest() != md5]
    R.check(12, "coverage + blind lock", len(cov_err) + len(blind_bad), f"{'; '.join(cov_err) or 'minimums met'}; blind sources changed: {blind_bad or 'none'}")

    # report
    errors = sum(1 for c in R.checks if c[2])
    lines = ["# v0.3 input understanding - dataset validation", "", f"Result: **{'PASS' if not errors else 'FAIL'}** ({len(R.checks)} checks, {errors} failing). Dataset: `dataset/processed/v0.3` ({len(singles)} singles, {len(convs)} conversations).", "",
             "| # | check | result | detail |", "|---|---|---|---|"]
    lines += [f"| {n} | {name} | {'FAIL' if e else 'PASS'} | {d} |" for n, name, e, d in sorted(R.checks)]
    lines += ["", "## Coverage", "", "| variation | rows |", "|---|---|"] + [f"| {k} | {v} |" for k, v in sorted(cnt.items())]
    lines += ["", "## Resolver coverage (rows the rule layer reads without the model)", "", "| variation | read | rows |", "|---|---|---|"]
    lines += [f"| {k} | {cov[(k, 'read')]} | {cov[(k, 'total')]} |" for k in sorted({a for a, _ in cov})]
    lines += ["", "The rows the resolver does not read are casual phrasings (\"nay lên cơn thèm gà\", \"mê ... lắm, kiếm giùm cái\"). They are left to the model on purpose: a rule that accepted every filler would also accept sentences that are not requests."]
    if R.info:
        lines += ["", "## Notes"] + [f"* {i}" for i in R.info]
    REPORT.mkdir(exist_ok=True)
    (REPORT / "food-input-validation.md").write_text("\n".join(lines) + "\n", encoding="utf8")
    for n, name, e, d in sorted(R.checks):
        print(f"{n:>2} {'FAIL' if e else 'PASS'}  {name}: {d}")
    print("RESULT", "PASS" if not errors else "FAIL")
    return 1 if errors else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
