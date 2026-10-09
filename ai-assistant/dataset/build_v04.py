"""Build the training set of model v0.4: every approved dataset converted to the head-record format that training/train.py reads (the v0.1 format).

    python dataset/build_v04.py          # writes dataset/processed/v0.4/{train,validation,test}.jsonl + manifest.json

Sources and what each contributes (splits are the sources' own, nothing is re-split except the boundary set, which had none):
  v0.1      train / validation / test                      head records already
  v0.2      single_{train,validation,test}                 head records; OUT_OF_SCOPE / INVALID_FOOD / follow-up rows have no intent -> UNKNOWN
  health    single_{train,validation,test}                 request class + health groups / avoid / diet; intent from `pref`, else the food-name table, else GENERAL_FOOD
  v0.3      single_{train,validation,test}                 food names, typos, no-diacritics, hard negatives; intent from the food-name table (inference/food_names.py)
  boundary  single (no split)                              deterministic 85 / 15 train / validation by text hash; never in test
Rules that keep the evaluation honest
  * a text (accent- and punctuation-insensitive) that is in ANY source's test split is removed from every train / validation split;
  * a text appears once; the first source in the order above wins;
  * dataset/blind/v1 and tests/blind are never read here (training/validate_blind_v1.py proves afterwards that no blind text is in dataset/processed);
  * conversations are not trained on (the model reads one message at a time; the context manager owns the rest).
UNKNOWN means "not a food request for the model": the rule layer (scope rules, context manager) decides everything else.
"""

from __future__ import annotations

import hashlib
import json
import re
import sys
from collections import Counter
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

import food_names as FN  # noqa: E402
from baseline import slot_hints  # noqa: E402
from common import labels as L  # noqa: E402
from common.constraints import strip_accents  # noqa: E402

D = ROOT / "dataset" / "processed"
OUT = D / "v0.4"
ORDER = ["v0.1", "v0.2", "health", "v0.3", "boundary"]
PREF_INTENT = {"SPICY": "SPICY", "SEAFOOD": "SEAFOOD", "SWEET": "DESSERT", "VEGETARIAN": "VEGETARIAN", "VEGAN": "VEGETARIAN"}


def read(p: Path) -> list[dict]:
    return [json.loads(l) for l in p.read_text(encoding="utf8").splitlines() if l.strip()] if p.exists() else []


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", strip_accents(s))).strip()


def keep(vals, vocab):
    return [v for v in (vals or []) if v in vocab]


def record(text, intent, *, meal=(), diet=(), avoid=(), health=(), time=None, flags=(), price=None, loc=None, source="", split="train") -> dict:
    intent = [i for i in dict.fromkeys(intent) if i in L.INTENTS] or ["UNKNOWN"]
    if "UNKNOWN" in intent and len(intent) > 1:
        intent = [i for i in intent if i != "UNKNOWN"]
    return {"text": text, "intent": intent, "meal_type": keep(meal, L.MEAL_TYPES), "max_price": price, "location": loc, "dietary_preferences": keep(diet, L.DIETARY_PREFERENCES),
            "avoid": keep(avoid, L.AVOID), "health_context": keep(health, L.HEALTH_CONTEXT), "time_context": time if time in L.TIME_CONTEXT else None,
            "safety_flags": keep(flags, L.SAFETY_FLAGS), "caution_required": bool(health) or "CAUTION_HEALTH" in flags,
            "response_type": "UNKNOWN" if intent == ["UNKNOWN"] else "RECOMMENDATION", "source": source, "split": split}


def from_v01(r, split):
    return {**{k: r[k] for k in ("text", "intent", "meal_type", "max_price", "location", "dietary_preferences", "avoid", "health_context", "time_context", "safety_flags", "caution_required", "response_type")},
            "source": "v0.1", "split": split}


def from_v02(r, split):
    return record(r["text"], r.get("intent") or [], meal=r.get("meal_type"), diet=r.get("dietary_preferences"), avoid=r.get("avoid"), health=r.get("health_context"), time=r.get("time_context"),
                  flags=r.get("safety_flags"), price=r.get("max_price"), loc=r.get("location"), source="v0.2", split=split)


def from_health(r, split):
    if r["request_class"] != "FOOD_REQUEST":
        intent = []
    else:
        intent = [PREF_INTENT[p] for p in r.get("pref", []) if p in PREF_INTENT]
        fr = FN.resolve(r["text"])
        if not intent and fr:
            intent = [i for i in fr["intents"] if i != "GENERAL_FOOD"]
        intent = intent or ["GENERAL_FOOD"]
    h = slot_hints(r["text"])
    diet = keep(r.get("diet"), L.DIETARY_PREFERENCES)
    if "VEGETARIAN" in diet and r["request_class"] == "FOOD_REQUEST":
        intent = list(dict.fromkeys(intent + ["VEGETARIAN"]))
    return record(r["text"], intent, meal=h["meal_type"], diet=diet, avoid=r.get("avoid"), health=r.get("health_groups"), time=h.get("time_context"),
                  flags=["CAUTION_HEALTH"] if keep(r.get("health_groups"), L.HEALTH_CONTEXT) else [], price=h.get("max_price"), loc=h.get("location"), source="health", split=split)


def from_v03(r, split):
    c = r["constraints"]
    if r["request_class"] != "FOOD_REQUEST":
        intent = []
    else:
        intent = list(FN.FOODS[r["food"]][0]) if r.get("food") in FN.FOODS else ["GENERAL_FOOD"]
        if "VEGETARIAN" in c["dietary_preferences"]:
            intent.append("VEGETARIAN")
        if "SPICY" in c["avoid"]:
            pass
    h = slot_hints(r["text"])
    return record(r["text"], intent, meal=h["meal_type"], diet=c["dietary_preferences"], avoid=c["avoid"], health=c["health_context"], time=h.get("time_context"),
                  flags=["CAUTION_HEALTH"] if keep(c["health_context"], L.HEALTH_CONTEXT) else [], price=c.get("max_price"), loc=c.get("location"), source="v0.3", split=split)


def from_boundary(r, split):
    return record(r["text"], r.get("intent") or [], meal=r.get("meal_type"), diet=r.get("dietary_preferences"), avoid=r.get("avoid"), health=r.get("health_context"), time=r.get("time_context"),
                  price=r.get("max_price"), loc=r.get("location"), source="boundary", split=split)


def stable(text: str) -> str:
    return "train" if int(hashlib.sha1(norm(text).encode("utf8")).hexdigest(), 16) % 100 < 85 else "validation"


def main() -> None:
    rows: list[dict] = []
    for sp in ("train", "validation", "test"):
        rows += [from_v01(r, sp) for r in read(D / f"{sp}.jsonl")]
    for sp in ("train", "validation", "test"):
        rows += [from_v02(r, sp) for r in read(D / "v0.2" / f"single_{sp}.jsonl")]
    for sp in ("train", "validation", "test"):
        rows += [from_health(r, sp) for r in read(D / "health" / f"single_{sp}.jsonl")]
    for sp in ("train", "validation", "test"):
        rows += [from_v03(r, sp) for r in read(D / "v0.3" / f"single_{sp}.jsonl")]
    rows += [from_boundary(r, stable(r["text"])) for r in read(D / "boundary" / "single.jsonl")]

    in_test = {norm(r["text"]) for r in rows if r["split"] == "test"}
    seen, out, dropped = set(), [], Counter()
    for src in ORDER:
        for r in rows:
            if r["source"] != src:
                continue
            k = norm(r["text"])
            if not k:
                continue
            if r["split"] != "test" and k in in_test:
                dropped["text is in a test split"] += 1
                continue
            if k in seen:
                dropped["duplicate text"] += 1
                continue
            seen.add(k)
            out.append(r)
    for i, r in enumerate(out, 1):
        r["id"] = f"v4-{i:05d}"
    OUT.mkdir(parents=True, exist_ok=True)
    for sp in ("train", "validation", "test"):
        (OUT / f"{sp}.jsonl").write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in out if r["split"] == sp), encoding="utf8", newline="\n")
    by = {sp: Counter(r["source"] for r in out if r["split"] == sp) for sp in ("train", "validation", "test")}
    unk = {sp: sum(1 for r in out if r["split"] == sp and r["intent"] == ["UNKNOWN"]) for sp in by}
    manifest = {"version": "v0.4", "format": "v0.1 head records", "order": ORDER, "sizes": {sp: sum(by[sp].values()) for sp in by}, "by_source": {sp: dict(by[sp]) for sp in by}, "unknown_rows": unk,
                "dropped": dict(dropped), "blind_read": False, "conversations_used": False}
    (OUT / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf8", newline="\n")
    print(json.dumps(manifest, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
