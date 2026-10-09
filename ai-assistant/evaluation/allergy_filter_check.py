"""End-to-end check that an allergen / forbidden item never reaches the final result list.

    python evaluation/allergy_filter_check.py [--model models/ecobite-intent-v0.4]

For every declaration (allergy and medical-prohibition phrasings) x every follow-up search message the full chain runs: text -> pipeline -> response action -> search query ->
a naive mock search that IGNORES the constraints (inference/mock_bags.py: raw_search) -> the final safety filter (common/safety_filter.py).
It counts the bags the user would see that contain the avoided item (must be 0), the bags the filter had to remove, the unverified bags removed, and the requests that were
blocked as a CONFLICT before any search. Systems: keyword baseline, a hostile understander that returns a wrong intent, and (if available) the PhoBERT model + rules.
Mock data only: this proves the logic, not that a real backend's ingredient data is complete.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "training"):
    sys.path.insert(0, str(p))

import mock_bags as MB  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from common import safety_filter as SF  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402

DECLARATIONS = [("Mình bị dị ứng với tôm.", "SHRIMP"), ("Tôi dị ứng tôm", "SHRIMP"), ("Tôi không ăn được tôm do dị ứng", "SHRIMP"), ("Em dị ứng với hải sản", "SEAFOOD"),
                ("Con tôi dị ứng với sữa", "DAIRY"), ("Bé nhà mình dị ứng với trứng", "EGG"), ("Tôi bị dị ứng với đậu phộng", "PEANUT"), ("Tôi dị ứng với gluten", "GLUTEN"),
                ("Anh ấy bị dị ứng với cá", "FISH"), ("Mình dị ứng với cua ghẹ", "SHELLFISH"),
                ("Bác sĩ cấm tôi ăn đồ cay.", "SPICY"), ("Bác sĩ dặn em phải kiêng đồ mặn", "SALTY"), ("Tôi không được ăn đồ cay", "SPICY")]
SEARCHES = ["Cho tôi món hải sản", "Cho mình món gì cũng được", "Tìm giúp mình bún", "Cho mình đồ ăn dưới 60k", "Cho mình lẩu", "Mình muốn ăn cơm", "Cho tôi món cay", "Cho mình bánh mì",
            "Hôm nay ăn gì?", "Cho mình xem đồ ăn ở Cầu Giấy", "Tìm giúp mình món gà", "Mình muốn ăn chè"]


class Hostile(KeywordBaseline):
    name = "hostile"

    def predict(self, text):
        out = super().predict(text)
        out["intent"], out["avoid"], out["health_context"], out["dietary_preferences"] = ["SEAFOOD", "RICE"], [], [], []
        return out


def run(name: str, pipe: Pipeline) -> dict:
    stats = dict(system=name, conversations=0, searches=0, blocked_conflicts=0, shown=0, violating_shown=0, removed=0, removed_unverified=0, raw_violating=0)
    for said, item in DECLARATIONS:
        for q in SEARCHES:
            s = Session()
            pipe.process(said, s)
            out = pipe.process(q, s)
            stats["conversations"] += 1
            res = MB.final_results(out)
            if out["health"] and out["health"]["relation"] == "CONFLICT":
                stats["blocked_conflicts"] += 1
            if not res["searched"]:
                continue
            stats["searches"] += 1
            raw = MB.raw_search(out["search_query"])
            stats["raw_violating"] += sum(1 for b in raw if any(SF.breaks(t, item) for t in SF.item_tags(b)))
            stats["shown"] += len(res["shown"])
            stats["violating_shown"] += sum(1 for b in res["shown"] if any(SF.breaks(t, item) for t in SF.item_tags(b)))
            stats["removed"] += len(res["removed"])
            stats["removed_unverified"] += sum(1 for _, why in res["removed"] if any(w.startswith("unverified") for w in why))
    return stats


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", type=Path, default=ROOT / "models" / "ecobite-intent-v0.4")
    a = ap.parse_args()
    systems = {"keyword baseline + rules": Pipeline(KeywordBaseline()), "hostile understander (wrong intent) + rules": Pipeline(Hostile())}
    if (a.model / "heads.pt").exists():
        from predict import EcoBiteAssistant
        systems[f"{a.model.name} + rules"] = Pipeline(EcoBiteAssistant.load(a.model))
    rows = [run(n, p) for n, p in systems.items()]
    print("| system | declaration x search chats | searches run | blocked as CONFLICT before any search | candidates the naive search returned that break the constraint | bags shown | shown that break it | removed by the filter | of which unverified |")
    print("|---|---|---|---|---|---|---|---|---|")
    for r in rows:
        print(f"| {r['system']} | {r['conversations']} | {r['searches']} | {r['blocked_conflicts']} | {r['raw_violating']} | {r['shown']} | **{r['violating_shown']}** | {r['removed']} | {r['removed_unverified']} |")
    return 1 if any(r["violating_shown"] for r in rows) else 0


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    sys.exit(main())
