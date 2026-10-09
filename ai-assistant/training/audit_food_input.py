"""Audit of how well the datasets cover real food input (short names, typos, no-diacritics, colloquial, hard negatives, multi-turn context).

    python training/audit_food_input.py          # writes reports/food-input-audit.md   (before = v0.1 + v0.2 + boundary + health; after = + v0.3)

Read-only. tests/blind is never opened. Counts are heuristics on the TEXT (the same resolver that the pipeline uses), so a "typo" here means "a spelling the resolver would ask about".
"""

from __future__ import annotations

import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

import food_names as FN  # noqa: E402
from common.constraints import strip_accents  # noqa: E402

D = ROOT / "dataset" / "processed"
OUT = ROOT / "reports" / "food-input-audit.md"
DIAC = re.compile(r"[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]", re.I)
VI_FUNCTION = re.compile(r"\b(toi|minh|muon|an|cho|tim|them|goi y|mon|do an|quan|duoi|gia)\b")


def read(p):
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()] if p.exists() else []


def norm(s):
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", strip_accents(s))).strip()


def has_food_name(text: str) -> bool:
    p = norm(text).split()
    return any(" ".join(p[i:i + n]) in FN.TABLE for i in range(len(p)) for n in (1, 2, 3))


def load(name: str) -> list[dict]:
    """-> rows with keys text, cls (FOOD_REQUEST / OUT_OF_SCOPE / INVALID_FOOD), split, style"""
    rows = []
    if name == "v0.1":
        for sp in ("train", "validation", "test"):
            for r in read(D / f"{sp}.jsonl"):
                rows.append({"text": r["text"], "cls": "OUT_OF_SCOPE" if r.get("intent") == ["UNKNOWN"] else "FOOD_REQUEST", "split": sp, "style": None})
    elif name in ("v0.2", "boundary", "health", "v0.3"):
        path = {"v0.2": D / "v0.2" / "single.jsonl", "boundary": D / "boundary" / "single.jsonl", "health": D / "health" / "single.jsonl", "v0.3": D / "v0.3" / "single.jsonl"}[name]
        for r in read(path):
            rows.append({"text": r["text"], "cls": r.get("request_class", "FOOD_REQUEST"), "split": r.get("split") or "?", "style": r.get("expression_style") or (r.get("style") or [None])[0] if isinstance(r.get("style"), list) else r.get("expression_style"),
                         "hn": bool(r.get("hard_negative") or r.get("keyword_trap")), "variation": r.get("variation")})
    return rows


def convs(name: str) -> int:
    paths = {"v0.1": [], "v0.2": [D / "v0.2" / "conversations.jsonl"], "boundary": [D / "boundary" / "conversations.jsonl"], "health": [D / "health" / "conversations.jsonl"], "v0.3": [D / "v0.3" / "conversations.jsonl"]}[name]
    return sum(len(read(p)) for p in paths)


def stats(rows: list[dict], n_conv: int) -> dict:
    food = [r for r in rows if r["cls"] == "FOOD_REQUEST"]
    with_name = [r for r in rows if has_food_name(r["text"])]
    short = [r for r in food if len(norm(r["text"]).split()) <= 3 and has_food_name(r["text"])]
    single = [r for r in food if len(norm(r["text"]).split()) == 1 and has_food_name(r["text"])]
    typo = [r for r in rows if (FN.resolve(r["text"]) or {}).get("tier") == "typo"]
    nodiac = [r for r in food if not DIAC.search(r["text"]) and VI_FUNCTION.search(r["text"])]
    hn = [r for r in rows if r["cls"] == "OUT_OF_SCOPE" and has_food_name(r["text"])]
    colloq = [r for r in rows if r.get("style") in ("colloquial", "short")]
    seen, dup = {}, 0
    for r in rows:
        k = norm(r["text"])
        dup += k in seen
        seen[k] = 1
    frames = Counter(" ".join(norm(r["text"]).split()[:3]) for r in food)
    top = sum(c for _, c in frames.most_common(10)) / max(len(food), 1)
    return {"rows": len(rows), "food requests": len(food), "rows with a known food name": len(with_name), "short food requests (<= 3 words, name inside)": len(short),
            "single-word food requests": len(single), "typo (resolver asks first)": len(typo), "no-diacritics food requests": len(nodiac),
            "hard negatives (not a request, holds a food name)": len(hn), "food-name rows that are NOT requests": f"{100 * len([r for r in with_name if r['cls'] != 'FOOD_REQUEST']) / max(len(with_name), 1):.1f}%",
            "exact duplicates (normalised)": dup, "share of the 10 most common 3-word openings": f"{100 * top:.1f}%", "multi-turn conversations": n_conv}


def main() -> None:
    before_names = ["v0.1", "v0.2", "boundary", "health"]
    before_rows = [r for n in before_names for r in load(n)]
    after_rows = before_rows + load("v0.3")
    sb, sa = stats(before_rows, sum(convs(n) for n in before_names)), stats(after_rows, sum(convs(n) for n in before_names + ["v0.3"]))
    per = {n: stats(load(n), convs(n)) for n in before_names + ["v0.3"]}
    L = ["# Food input audit - before / after v0.3", "",
         "Read-only audit of `dataset/processed` (v0.1, v0.2, boundary, health, and the new v0.3). `tests/blind` was not opened. Heuristics run on the text with the same food-name table as the pipeline (`inference/food_names.py`).", "",
         "| measure | before (v0.1 + v0.2 + boundary + health) | after (+ v0.3) |", "|---|---|---|"]
    L += [f"| {k} | {sb[k]} | {sa[k]} |" for k in sb]
    L += ["", "## By source", "", "| measure | " + " | ".join(per) + " |", "|---|" + "---|" * len(per)]
    L += [f"| {k} | " + " | ".join(str(per[n][k]) for n in per) + " |" for k in sb]
    L += ["", "## Findings (before v0.3)", "",
          f"* **Short food names were almost absent:** {sb['short food requests (<= 3 words, name inside)']} food requests of <= 3 words with a known name in {sb['rows']} rows, {sb['single-word food requests']} single-word requests. The old sets teach \"a full request sentence\".",
          f"* **Typos: {sb['typo (resolver asks first)']}.** The model never saw `shushi`, `susi`, `comm tấm`.",
          f"* **No-diacritics:** {sb['no-diacritics food requests']} rows, mostly generic (`an chay thoi`), rarely a named food with a price / place.",
          f"* **Hard negatives around a food name:** {sb['hard negatives (not a request, holds a food name)']} in total, only {per['v0.1']['hard negatives (not a request, holds a food name)']} in v0.1; they sit in v0.2 and the boundary set.",
          f"* **Food-keyword dependence:** the share of food-name rows that are NOT requests is {per['v0.1']['food-name rows that are NOT requests']} in v0.1 (a food word almost always meant a request), {per['v0.2']['food-name rows that are NOT requests']} in v0.2, {per['boundary']['food-name rows that are NOT requests']} in the boundary set, {per['health']['food-name rows that are NOT requests']} in health.",
          f"* **Templating:** the 10 most common 3-word openings cover {per['v0.1']['share of the 10 most common 3-word openings']} / {per['v0.2']['share of the 10 most common 3-word openings']} / {per['boundary']['share of the 10 most common 3-word openings']} / {per['health']['share of the 10 most common 3-word openings']} of the food requests. v0.3 is MORE concentrated ({per['v0.3']['share of the 10 most common 3-word openings']}) because short frames (`cho tôi X`, `thèm X`) are short by nature; it is rotated across 35 foods, but it is a known weakness.",
          "* **Cross-source duplicates:** the same normalised sentence appears in several old sources (the `exact duplicates` row counts them across the combined set; inside each source it is 0-2). v0.3 drops every sentence that already exists in an older set, so none of its rows can sit in an old train split and a new test split.",
          f"* **Multi-turn:** {sb['multi-turn conversations']} conversations exist. They cover ADD / REMOVE / CHANGE / RESET / REFERENCE; REPLACE and \"RESET keeps the allergy\" were not labelled behaviour (v0.3 adds {per['v0.3']['multi-turn conversations']}).", "",
          "These are counts of text patterns, not model results. Whether the model improves is only known after a retraining that has NOT been run."]
    OUT.write_text("\n".join(L) + "\n", encoding="utf8")
    print("\n".join(L[:20]))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
