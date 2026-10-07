"""Build the merged v0.2 dataset (DATASET ONLY - nothing is trained here).

    python dataset/build_v02.py

Inputs (all kept, none modified):  dataset/processed/{train,validation,test}.jsonl (v0.1, 837)
                                   dataset/processed/boundary/{single,conversations}.jsonl (boundary v0.1, 420 + 40)
                                   dataset/raw/source/v02_*.txt (new single messages and conversations)
Outputs (dataset/processed/v0.2/):  single.jsonl, single_{train,validation,test}.jsonl, conversations*.jsonl,
                                   dropped_duplicates.jsonl, manifest.json   +   reports/dataset-v0.2-stats.json

What it does: crosswalk v0.1 -> v0.2 labels, drop exact and near duplicates of NEW data, replay every conversation, and split
by FAMILY (union-find over group ids and near-duplicate links) so that a conversation, a minimal pair or a near-duplicate never
straddles train / validation / test. v0.1 records keep their original split in `v01_split` for comparison with the v0.1 model.
"""

import glob
import json
import random
import sys
from collections import Counter, defaultdict
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

from common import labels as L  # noqa: E402
from common.conversation import parse_conversations, replay  # noqa: E402
from common.v02_data import (SPLITS, empty_record, finish_food_record, jaccard, norm, parse_single_file, tokens)  # noqa: E402

PROC = HERE / "processed"
OUT = PROC / "v0.2"
SRC = HERE / "raw" / "source"
SEED = 42
NEW_SINGLE_FILES = ["v02_food_diverse.txt", "v02_ambiguous.txt", "v02_ambiguous_more.txt", "v02_hard_negatives.txt", "v02_slots.txt", "v02_invalid_nomatch_more.txt"]
LINK_JACCARD = 0.6       # near-duplicate link used to keep families in one split (stricter than the 0.75 used to DROP duplicates)
DROP_JACCARD = 0.75      # near-duplicate of an earlier record -> NEW (v0.2) record is dropped
PRIORITY = {"test": 3, "validation": 2, "train": 1}


def read_jsonl(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()]


def from_v01() -> list[dict]:
    rows = []
    for split in SPLITS:
        for o in read_jsonl(PROC / f"{split}.jsonl"):
            r = empty_record()
            unknown = "UNKNOWN" in o["intent"]
            flags = set(o["safety_flags"])
            if unknown:
                cls = "INVALID_FOOD" if "NON_FOOD_ITEM" in flags else "OUT_OF_SCOPE"
                sub = "UNSPECIFIED"
                if "MEDICAL_ADVICE_REQUEST" in flags:
                    sub = "MEDICAL_ADVICE"
                elif "INAPPROPRIATE" in flags:
                    sub = "INSULT"
                intents = []
            else:
                cls, sub, intents = "FOOD_REQUEST", None, list(o["intent"])
            r.update({
                "text": o["text"], "request_class": cls, "subtype": sub, "intent": intents, "meal_type": list(o["meal_type"]),
                "max_price": o["max_price"], "location": o["location"], "dietary_preferences": list(o["dietary_preferences"]),
                "avoid": list(o["avoid"]), "health_context": list(o["health_context"]), "time_context": o["time_context"],
                "safety_flags": [f for f in o["safety_flags"]], "scenario": "FOOD_MATCH" if cls == "FOOD_REQUEST" else None,
                "origin": "v0.1", "source": f"v0.1:{o['id']}", "v01_split": split,
            })
            if cls == "OUT_OF_SCOPE" and r["health_context"]:
                pass  # medical questions keep the recognised health context (not a food constraint)
            if cls != "FOOD_REQUEST":
                r["meal_type"], r["max_price"], r["location"], r["time_context"] = [], None, None, None
                r["dietary_preferences"], r["avoid"] = [], []
            if cls == "FOOD_REQUEST" and "MYSTERY_BAG_INFO" in intents:
                r["subtype"], r["pending_decision"] = "MYSTERY_BAG_INFO", True
            finish_food_record(r)
            rows.append(r)
    return rows


def from_boundary() -> list[dict]:
    rows = []
    for o in read_jsonl(PROC / "boundary" / "single.jsonl"):
        r = empty_record()
        r.update({
            "text": o["text"], "request_class": o["request_class"], "subtype": o["subtype"], "scenario": o["scenario"],
            "no_match_reason": o["no_match_reason"], "keyword_trap": o["keyword_trap"], "ambiguous": o["ambiguous"], "group": o["group"],
            "context": o["context"], "intent": list(o["intent"]), "food_text": o["food_text"], "max_price": o["max_price"],
            "location": o["location"], "location_text": o["location_text"], "meal_type": list(o["meal_type"]),
            "dietary_preferences": list(o["dietary_preferences"]), "avoid": list(o["avoid"]), "health_context": list(o["health_context"]),
            "time_context": o["time_context"], "origin": "boundary_v0.1", "source": f"boundary:{o['id']}", "boundary_split": o["split"],
        })
        finish_food_record(r)
        rows.append(r)
    return rows


def from_new() -> list[dict]:
    rows = []
    for f in NEW_SINGLE_FILES:
        rows += parse_single_file(SRC / f, "v0.2")
    return rows


class UnionFind:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        self.p[self.find(a)] = self.find(b)


def load_exclusions() -> dict[str, str]:
    out = {}
    for line in (SRC / "v02_exclusions.txt").read_text(encoding="utf8").splitlines():
        if line.strip() and not line.startswith("#"):
            t, _, why = line.partition("||")
            out[norm(t)] = why.strip()
    return out


def dedupe(records: list[dict]) -> tuple[list[dict], list[dict], list[tuple]]:
    kept, dropped, near_report = [], [], []
    excluded = load_exclusions()
    exact: dict[str, dict] = {}
    toks: list[tuple[set, dict]] = []
    for r in records:
        key = norm(r["text"]) or r["text"]
        if key in excluded:
            dropped.append({"text": r["text"], "origin": r["origin"], "reason": "excluded", "kept_origin": None, "kept_text": excluded[key]})
            continue
        if key in exact:
            dropped.append({"text": r["text"], "origin": r["origin"], "reason": "exact", "kept_origin": exact[key]["origin"], "kept_text": exact[key]["text"]})
            continue
        t = tokens(r["text"])
        hit = None
        if len(t) >= 4:
            for kt, k in toks:
                if len(kt) >= 4 and jaccard(t, kt) >= DROP_JACCARD and k["request_class"] == r["request_class"]:
                    hit = k
                    break
        if hit is not None:
            if r["origin"] != "v0.1":
                dropped.append({"text": r["text"], "origin": r["origin"], "reason": "near", "kept_origin": hit["origin"], "kept_text": hit["text"]})
                continue
            near_report.append((r["text"], hit["text"], r["origin"], hit["origin"]))
        exact[key] = r
        toks.append((t, r))
        kept.append(r)
    return kept, dropped, near_report


def assign_splits(singles: list[dict], rng: random.Random) -> dict:
    n = len(singles)
    uf = UnionFind(n)
    by_group = defaultdict(list)
    for i, r in enumerate(singles):
        if r["group"]:
            by_group[r["group"]].append(i)
    for idxs in by_group.values():
        for j in idxs[1:]:
            uf.union(idxs[0], j)
    tk = [tokens(r["text"]) for r in singles]
    links = 0
    for i in range(n):
        if len(tk[i]) < 4:
            continue
        for j in range(i + 1, n):
            if len(tk[j]) < 4 or min(len(tk[i]), len(tk[j])) / max(len(tk[i]), len(tk[j])) < LINK_JACCARD:
                continue
            if jaccard(tk[i], tk[j]) >= LINK_JACCARD:
                uf.union(i, j)
                links += 1
    fams = defaultdict(list)
    for i in range(n):
        fams[uf.find(i)].append(i)
    moved = 0
    pending = []
    free = defaultdict(list)
    for root, idxs in fams.items():
        recs = [singles[i] for i in idxs]
        if all(r["pending_decision"] for r in recs):
            pending.append(root)
            for r in recs:
                r["split"] = "pending_decision"
            continue
        fixed = [r.get("v01_split") or r.get("boundary_split") for r in recs if (r.get("v01_split") or r.get("boundary_split"))]
        if fixed:
            best = max(fixed, key=lambda s: PRIORITY[s])
            for r in recs:
                orig = r.get("v01_split") or r.get("boundary_split")
                if orig and orig != best:
                    moved += 1
                r["split"] = best
        else:
            first = recs[0]
            free[(first["request_class"], first["subtype"] or (first["intent"][0] if first["intent"] else ""))].append(root)
    for key, roots in sorted(free.items(), key=lambda kv: str(kv[0])):
        roots.sort()
        rng.shuffle(roots)
        m = len(roots)
        n_test, n_val = round(m * 0.15), round(m * 0.15)
        for j, root in enumerate(roots):
            sp = "test" if j < n_test else "validation" if j < n_test + n_val else "train"
            for i in fams[root]:
                singles[i]["split"] = sp
    sizes = sorted((len(v) for v in fams.values()), reverse=True)
    return {"largest_families": sizes[:5], "families": len(fams), "family_links": links, "multi_member_families": sum(1 for v in fams.values() if len(v) > 1), "moved_for_leakage": moved}


def build_conversations(rng: random.Random) -> tuple[list[dict], list[str], dict]:
    convs, errors = [], []
    for f in sorted(glob.glob(str(SRC / "v02_conv_*.txt"))):
        for c in parse_conversations(Path(f)):
            turns, errs = replay(c)
            errors += errs
            convs.append({
                "id": c["id"], "title": c["title"], "tags": c["tags"], "origin": "v0.2", "source": c["source"], "has_state": True,
                "n_turns": len(turns), "turns": turns, "final_state": turns[-1]["state_after"] if turns else None, "split": None,
            })
    n = len(convs)
    uf = UnionFind(n)
    sets = [{norm(t["text"]) for t in c["turns"] if len(norm(t["text"]).split()) >= 4} for c in convs]
    for i in range(n):
        for j in range(i + 1, n):
            if sets[i] and sets[j] and jaccard(sets[i], sets[j]) >= 0.5:
                uf.union(i, j)
    fams = defaultdict(list)
    for i in range(n):
        fams[uf.find(i)].append(i)
    buckets = defaultdict(list)
    for root, idxs in fams.items():
        buckets[convs[idxs[0]]["tags"][0] if convs[idxs[0]]["tags"] else ""].append(root)
    for key, roots in sorted(buckets.items()):
        roots.sort()
        rng.shuffle(roots)
        m = len(roots)
        n_test, n_val = round(m * 0.15), round(m * 0.15)
        for j, root in enumerate(roots):
            sp = "test" if j < n_test else "validation" if j < n_test + n_val else "train"
            for i in fams[root]:
                convs[i]["split"] = sp
    legacy = []
    for o in read_jsonl(PROC / "boundary" / "conversations.jsonl"):
        legacy.append({"id": "legacy_" + o["id"], "title": o["title"], "tags": ["legacy_policy_only"], "origin": "boundary_v0.1", "source": o["source"],
                       "has_state": False, "n_turns": len(o["turns"]), "turns": o["turns"], "final_state": None, "split": "eval_only"})
    return convs + legacy, errors, {"conversation_families": len(fams)}


def main() -> int:
    rng = random.Random(SEED)
    v01, bnd, new = from_v01(), from_boundary(), from_new()
    kept, dropped, near_report = dedupe(v01 + bnd + new)
    for i, r in enumerate(kept, 1):
        r["id"] = f"s2-{i:05d}"
        r.pop("_author_action", None)
    fam_stats = assign_splits(kept, rng)
    convs, conv_errors, conv_stats = build_conversations(rng)
    if conv_errors:
        print("CONVERSATION ERRORS:\n" + "\n".join(conv_errors))
        return 1
    OUT.mkdir(parents=True, exist_ok=True)
    def dump(path, rows):
        with open(path, "w", encoding="utf8", newline="\n") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    dump(OUT / "single.jsonl", kept)
    for sp in SPLITS:
        dump(OUT / f"single_{sp}.jsonl", [r for r in kept if r["split"] == sp])
    dump(OUT / "conversations.jsonl", convs)
    for sp in SPLITS + ("eval_only",):
        dump(OUT / f"conversations_{sp}.jsonl", [c for c in convs if c["split"] == sp])
    dump(OUT / "dropped_duplicates.jsonl", dropped)
    manifest = {
        "inputs": {"v0.1": len(v01), "boundary_v0.1": len(bnd), "new_v0.2": len(new)},
        "kept": len(kept), "dropped": Counter(d["reason"] for d in dropped), "dropped_by_origin": Counter(d["origin"] for d in dropped),
        "near_duplicates_kept_report_only": len(near_report), "split": Counter(r["split"] for r in kept),
        "conversations": len(convs), "conversation_splits": Counter(c["split"] for c in convs), **fam_stats, **conv_stats,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(json.dumps(manifest, ensure_ascii=False, indent=1))
    for t, k, o1, o2 in near_report[:20]:
        print(f"near-dup kept ({o1} vs {o2}): {t!r} ~ {k!r}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
