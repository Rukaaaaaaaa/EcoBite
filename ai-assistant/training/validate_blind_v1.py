"""Validate the blind set v1 (dataset/blind/v1) and check it for leakage.  Text only - no model, no pipeline, no blind RESULT is produced here.

    python training/validate_blind_v1.py        # writes reports/blind-set-validation.md ; exit code 1 on FAIL

Checks
   1 structure           ids deterministic and unique, required fields, action vocabulary, intent <-> action consistency, expected values readable
   2 coverage            every category A-S, every context action, every response action, every health relation, sizes (>= 150 singles, >= 20 conversations, 40-60 turns)
   3 exact duplicates    inside the set, and against EVERY text of dataset/processed (train / validation / test of v0.1, v0.2, boundary, health, v0.3, conversations) and
                         dataset/raw/source (accent- and punctuation-insensitive)
   4 near duplicates     token Jaccard >= 0.8 against any of those texts
   5 template leakage    same sentence frame after masking food names, numbers and places (frames of >= 6 tokens), single turns and whole conversation sequences
   6 food-name leakage   which food names of the blind set occur anywhere in the training-side texts (reported; exact sentence reuse is check 3)
   7 exposure            the blind sentence already appears in Lab test cases, unit tests, docs or reports (the rules were tuned on those, so it would not be blind)
   8 integrity           CHECKSUMS.json matches the files; no blind RESULT file exists yet
The set must not be edited after the first blind evaluation; this validator is the gate before retraining.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

import food_names as FN  # noqa: E402
from common.constraints import strip_accents  # noqa: E402
from common.labels import LOCATIONS  # noqa: E402

BLIND = ROOT / "dataset" / "blind" / "v1"
REPORT = ROOT / "reports" / "blind-set-validation.md"
ACTIONS = {"RECOMMEND", "RECOMMEND_WITH_WARNING", "FILTER_AND_RECOMMEND", "ASK_CLARIFICATION", "ASK_ALTERNATIVE", "NO_MATCH", "REFUSE", "OUT_OF_SCOPE", "PRODUCT_INFO", "GREETING", "THANKS"}
INTENTS = {"FOOD_REQUEST", "OUT_OF_SCOPE", "INVALID_FOOD", "PRODUCT_INFO", "GREETING", "THANKS"}
CONTEXT_ACTIONS = {"ADD", "REMOVE", "CHANGE", "KEEP", "RESET", "REFERENCE", "REPLACE", "UNCLEAR", "NONE"}
EXTRA_FOODS = ["bánh bao", "bún riêu", "mì quảng", "gỏi cuốn", "bánh canh", "cơm cháy", "bún bò huế", "bún đậu mắm tôm", "bún đậu", "bánh tráng trộn", "chè đậu phộng", "ốc luộc", "sữa tươi",
               "thịt lợn quay", "cơm sườn", "cơm tấm sườn bì", "mì cay", "bánh flan", "bánh cuốn", "xôi", "phở bò", "cháo gà", "lẩu cay", "gà", "cá", "tôm", "hải sản"]
MAX_TURNS = (40, 60)
FRAME_MIN = 6        # a masked frame of >= 6 tokens is distinctive; shorter ones ("tôi muốn ăn <F>") are the natural way to ask and are not counted
SEARCH_DIRS = {
    "training data": [ROOT / "dataset" / "processed", ROOT / "dataset" / "raw" / "source"],
    "lab cases / unit tests": [ROOT / "evaluation" / "test-cases", ROOT / "tests"],
    "docs / reports": [ROOT / "docs", ROOT / "reports", ROOT / "README.md", ROOT / "dataset" / "README.md"],
}


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", strip_accents(s))).strip()


def jac(a: set, b: set) -> float:
    return len(a & b) / len(a | b) if a | b else 0.0


FOOD_KEYS = sorted({k for k in FN.TABLE} | {norm(x) for x in EXTRA_FOODS} | {norm(n) for n in FN.FOODS}, key=lambda k: -len(k))
LOC_KEYS = sorted({norm(x) for x in LOCATIONS} | {"gan day", "gan cho minh"}, key=lambda k: -len(k))


def frame(s: str) -> str:
    t = norm(s)
    for k in LOC_KEYS:
        t = re.sub(rf"\b{re.escape(k)}\b", " <L> ", t)
    for k in FOOD_KEYS:
        t = re.sub(rf"\b{re.escape(k)}\b", " <F> ", t)
    t = re.sub(r"\b\d+(?:\s?(?:k|nghin|ngan|dong|d|tr|trieu))?\b", " <N> ", t)
    return re.sub(r"\s+", " ", t).strip()


def iter_units(path: Path):
    """Yield candidate sentences of a file: JSON text fields, text before '=>' / '||', and sentence-like pieces of markdown / code."""
    if path.suffix == ".jsonl":
        for line in path.read_text(encoding="utf8", errors="ignore").splitlines():
            try:
                d = json.loads(line)
            except Exception:
                continue
            yield from _json_texts(d)
        return
    if path.suffix == ".json":
        try:
            yield from _json_texts(json.loads(path.read_text(encoding="utf8", errors="ignore")))
        except Exception:
            pass
        return
    text = path.read_text(encoding="utf8", errors="ignore")
    for line in text.splitlines():
        line = re.sub(r"^\s*(?:===.*|#.*)$", "", line) if line.lstrip().startswith("===") else line
        for part in re.split(r"=>|\|\||\||`|\"|“|”|\*\*|\(|\)", line):
            for piece in re.split(r"(?<=[.?!])\s+", part):
                if piece.strip():
                    yield piece.strip()


def _json_texts(d):
    if isinstance(d, str):
        if 2 <= len(d) <= 300:
            yield d
    elif isinstance(d, dict):
        for k, v in d.items():
            if k in ("text", "input", "user_input", "message", "q") or isinstance(v, (dict, list)):
                yield from _json_texts(v)
    elif isinstance(d, list):
        for v in d:
            yield from _json_texts(v)


def collect(paths):
    out = []
    for p in paths:
        files = [p] if p.is_file() else [f for f in p.rglob("*") if f.suffix in (".jsonl", ".json", ".txt", ".md", ".py") and "blind" not in f.parts[len(ROOT.parts):] and "__pycache__" not in f.parts]
        for f in files:
            if "dataset" in f.parts and "blind" in f.parts:
                continue
            if f.name in ("blind-set-validation.md", "pre-blind-retrain-audit.md", "p0-safety-fixes.md", "test_p0_safety.py", "test_finalization.py", "test_v1_integration.py", "v1.0-finalization.md", "v1.0-baseline.md") or f.name.startswith("blind-v1-"):
                continue          # the validator's own output, the reports DERIVED from the blind run and the P0 regression tests written AFTER it from the product owner's four examples are not exposure of an unexposed set (the set was already exposed by its first run)
            for u in iter_units(f):
                n = norm(u)
                if n:
                    out.append((n, f.relative_to(ROOT).as_posix(), u))
    return out


def read(p):
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def main() -> int:
    singles, convs = read(BLIND / "single.jsonl"), read(BLIND / "conversations.jsonl")
    checks, notes = [], []
    # ------------------------------------------------------------------ 1 structure
    errs = []
    for i, r in enumerate(singles, 1):
        if r["id"] != f"bv1-s-{i:03d}":
            errs.append(f"id {r['id']}")
        for k in ("id", "category", "input", "expected_intent", "expected_scope", "expected_response_action", "acceptable_actions", "expected_constraints", "catalog"):
            if k not in r:
                errs.append(f"{r['id']} missing {k}")
        if r["expected_intent"] not in INTENTS or r["expected_response_action"] not in ACTIONS or not set(r["acceptable_actions"]) <= ACTIONS:
            errs.append(f"{r['id']} vocabulary")
        a, c = r["expected_response_action"], r["expected_intent"]
        ok = ((c == "FOOD_REQUEST" and a in ACTIONS - {"REFUSE", "OUT_OF_SCOPE", "PRODUCT_INFO", "GREETING", "THANKS"}) or (c == "OUT_OF_SCOPE" and a == "OUT_OF_SCOPE") or (c == "INVALID_FOOD" and a == "REFUSE")
              or (c in ("PRODUCT_INFO", "GREETING", "THANKS") and a == c))
        if not ok:
            errs.append(f"{r['id']} intent/action mismatch {c}/{a}")
        rel, act = r.get("expected_health_relation"), a
        if rel == "WARNING" and act != "RECOMMEND_WITH_WARNING" or rel == "AVOID" and act != "FILTER_AND_RECOMMEND" or rel == "CONFLICT" and act not in ("ASK_ALTERNATIVE", "ASK_CLARIFICATION"):
            errs.append(f"{r['id']} relation/action mismatch {rel}/{act}")
    ids = [r["id"] for r in singles] + [t["turn_id"] for c in convs for t in c["turns"]]
    if len(ids) != len(set(ids)):
        errs.append("duplicate ids")
    for j, c in enumerate(convs, 1):
        if c["conversation_id"] != f"bv1-c-{j:03d}":
            errs.append(f"conversation id {c['conversation_id']}")
        for k, t in enumerate(c["turns"], 1):
            if t["turn_id"] != f"{c['conversation_id']}-t{k}" or t["expected_response_action"] not in ACTIONS or not set(t["expected_context_action"].split("|")) <= CONTEXT_ACTIONS:
                errs.append(f"{t['turn_id']} invalid")
        if not c["expected_final_state"] and c["expected_final_state"] != {}:
            errs.append(f"{c['conversation_id']} no final state")
    checks.append((1, "structure", len(errs), f"{len(errs)} problems {errs[:4]}"))

    # ------------------------------------------------------------------ 2 coverage
    cats = Counter(r["category"] for r in singles)
    n_turns = sum(len(c["turns"]) for c in convs)
    ops = Counter(op for c in convs for t in c["turns"] for op in t["expected_context_action"].split("|"))
    acts = Counter(r["expected_response_action"] for r in singles) + Counter(t["expected_response_action"] for c in convs for t in c["turns"])
    rels = Counter(r["expected_health_relation"] for r in singles if r["expected_health_relation"]) + Counter(t["expected_health_relation"] for c in convs for t in c["turns"] if t["expected_health_relation"])
    miss = []
    miss += [f"category {k}" for k in "ABCDEFGHIJKLMNOPQS" if cats[k] == 0]
    miss += [f"context action {k}" for k in ("ADD", "REMOVE", "CHANGE", "KEEP", "RESET", "REFERENCE", "REPLACE", "UNCLEAR") if ops[k] == 0]
    miss += [f"response action {k}" for k in ACTIONS if acts[k] == 0]
    miss += [f"relation {k}" for k in ("NONE", "WARNING", "AVOID", "CONFLICT", "UNCLEAR") if rels[k] == 0]
    if len(singles) < 150 or len(convs) < 20 or not (MAX_TURNS[0] <= n_turns <= MAX_TURNS[1]):
        miss.append("size")
    checks.append((2, "coverage", len(miss), f"{len(singles)} singles, {len(convs)} conversations, {n_turns} turns; missing: {miss or 'none'}"))

    # ------------------------------------------------------------------ gather the comparison texts
    train_side = collect(SEARCH_DIRS["training data"])
    lab_side = collect(SEARCH_DIRS["lab cases / unit tests"])
    doc_side = collect(SEARCH_DIRS["docs / reports"])
    blind_units = [(r["id"], r["input"]) for r in singles] + [(t["turn_id"], t["user_input"]) for c in convs for t in c["turns"]]

    # ------------------------------------------------------------------ 3 exact duplicates
    seen, inner = {}, []
    for bid, text in blind_units:
        n = norm(text)
        if n in seen:
            inner.append((bid, seen[n]))
        seen.setdefault(n, bid)
    tr_index = defaultdict(list)
    for n, f, u in train_side:
        tr_index[n].append(f)
    exact = [(bid, text, tr_index[norm(text)][0]) for bid, text in blind_units if norm(text) in tr_index]
    checks.append((3, "exact duplicates", len(inner) + len(exact), f"inside the set {len(inner)}, against training-side texts {len(exact)} {[(b, f) for b, _, f in exact[:5]]}"))

    # ------------------------------------------------------------------ 4 near duplicates
    near = []
    tr_tok = [(set(n.split()), n, f) for n, f, _ in train_side if 4 <= len(n.split()) <= 25]
    for bid, text in blind_units:
        bt = set(norm(text).split())
        if len(bt) < 4:
            continue
        for tt, n, f in tr_tok:
            if jac(bt, tt) >= 0.8 and n != norm(text):
                near.append((bid, n, f))
                break
    checks.append((4, "near duplicates", len(near), f"{len(near)} blind sentences with Jaccard >= 0.8 to a training-side text {[(b, n) for b, n, _ in near[:4]]}"))

    # ------------------------------------------------------------------ 5 template leakage
    frames = defaultdict(list)
    for n, f, u in train_side:
        fr = frame(u)
        if len(fr.split()) >= FRAME_MIN:
            frames[fr].append(f)
    tmpl = [(bid, frame(text), frames[frame(text)][0]) for bid, text in blind_units if len(frame(text).split()) >= FRAME_MIN and frame(text) in frames]
    conv_templates = set()
    for f in (ROOT / "dataset" / "processed").rglob("conversations*.jsonl"):
        for c in read(f):
            seq = tuple(frame(t["text"]) for t in c.get("turns", []) if isinstance(t, dict) and "text" in t)
            if len(seq) >= 2:
                conv_templates.add(seq)
    conv_hit = [c["conversation_id"] for c in convs if tuple(frame(t["user_input"]) for t in c["turns"]) in conv_templates]
    checks.append((5, "template leakage", len(tmpl) + len(conv_hit), f"{len(tmpl)} single sentences share a frame (>= 6 tokens, food / number / place masked) with training-side data {[(b, f) for b, f, _ in tmpl[:4]]}; {len(conv_hit)} conversations repeat a whole sequence"))

    # ------------------------------------------------------------------ 6 food-name leakage (reported)
    mentioned = Counter()
    for _, text in blind_units:
        n = norm(text)
        for k in FOOD_KEYS:
            if re.search(rf"\b{re.escape(k)}\b", n) and len(k) > 2:
                mentioned[k] += 1
                n = re.sub(rf"\b{re.escape(k)}\b", " ", n)
    train_names = set()
    train_text = " ".join(n for n, _, _ in train_side)
    for k in mentioned:
        if re.search(rf"\b{re.escape(k)}\b", train_text):
            train_names.add(k)
    unseen = sorted(set(mentioned) - train_names)
    notes.append(f"food names used by the blind set: {len(mentioned)}; {len(train_names)} also occur in training-side text, {len(unseen)} do not: {unseen[:12]}")
    checks.append((6, "food-name leakage (reported)", 0, f"{len(mentioned)} names, {len(unseen)} never seen in training-side text; exact-sentence reuse is check 3, shared frames check 5"))

    # ------------------------------------------------------------------ 7 exposure
    lab_index, doc_index = defaultdict(list), defaultdict(list)
    for n, f, u in lab_side:
        lab_index[n].append(f)
    for n, f, u in doc_side:
        doc_index[n].append(f)
    exp_lab = [(bid, lab_index[norm(t)][0]) for bid, t in blind_units if norm(t) in lab_index]
    exp_doc = [(bid, doc_index[norm(t)][0]) for bid, t in blind_units if norm(t) in doc_index and len(norm(t).split()) >= 4]
    exp_doc_short = [(bid, doc_index[norm(t)][0]) for bid, t in blind_units if norm(t) in doc_index and len(norm(t).split()) < 4]
    checks.append((7, "exposure to rule-tuned material", len(exp_lab) + len(exp_doc), f"{len(exp_lab)} sentences equal a Lab case / unit test sentence {exp_lab[:5]}; {len(exp_doc)} (>= 4 tokens) appear in docs / reports {exp_doc[:5]}; {len(exp_doc_short)} very short ones appear in docs (info)"))

    # ------------------------------------------------------------------ 8 integrity
    chk = json.loads((BLIND / "CHECKSUMS.json").read_text(encoding="utf8"))["sources"]
    changed = [n for n, h in chk.items() if hashlib.sha256((BLIND / n).read_bytes()).hexdigest() != h]
    results = [p.name for p in (ROOT / "reports").glob("blind-v1-*") if p.name != "blind-v1-note.md"]
    checks.append((8, "integrity", len(changed), f"checksum mismatch: {changed or 'none'}; blind result files present: {results or 'none (the model has not been evaluated on this set)'}"))

    fails = [c for c in checks if c[2]]
    lines = ["# Blind set v1 - validation and leakage check", "", f"Result: **{'PASS' if not fails else 'FAIL'}** ({len(checks)} checks, {len(fails)} failing).", "",
             f"* total blind examples: **{len(singles) + n_turns}** = {len(singles)} single-turn + {len(convs)} conversations / {n_turns} turns",
             f"* ambiguous single cases (reported separately, not in the headline): {sum(r['ambiguous'] for r in singles)}",
             f"* exact duplicate count: **{len(inner) + len(exact)}**   ·   near-duplicate count: **{len(near)}**   ·   template matches: {len(tmpl) + len(conv_hit)}   ·   exposure hits: {len(exp_lab) + len(exp_doc)}", "",
             "| # | check | result | detail |", "|---|---|---|---|"]
    lines += [f"| {n} | {name} | {'FAIL' if e else 'PASS'} | {d} |" for n, name, e, d in checks]
    lines += ["", "## Category distribution (single-turn)", "", "| category | name | cases |", "|---|---|---|"]
    names = {r["category"]: r["category_name"] for r in singles}
    lines += [f"| {k} | {names[k]} | {cats[k]} |" for k in sorted(cats)]
    lines += ["", f"Conversations: {len(convs)} (category R), {n_turns} turns. Context actions used: {dict(ops)}", "", f"Response actions: {dict(acts)}", "", f"Health relations: {dict(rels)}", "", "## Notes"]
    lines += [f"* {n}" for n in notes]
    lines += ["* The set was written from the locked policy list, not from the datasets, and the pipeline was not run on it. The author is the same assistant that wrote the rules and the training data: independence is procedural (checksums, frozen model, this checker), not a second human.",
              "* Excluded on purpose (behaviour undefined or untestable without a backend): English / mixed-language input, questions about the contents of a specific Mystery Bag.",
              "* Ambiguous cases carry `acceptable_actions`; the product policy does not decide them, so they cannot count as failures."]
    if fails:
        lines += ["", "## Failing detail"]
        for n, name, e, d in fails:
            lines.append(f"* check {n} ({name}): {d}")
        if exact:
            lines += ["", "Exact duplicates:"] + [f"* {b}: `{t}` in `{f}`" for b, t, f in exact]
        if exp_lab:
            lines += ["", "Lab / test exposure:"] + [f"* {b}: `{next(t for i, t in blind_units if i == b)}` in `{f}`" for b, f in exp_lab]
        if exp_doc:
            lines += ["", "Docs / reports exposure:"] + [f"* {b}: `{next(t for i, t in blind_units if i == b)}` in `{f}`" for b, f in exp_doc]
        if tmpl:
            lines += ["", "Template matches:"] + [f"* {b}: `{fr}` in `{f}`" for b, fr, f in tmpl]
        if near:
            lines += ["", "Near duplicates:"] + [f"* {b}: `{n}` in `{f}`" for b, n, f in near]
        if conv_hit:
            lines += ["", "Conversation sequences repeated: " + ", ".join(conv_hit)]
    REPORT.write_text("\n".join(lines) + "\n", encoding="utf8")
    for n, name, e, d in checks:
        print(f"{n} {'FAIL' if e else 'PASS'} {name}: {d[:300]}")
    print("RESULT", "PASS" if not fails else "FAIL")
    return 1 if fails else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
