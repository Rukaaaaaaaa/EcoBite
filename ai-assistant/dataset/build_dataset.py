"""Build Dataset V0 (JSONL) from the hand-written sources in dataset/raw/source/*.txt.

    python dataset/build_dataset.py

Source line format:   text || INTENT[,INTENT...] || key=value;key=value
Keys: price, loc, meal, diet, avoid, health, time, safety, resp (lists are comma separated).

Derived labelling rules (documented in README, enforced here so they cannot drift):
  * VEGETARIAN intent         -> dietary_preferences gets VEGETARIAN unless VEGAN given explicitly
  * any health_context        -> safety flag CAUTION_HEALTH
  * health_context ALLERGY    -> safety flag ALLERGY_MENTIONED
  * response_type default:    common.rules.derive_response_type (shared with inference)
  * caution_required          = health_context non-empty
Splits are stratified by the first intent: 70 % train / 15 % validation / 15 % test (seeded).
"""

import json
import random
import re
import sys
from collections import defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from common.constraints import strip_accents  # noqa: E402
from common.rules import derive_response_type  # noqa: E402

SOURCE_DIR = HERE / "raw" / "source"
OUT_DIR = HERE / "processed"
SEED = 42
SPLITS = (("train", 0.70), ("validation", 0.15), ("test", 0.15))


def norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", strip_accents(text)).strip()


def split_list(v: str) -> list[str]:
    return [x.strip() for x in v.split(",") if x.strip()]


def parse_line(line: str, source: str, lineno: int) -> dict:
    parts = [p.strip() for p in line.split("||")]
    if len(parts) not in (2, 3):
        raise ValueError(f"{source}:{lineno}: expected 'text || INTENTS [|| attrs]'")
    attrs = {}
    if len(parts) == 3 and parts[2]:
        for kv in parts[2].split(";"):
            if not kv.strip():
                continue
            k, _, v = kv.partition("=")
            attrs[k.strip()] = v.strip()
    intents = split_list(parts[1])
    health = split_list(attrs.get("health", ""))
    diet = split_list(attrs.get("diet", ""))
    safety = split_list(attrs.get("safety", ""))
    if "VEGETARIAN" in intents and not {"VEGAN", "VEGETARIAN"} & set(diet):
        diet.append("VEGETARIAN")
    if health and "CAUTION_HEALTH" not in safety:
        safety.append("CAUTION_HEALTH")
    if "ALLERGY" in health and "ALLERGY_MENTIONED" not in safety:
        safety.append("ALLERGY_MENTIONED")
    has_constraint = any(attrs.get(k) for k in ("price", "loc", "avoid", "diet"))
    resp = attrs.get("resp") or derive_response_type(intents, health, has_constraint)
    return {
        "text": parts[0],
        "intent": intents,
        "meal_type": split_list(attrs.get("meal", "")),
        "max_price": int(attrs["price"]) if attrs.get("price") else None,
        "location": attrs.get("loc") or None,
        "dietary_preferences": diet,
        "avoid": split_list(attrs.get("avoid", "")),
        "health_context": health,
        "time_context": attrs.get("time") or None,
        "safety_flags": safety,
        "response_type": resp,
        "caution_required": bool(health),
        "source": source,
    }


def main() -> None:
    records, seen = [], {}
    for path in sorted(SOURCE_DIR.glob("[0-9][0-9]_*.txt")):  # v0.1 sources only; boundary_*.txt use another format (build_boundary.py)
        for lineno, raw in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
            line = raw.strip()
            if not line or line.startswith("#"):
                continue
            rec = parse_line(line, path.name, lineno)
            key = norm(rec["text"]) or rec["text"]
            if key in seen:
                print(f"skip duplicate ({path.name}:{lineno}): {rec['text']!r} == {seen[key]!r}")
                continue
            seen[key] = rec["text"]
            records.append(rec)

    rng = random.Random(SEED)
    by_group = defaultdict(list)
    for r in records:
        by_group[r["intent"][0]].append(r)
    for group in sorted(by_group):
        items = by_group[group]
        rng.shuffle(items)
        n = len(items)
        n_test = max(1, round(n * SPLITS[2][1]))
        n_val = max(1, round(n * SPLITS[1][1]))
        for i, r in enumerate(items):
            r["split"] = "test" if i < n_test else "validation" if i < n_test + n_val else "train"

    OUT_DIR.mkdir(exist_ok=True)
    records.sort(key=lambda r: (r["split"], r["source"], r["text"]))
    for i, r in enumerate(records, 1):
        r["id"] = f"v0-{i:04d}"
    for split, _ in SPLITS:
        rows = [r for r in records if r["split"] == split]
        with open(OUT_DIR / f"{split}.jsonl", "w", encoding="utf8", newline="\n") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
        print(f"{split:<11} {len(rows)}")
    print(f"total       {len(records)}")


if __name__ == "__main__":
    main()
