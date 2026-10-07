"""Build the BLIND test set (tests/blind/) - kept apart from every training path.

    python dataset/build_blind.py          # parse + replay the blind sources, write jsonl, freeze md5 checksums on first run
    python dataset/build_blind.py --check  # only verify that the frozen sources were not edited

The blind sources (blind_single.txt, blind_conversations.txt) are written after the training data was frozen and are never read by
dataset/build_v02.py or by any training script. The first run stores their md5 in blind_checksums.json; later runs REFUSE to continue if
a source changed (so a blind line cannot be "fixed" to raise a score). A deliberate refresh needs --refreeze and must be reported.
"""

import hashlib
import json
import sys
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
sys.path.insert(0, str(ROOT))

from common.conversation import parse_conversations, replay  # noqa: E402
from common.v02_data import check_single, parse_single_file  # noqa: E402

BLIND = ROOT / "tests" / "blind"
SOURCES = ["blind_single.txt", "blind_conversations.txt"]
CHECK = BLIND / "blind_checksums.json"


def md5(p: Path) -> str:
    return hashlib.md5(p.read_bytes()).hexdigest()


def main() -> int:
    args = set(sys.argv[1:])
    if CHECK.exists() and "--refreeze" not in args:
        frozen = json.loads(CHECK.read_text(encoding="utf8"))["sources"]
        changed = [s for s in SOURCES if md5(BLIND / s) != frozen.get(s)]
        if changed:
            print(f"BLIND SET CHANGED after it was frozen: {changed}. Refusing to continue (use --refreeze only if you report it).")
            return 1
        print("blind sources match the frozen checksums")
        if "--check" in args:
            return 0
    singles = parse_single_file(BLIND / "blind_single.txt", "blind")
    errors = []
    for i, r in enumerate(singles, 1):
        r["id"] = f"blind-s-{i:03d}"
        r["split"] = "blind"
        r.pop("_author_action", None) if False else None
        errors += [f"{r['id']} {r['text'][:40]!r}: {m}" for m in check_single(r)]
    convs = []
    for c in parse_conversations(BLIND / "blind_conversations.txt"):
        turns, errs = replay(c, min_turns=3, max_turns=8)
        errors += errs
        convs.append({"id": c["id"], "title": c["title"], "tags": c["tags"], "origin": "blind", "has_state": True, "n_turns": len(turns),
                      "turns": turns, "final_state": turns[-1]["state_after"], "split": "blind"})
    if errors:
        print("\n".join(errors))
        return 1
    for r in singles:
        r.pop("_author_action", None)
    for name, rows in (("blind_single.jsonl", singles), ("blind_conversations.jsonl", convs)):
        with open(BLIND / name, "w", encoding="utf8", newline="\n") as f:
            for r in rows:
                f.write(json.dumps(r, ensure_ascii=False) + "\n")
    if not CHECK.exists() or "--refreeze" in args:
        CHECK.write_text(json.dumps({"note": "md5 of the blind sources at freeze time. Do not edit the sources afterwards.", "sources": {s: md5(BLIND / s) for s in SOURCES}},
                                    indent=1), encoding="utf8")
    cats = Counter(r["category"] for r in singles)
    print(f"blind singles: {len(singles)} {dict(cats)}   blind conversations: {len(convs)} ({sum(c['n_turns'] for c in convs)} turns)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
