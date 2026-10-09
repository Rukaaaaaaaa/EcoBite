"""Build the health-context dataset (DATASET ONLY - nothing is trained here).

    python dataset/build_health.py

Inputs : dataset/raw/source/health_*.txt (hand-written; singles) and health_conv_*.txt (conversations)
Outputs: dataset/processed/health/  single.jsonl, single_{train,validation,test}.jsonl, conversations*.jsonl, dropped_duplicates.jsonl, manifest.json

Steps: parse -> derive -> check every gold label against the policy TABLE (common/health.py) -> drop exact / near duplicates with the SAME label ->
split by FAMILY (union-find over group ids and near-duplicate links, conversations included) so that a minimal pair, a near-duplicate or a
conversation never straddles two splits. It reads nothing from tests/blind and nothing from the v0.1 / v0.2 data.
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

from common import health_data as D  # noqa: E402
from common.v02_data import jaccard, norm, tokens  # noqa: E402

SRC = HERE / "raw" / "source"
OUT = HERE / "processed" / "health"
SEED = 42
LINK_JACCARD = 0.6      # families: links rows that are close in wording
DROP_JACCARD = 0.8      # near-duplicate with the same label -> dropped
RATIOS = {"train": 0.70, "validation": 0.15, "test": 0.15}
MIN_TOKENS = 4          # shorter rows are not linked by similarity (too many false links)


class UF:
    def __init__(self, n):
        self.p = list(range(n))

    def find(self, x):
        while self.p[x] != x:
            self.p[x] = self.p[self.p[x]]
            x = self.p[x]
        return x

    def union(self, a, b):
        self.p[self.find(a)] = self.find(b)


def label_key(r: dict) -> tuple:
    return (r["rel"], r["request_class"], tuple(sorted(r["health_groups"])), tuple(sorted(r["avoid"])), tuple(sorted(r["diet"])), tuple(sorted(r["pref"])))


def load_singles() -> tuple[list[dict], list[str]]:
    rows, errs = [], []
    for f in sorted(glob.glob(str(SRC / "health_*.txt"))):
        if "health_conv_" in f:
            continue
        for r in D.parse_singles(Path(f)):
            D.derive(r)
            errs += D.check_single(r)
            rows.append(r)
    return rows, errs


def dedupe(rows: list[dict]) -> tuple[list[dict], list[dict], list[str]]:
    kept, dropped, errs, seen = [], [], [], {}
    for r in rows:
        k = norm(r["text"])
        if k in seen:
            dropped.append({"text": r["text"], "reason": "exact", "of": seen[k]["text"], "source": r["source"]})
            if label_key(seen[k]) != label_key(r):
                errs.append(f"{r['source']}: exact duplicate of {seen[k]['source']} with a DIFFERENT label")
            continue
        seen[k] = r
        kept.append(r)
    toks = [tokens(r["text"]) for r in kept]
    drop = set()
    for i in range(len(kept)):
        if i in drop or len(toks[i]) < MIN_TOKENS:
            continue
        for j in range(i + 1, len(kept)):
            if j in drop or len(toks[j]) < MIN_TOKENS or jaccard(toks[i], toks[j]) < DROP_JACCARD:
                continue
            if label_key(kept[i]) == label_key(kept[j]):
                drop.add(j)
                dropped.append({"text": kept[j]["text"], "reason": f"near-duplicate (jaccard {jaccard(toks[i], toks[j]):.2f})", "of": kept[i]["text"], "source": kept[j]["source"]})
            elif not (kept[i]["group"] and kept[i]["group"] == kept[j]["group"]):
                errs.append(f"near-identical wording, different labels: {kept[i]['text']!r} ({kept[i]['rel']}) vs {kept[j]['text']!r} ({kept[j]['rel']})")
    return [r for i, r in enumerate(kept) if i not in drop], dropped, errs


def load_convs() -> tuple[list[dict], list[str]]:
    out, errs = [], []
    for f in sorted(glob.glob(str(SRC / "health_conv_*.txt"))):
        for c in D.parse_convs(Path(f)):
            turns, e = D.replay(c)
            errs += e
            states = {t["state_after"] and json.dumps(t["state_after"], sort_keys=True) for t in turns if t.get("state_after")}
            out.append({"id": c["id"], "title": c["title"], "tags": c["tags"], "n_turns": len(turns), "turns": turns, "final": c["final"], "source": c["source"], "origin": "health_v1"})
    ids = [c["id"] for c in out]
    errs += [f"duplicate conversation id {i}" for i, n in Counter(ids).items() if n > 1]
    return out, errs


def assign_splits(singles: list[dict], convs: list[dict], rng: random.Random) -> None:
    nodes = [("s", i) for i in range(len(singles))] + [("c", i) for i in range(len(convs))]
    idx = {n: k for k, n in enumerate(nodes)}
    uf = UF(len(nodes))
    by_group = defaultdict(list)
    for i, r in enumerate(singles):
        if r["group"]:
            by_group[r["group"]].append(idx[("s", i)])
    for members in by_group.values():
        for m in members[1:]:
            uf.union(members[0], m)
    texts = [(("s", i), tokens(r["text"])) for i, r in enumerate(singles)]
    texts += [(("c", i), set().union(*(tokens(t["text"]) for t in c["turns"]))) for i, c in enumerate(convs)]
    single_toks = [t for n, t in texts if n[0] == "s"]
    for a in range(len(single_toks)):
        if len(single_toks[a]) < MIN_TOKENS:
            continue
        for b in range(a + 1, len(single_toks)):
            if len(single_toks[b]) >= MIN_TOKENS and jaccard(single_toks[a], single_toks[b]) >= LINK_JACCARD:
                uf.union(idx[("s", a)], idx[("s", b)])
    for ci, c in enumerate(convs):                                         # a conversation joins the family of any single it quotes
        for t in c["turns"]:
            tt = tokens(t["text"])
            if len(tt) < MIN_TOKENS:
                continue
            for si, st in enumerate(single_toks):
                if len(st) >= MIN_TOKENS and jaccard(tt, st) >= 0.7:
                    uf.union(idx[("c", ci)], idx[("s", si)])
    fam = defaultdict(list)
    for n in nodes:
        fam[uf.find(idx[n])].append(n)
    key_of = lambda members: ("CONV" if members[0][0] == "c" else singles[members[0][1]]["rel"] + ("/OOS" if singles[members[0][1]]["request_class"] != "FOOD_REQUEST" else ""))  # noqa: E731
    total = Counter()
    for members in fam.values():
        total[key_of(members)] += len(members)
    assigned = defaultdict(Counter)
    order = sorted(fam.values(), key=lambda m: (-len(m), min(idx[x] for x in m)))
    rng.shuffle(order)
    order.sort(key=lambda m: -len(m))
    for members in order:
        k = key_of(members)
        sp = max(RATIOS, key=lambda s: RATIOS[s] * total[k] - assigned[k][s])
        assigned[k][sp] += len(members)
        for kind, i in members:
            (singles if kind == "s" else convs)[i]["split"] = sp
    for kind, i in nodes:
        if kind == "s":
            singles[i]["family"] = f"f{uf.find(idx[(kind, i)])}"
        else:
            convs[i]["family"] = f"f{uf.find(idx[(kind, i)])}"


def dump(path: Path, rows: list[dict]) -> None:
    path.write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows), encoding="utf8")


def main() -> int:
    rng = random.Random(SEED)
    rows, errs = load_singles()
    singles, dropped, e2 = dedupe(rows)
    convs, e3 = load_convs()
    errs += e2 + e3
    if errs:
        print(f"{len(errs)} label / replay errors - nothing written:")
        for e in errs[:80]:
            print("  -", e)
        return 1
    assign_splits(singles, convs, rng)
    for i, r in enumerate(singles, 1):
        r["id"] = f"hs-{i:04d}"
    OUT.mkdir(parents=True, exist_ok=True)
    dump(OUT / "single.jsonl", singles)
    dump(OUT / "conversations.jsonl", convs)
    for sp in RATIOS:
        dump(OUT / f"single_{sp}.jsonl", [r for r in singles if r["split"] == sp])
        dump(OUT / f"conversations_{sp}.jsonl", [c for c in convs if c["split"] == sp])
    dump(OUT / "dropped_duplicates.jsonl", dropped)
    food = [r for r in singles if r["request_class"] == "FOOD_REQUEST"]
    manifest = {
        "singles_written": len(rows), "singles_kept": len(singles), "dropped_duplicates": len(dropped), "conversations": len(convs),
        "conversation_turns": sum(c["n_turns"] for c in convs), "by_relation_food": dict(Counter(r["rel"] for r in food)), "out_of_scope_rows": len(singles) - len(food),
        "hard_negatives": sum(1 for r in singles if r["hn"]), "hard_negatives_by_type": dict(Counter(r["hn"] for r in singles if r["hn"])),
        "single_split": dict(Counter(r["split"] for r in singles)), "conversation_split": dict(Counter(c["split"] for c in convs)),
        "split_by_relation": {rel: dict(Counter(r["split"] for r in food if r["rel"] == rel)) for rel in sorted({r["rel"] for r in food})},
        "seed": SEED, "link_jaccard": LINK_JACCARD, "drop_jaccard": DROP_JACCARD,
    }
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf8")
    print(json.dumps(manifest, ensure_ascii=False, indent=1))
    return 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
