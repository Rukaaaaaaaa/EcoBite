"""Coverage audit: how many dataset messages exercise each situation of evaluation/taxonomy.py.

    python evaluation/coverage_audit.py

Reads dataset/processed/v0.2/{single,conversations}.jsonl ONLY (never tests/blind). Counts are HEURISTIC: structured fields where the dataset has
them (subtype, intent, tags, fields), accent-insensitive regexes otherwise. A regex count can include a few false hits and miss paraphrases, so
read it as an order of magnitude, not as a measurement. Writes reports/evaluation/coverage-audit.{json,md}.
"""

import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "evaluation"))

from common.constraints import strip_accents  # noqa: E402
import taxonomy as T  # noqa: E402

PROC = ROOT / "dataset" / "processed" / "v0.2"
OUT = ROOT / "reports" / "evaluation"


def read(p):
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


class Data:
    def __init__(self):
        self.singles = read(PROC / "single.jsonl")
        self.convs = read(PROC / "conversations.jsonl")
        # one message per distinct normalised text, with the split it lives in
        self.msgs: dict[str, dict] = {}
        for r in self.singles:
            self.msgs.setdefault(strip_accents(r["text"]), {"text": r["text"], "split": r["split"], "cls": r["request_class"]})
        for c in self.convs:
            for t in c["turns"]:
                self.msgs.setdefault(strip_accents(t["text"]), {"text": t["text"], "split": c["split"], "cls": t["request_class"]})

    @staticmethod
    def _count(rows, unit="msgs"):
        rows = list(rows)
        return len(rows), sum(1 for r in rows if r["split"] == "train"), unit

    # --- singles by structured field -------------------------------------------------------
    def sub(self, cls, sub):
        return self._count(r for r in self.singles if r["request_class"] == cls and r["subtype"] == sub)

    def cls_intent(self, cls, intent):
        return self._count(r for r in self.singles if r["request_class"] == cls and intent in (r["intent"] or []))

    def field(self, name):
        return self._count(r for r in self.singles if r["request_class"] == "FOOD_REQUEST" and r.get(name))

    def field_val(self, name, values):
        def has(r):
            v = r.get(name)
            return bool(v) and bool(set(v if isinstance(v, list) else [v]) & set(values))
        return self._count(r for r in self.singles if r["request_class"] == "FOOD_REQUEST" and has(r))

    def style(self, s):
        return self._count(r for r in self.singles if r.get("expression_style") == s)

    def no_match(self, reason):
        return self._count(r for r in self.singles if r.get("no_match_reason") == reason)

    def multi(self):
        def n(r):
            return sum(bool(x) for x in (r["max_price"], r["location"], r["meal_type"], r["avoid"], r["dietary_preferences"], r["intent"]))
        return self._count(r for r in self.singles if r["request_class"] == "FOOD_REQUEST" and n(r) >= 3)

    # --- text regex over all distinct messages ---------------------------------------------
    def rx(self, pattern, cls=None):
        rg = re.compile(pattern)
        return self._count(m for k, m in self.msgs.items() if rg.search(k) and (cls is None or m["cls"] == cls))

    # --- conversations -----------------------------------------------------------------------
    def tag(self, *tags):
        return self._count((c for c in self.convs if c.get("has_state", True) and set(tags) & set(c["tags"])), "convs")

    def action_q_turns(self):
        rows = [{"split": c["split"]} for c in self.convs for t in c["turns"] if (t.get("action_code") or "").startswith("Q")]
        return self._count(rows, "turns")


def verdict(total, unit):
    lo, mid, good = (1, 5, 15) if unit != "msgs" else (1, 10, 30)
    if total == 0:
        return "MISSING"
    return "weak" if total < mid else "moderate" if total < good else "good"


def run():
    D = Data()
    rows = []
    for r in T.ROWS:
        if r["probe"] is None:
            rows.append({"id": r["id"], "total": None, "train": None, "unit": "-", "verdict": "n/a"})
            continue
        total, train, unit = r["probe"](D)
        rows.append({"id": r["id"], "total": total, "train": train, "unit": unit, "verdict": verdict(total, unit)})
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "coverage-audit.json").write_text(json.dumps(rows, ensure_ascii=False, indent=1), encoding="utf8")
    by = {r["id"]: r for r in T.ROWS}
    lines = ["# Coverage audit (generated - do not edit)", "", f"Dataset: dataset/processed/v0.2 ({len(D.singles)} singles, {len(D.convs)} conversations, {len(D.msgs)} distinct messages). tests/blind not read.", "",
             "| id | situation | layer | train in model? | found | in train split | unit | verdict |", "|---|---|---|---|---|---|---|---|"]
    for x in rows:
        t = by[x["id"]]
        lines.append(f"| {x['id']} | {t['name']} | {t['layer']} | {t['train']} | {x['total']} | {x['train']} | {x['unit']} | {x['verdict']} |")
    (OUT / "coverage-audit.md").write_text("\n".join(lines) + "\n", encoding="utf8")
    return rows


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    rows = run()
    from collections import Counter
    print(Counter(r["verdict"] for r in rows))
    for r in rows:
        if r["verdict"] in ("MISSING", "weak"):
            print(r["id"], r["verdict"], r["total"], T.ROWS[[x["id"] for x in T.ROWS].index(r["id"])]["name"])
