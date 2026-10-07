"""Read-only baseline: how does the CURRENT v0.1 model treat the new boundary data? (No training, no model change.)

    python training/probe_v01_on_boundary.py     # needs the trained v0.1 model + torch; writes reports/boundary-v01-baseline.md

v0.1 only knows "UNKNOWN or not". Mapping used: OUT_OF_SCOPE and INVALID_FOOD should be UNKNOWN, FOOD_REQUEST should not be.
(v0.1 cannot distinguish INVALID_FOOD from OUT_OF_SCOPE at all - that is one of the reasons for the new behaviour layer.)
"""

import json
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "training", ROOT / "inference"):
    sys.path.insert(0, str(p))

from predict import EcoBiteAssistant  # noqa: E402
from validate_boundary import BOUNDARY  # noqa: E402


def main() -> int:
    try:
        bot = EcoBiteAssistant.load()
    except (FileNotFoundError, ImportError) as e:
        print(f"v0.1 model not available: {e}")
        return 2
    rows = [json.loads(l) for l in (BOUNDARY / "single.jsonl").read_text(encoding="utf8").splitlines() if l.strip()]
    preds = bot.predict_many([r["text"] for r in rows])
    ok, tot, wrong = Counter(), Counter(), defaultdict(list)
    for r, p in zip(rows, preds):
        want_unknown = r["request_class"] != "FOOD_REQUEST"
        got_unknown = "UNKNOWN" in p["intent"]
        key = (r["request_class"], r["subtype"] or r["scenario"] or "-")
        tot[key] += 1
        if want_unknown == got_unknown:
            ok[key] += 1
        else:
            wrong[key].append((r["text"], p["intent"], r["keyword_trap"]))
    cls_tot, cls_ok = Counter(), Counter()
    for (c, _), n in tot.items():
        cls_tot[c] += n
        cls_ok[c] += ok[(c, _)]
    lines = ["# v0.1 model on the boundary dataset (read-only baseline)", "",
             "Expected: OUT_OF_SCOPE / INVALID_FOOD -> intent UNKNOWN; FOOD_REQUEST -> not UNKNOWN. The model was NOT trained on this data.", "",
             "| class | correct | total | accuracy |", "|---|---:|---:|---:|"]
    for c in ("OUT_OF_SCOPE", "INVALID_FOOD", "FOOD_REQUEST"):
        lines.append(f"| {c} | {cls_ok[c]} | {cls_tot[c]} | {100 * cls_ok[c] / cls_tot[c]:.1f}% |")
    lines += ["", "## By subtype / scenario (errors only)", "", "| class | subtype | correct | total |", "|---|---|---:|---:|"]
    for key in sorted(tot):
        if ok[key] != tot[key]:
            lines.append(f"| {key[0]} | {key[1]} | {ok[key]} | {tot[key]} |")
    leaks = [(t, i) for k, v in wrong.items() if k[0] != "FOOD_REQUEST" for t, i, trap in v if trap]
    lines += ["", f"## Keyword-trap leaks (OUT_OF_SCOPE traps that v0.1 turned into a food intent): {len(leaks)}", ""]
    lines += [f"- {t!r} -> {i}" for t, i in leaks]
    lines += ["", "## Other OUT_OF_SCOPE / INVALID_FOOD leaks (not traps)", ""]
    lines += [f"- [{k[1]}] {t!r} -> {i}" for k, v in wrong.items() if k[0] != "FOOD_REQUEST" for t, i, trap in v if not trap][:60]
    lines += ["", "## Valid food requests rejected as UNKNOWN", ""]
    lines += [f"- [{k[1]}] {t!r}" for k, v in wrong.items() if k[0] == "FOOD_REQUEST" for t, i, _ in v]
    text = "\n".join(lines) + "\n"
    (ROOT / "reports" / "boundary-v01-baseline.md").write_text(text, encoding="utf8")
    sys.stdout.reconfigure(encoding="utf-8")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
