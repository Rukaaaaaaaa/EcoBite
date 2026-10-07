"""Build the boundary / behaviour datasets (JSONL) from dataset/raw/source/boundary_*.txt.

    python dataset/build_boundary.py

Outputs (the v0.1 dataset in dataset/processed/*.jsonl is NOT touched):
    dataset/processed/boundary/single.jsonl         one record per message (train / validation / test split, grouped by `group`)
    dataset/processed/boundary/conversations.jsonl  one record per multi-turn conversation (evaluation only)

Source line:   text || key=value;key=value        Directive:  @key=value;key=value  (defaults for the following lines)
Keys: class sub trap ctx ambiguous group scenario reason intent food price loc loc_text meal diet avoid health time
Conversation block:  === id | title   followed by turns   text || c=O|F|I;sub=...;e=EXPECTED;a=0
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

SRC = HERE / "raw" / "source"
OUT = HERE / "processed" / "boundary"
SEED = 42
SINGLE_FILES = [
    "boundary_out_of_scope.txt", "boundary_adversarial.txt", "boundary_invalid_food.txt",
    "boundary_no_match.txt", "boundary_food_contrast.txt",
]
CONV_FILE = "boundary_repeated_conversations.txt"
CLASS_CODE = {"O": "OUT_OF_SCOPE", "F": "FOOD_REQUEST", "I": "INVALID_FOOD"}


def attrs_of(s: str) -> dict:
    out = {}
    for kv in s.split(";"):
        if kv.strip():
            k, _, v = kv.partition("=")
            out[k.strip()] = v.strip()
    return out


def lst(v: str | None) -> list[str]:
    return [x.strip() for x in (v or "").split(",") if x.strip()]


def norm(t: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", strip_accents(t)).strip()


def parse_single(path: Path) -> list[dict]:
    rows, defaults = [], {}
    for n, raw in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("@"):
            defaults = attrs_of(line[1:])
            continue
        text, _, tail = line.partition("||")
        a = {**defaults, **attrs_of(tail)}
        if "class" not in a:
            raise ValueError(f"{path.name}:{n}: no class (add a @class=... directive)")
        rows.append({
            "text": text.strip(),
            "request_class": a["class"],
            "subtype": a.get("sub"),
            "scenario": a.get("scenario"),
            "no_match_reason": a.get("reason"),
            "keyword_trap": a.get("trap") == "1",
            "context": a.get("ctx"),                       # followup | standalone | None
            "ambiguous": a.get("ambiguous") == "1",
            "group": a.get("group"),
            "intent": lst(a.get("intent")),
            "food_text": a.get("food"),
            "max_price": int(a["price"]) if a.get("price") else None,
            "location": a.get("loc"),
            "location_text": a.get("loc_text"),
            "meal_type": lst(a.get("meal")),
            "dietary_preferences": lst(a.get("diet")),
            "avoid": lst(a.get("avoid")),
            "health_context": lst(a.get("health")),
            "time_context": a.get("time"),
            "source": f"{path.name}:{n}",
        })
    return rows


def parse_conversations(path: Path) -> list[dict]:
    convs, cur = [], None
    for n, raw in enumerate(path.read_text(encoding="utf8").splitlines(), 1):
        line = raw.strip()
        if not line or line.startswith("#"):
            continue
        if line.startswith("==="):
            cid, _, title = line[3:].partition("|")
            cur = {"id": cid.strip(), "title": title.strip(), "turns": [], "source": f"{path.name}:{n}"}
            convs.append(cur)
            continue
        text, _, tail = line.partition("||")
        a = attrs_of(tail)
        cur["turns"].append({
            "text": text.strip(), "request_class": CLASS_CODE.get(a.get("c", ""), a.get("c")), "subtype": a.get("sub"),
            "expected": a.get("e"), "availability": False if a.get("a") == "0" else None,
        })
    return convs


def main() -> None:
    singles = []
    for f in SINGLE_FILES:
        singles += parse_single(SRC / f)
    # grouped, stratified split: a trap and its contrast partner always land in the same split
    rng = random.Random(SEED)
    buckets = defaultdict(list)  # (class, subtype) -> list of group keys
    members = defaultdict(list)
    for i, r in enumerate(singles):
        key = r["group"] or f"_single_{i}"
        members[key].append(r)
    for key, rs in members.items():
        buckets[(rs[0]["request_class"], rs[0]["subtype"] or "")].append(key)
    split_of = {}
    for _, keys in sorted(buckets.items(), key=lambda kv: str(kv[0])):
        keys.sort()
        rng.shuffle(keys)
        n = len(keys)
        n_test, n_val = round(n * 0.15), round(n * 0.15)
        for j, k in enumerate(keys):
            split_of[k] = "test" if j < n_test else "validation" if j < n_test + n_val else "train"
    for i, r in enumerate(singles):
        r["split"] = split_of[r["group"] or f"_single_{i}"]
        r["id"] = f"b-{i + 1:04d}"
    convs = parse_conversations(SRC / CONV_FILE)
    OUT.mkdir(parents=True, exist_ok=True)
    with open(OUT / "single.jsonl", "w", encoding="utf8", newline="\n") as f:
        for r in singles:
            f.write(json.dumps({k: r[k] for k in ("id", "text", "request_class", "subtype", "scenario", "no_match_reason", "keyword_trap", "context",
                                                   "ambiguous", "group", "intent", "food_text", "max_price", "location", "location_text", "meal_type",
                                                   "dietary_preferences", "avoid", "health_context", "time_context", "source", "split")}, ensure_ascii=False) + "\n")
    with open(OUT / "conversations.jsonl", "w", encoding="utf8", newline="\n") as f:
        for c in convs:
            f.write(json.dumps(c, ensure_ascii=False) + "\n")
    print(f"single messages: {len(singles)}   conversations: {len(convs)}   turns: {sum(len(c['turns']) for c in convs)}")


if __name__ == "__main__":
    main()
