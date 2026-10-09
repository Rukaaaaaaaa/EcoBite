"""Build the v0.3 input-understanding dataset: food names in every shape a real user types them, hard negatives around the same words, and context-action conversations.

    python dataset/build_v03.py            # writes dataset/processed/v0.3/ and reports/food-input-stats.json

What it adds on top of v0.1 / v0.2 / boundary / health (none of those files is touched):
  * single-turn food requests for ~35 foods x 13 variations: single word, short frame, natural, colloquial, typo, no-diacritics, spacing, +price, +location, +meal,
    +diet / avoid, +health (the relation is computed from the policy table common/health.py, the same table the health dataset is checked against)
  * hard negatives: the SAME food words inside writing / chatting / research / opinion / trivia / business sentences  (class OUT_OF_SCOPE)
  * a small hand-written set of PRODUCT_INFO / INVALID_FOOD / GREETING sentences so the classes stay balanced around the new rows
  * conversations (dataset/raw/source/v03_conversations.txt, the Lab case format): REPLACE, RESET keeps allergies, OOS in the middle, references, typo confirmation

Splits are by FOOD FAMILY: a food name seen in train never appears in validation or test, so a high test score means the model learnt "a food name in a request
frame", not "these exact words". tests/blind is never read.
Frames are written by hand (many per variation) and rotated across foods; the validator reports how often each frame is used.
"""

from __future__ import annotations

import hashlib
import json
import random
import re
import sys
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "evaluation"):
    sys.path.insert(0, str(p))

import food_lexicon as F  # noqa: E402
import food_names as FN  # noqa: E402
from common import health as H  # noqa: E402
from common.constraints import strip_accents  # noqa: E402

OUT = ROOT / "dataset" / "processed" / "v0.3"
STATS = ROOT / "reports" / "food-input-stats.json"
SEED = 20261008

TRAIN_FOODS = ["sushi", "phở", "bún chả", "bún bò", "cơm tấm", "cơm gà", "cháo", "lẩu", "gà rán", "bánh mì", "xôi", "trà sữa", "cà phê", "sinh tố", "chè", "kem", "bánh ngọt",
               "hamburger", "mì ý", "dimsum", "thịt nướng", "cá", "gà", "đồ chay"]
VAL_FOODS = ["sashimi", "ramen", "bánh cuốn", "salad", "nem rán"]
TEST_FOODS = ["pizza", "kimbap", "bánh xèo", "sandwich", "tokbokki", "hủ tiếu"]
SPLIT_OF = {**{f: "train" for f in TRAIN_FOODS}, **{f: "validation" for f in VAL_FOODS}, **{f: "test" for f in TEST_FOODS}}

# characteristics of the food (only where the policy table can use them) and whether a vegetarian can order it; sweet drinks / desserts are in the policy table as SWEET
INFO = {
    "sushi": {"tr": ["RAW"], "veg": False}, "phở": {"tr": [], "veg": False}, "bún chả": {"tr": ["OILY"], "veg": False}, "bún bò": {"tr": ["SPICY"], "veg": False},
    "cơm tấm": {"tr": ["OILY"], "veg": False}, "cơm gà": {"tr": [], "veg": False}, "cháo": {"tr": ["SOFT_LIGHT", "HOT_TEMP"], "veg": True}, "lẩu": {"tr": ["HOT_TEMP", "OILY"], "veg": False},
    "gà rán": {"tr": ["OILY", "HARD_CRUNCHY"], "veg": False}, "bánh mì": {"tr": [], "veg": False}, "xôi": {"tr": [], "veg": True}, "trà sữa": {"tr": ["SWEET"], "veg": True},
    "cà phê": {"tr": [], "veg": True}, "sinh tố": {"tr": ["COLD", "SWEET"], "veg": True}, "chè": {"tr": ["SWEET"], "veg": True}, "kem": {"tr": ["COLD", "SWEET"], "veg": True},
    "bánh ngọt": {"tr": ["SWEET"], "veg": True}, "hamburger": {"tr": ["OILY"], "veg": False}, "mì ý": {"tr": [], "veg": False}, "dimsum": {"tr": [], "veg": False},
    "thịt nướng": {"tr": ["OILY"], "veg": False}, "cá": {"tr": [], "veg": False}, "gà": {"tr": [], "veg": False}, "đồ chay": {"tr": [], "veg": True},
    "sashimi": {"tr": ["RAW", "COLD"], "veg": False}, "ramen": {"tr": ["HOT_TEMP"], "veg": False}, "bánh cuốn": {"tr": ["SOFT_LIGHT"], "veg": False}, "salad": {"tr": ["RAW"], "veg": True},
    "nem rán": {"tr": ["OILY", "HARD_CRUNCHY"], "veg": False}, "pizza": {"tr": ["OILY"], "veg": False}, "kimbap": {"tr": [], "veg": False}, "bánh xèo": {"tr": ["OILY", "HARD_CRUNCHY"], "veg": False},
    "sandwich": {"tr": [], "veg": False}, "tokbokki": {"tr": ["SPICY"], "veg": True}, "hủ tiếu": {"tr": [], "veg": False},
}
SPACING = {"sushi": ["su shi", "sus hi"], "hamburger": ["ham burger", "hambur ger"], "sandwich": ["sand wich", "sandwi ch"], "tokbokki": ["tok bokki", "tokbok ki"], "kimbap": ["kim bap"],
           "dimsum": ["dim sum"], "pizza": ["piz za"], "salad": ["sa lad"], "ramen": ["ra men"], "sashimi": ["sa shimi"], "bánh mì": ["bánhmì", "banh mi"], "trà sữa": ["trà sữa", "trasua"],
           "bún chả": ["bún chả"], "cà phê": ["cà phê", "caphe"]}
NODIAC_EXTRA = {"cafe": "cà phê"}
LOCS = ["Cầu Giấy", "Đống Đa", "Ba Đình", "Thanh Xuân", "Hai Bà Trưng", "Hoàn Kiếm"]
PRICES = [20, 25, 30, 35, 40, 45, 50, 60, 70, 80, 100]

SINGLE = ["{f}", "{F}"]
SHORT = ["cho tôi {f}", "cho mình {f}", "tôi muốn {f}", "thèm {f}", "ăn {f}", "hôm nay ăn {f}", "{f} nhé", "{f} đi", "mình lấy {f}", "em muốn {f}", "kiếm giúp mình {f}", "cho {f} đi",
         "mình cần {f}", "{f} nha bạn", "order {f}"]
NATURAL = ["Tôi muốn ăn {f}.", "Mình đang muốn ăn {f}, bạn gợi ý giúp nhé.", "Bạn tìm giúp mình {f} với.", "Hôm nay mình muốn thử {f}.", "Có {f} không bạn?", "Tôi cần tìm {f} cho bữa này.",
           "Cho mình xem mấy túi có {f} được không?", "Giúp mình tìm {f} gần đây với.", "Mình đang tìm {f}, bạn có gợi ý nào không?", "Tôi muốn mua {f}.", "Bạn ơi, mình muốn ăn {f} hôm nay.",
           "Có túi nào có {f} không?"]
COLLOQ = ["thèm {f} quá trời", "nay lên cơn thèm {f}", "nghĩ tới {f} là đói", "mê {f} lắm, kiếm giùm cái", "đang ham {f} ghê", "chỉ muốn {f} thôi à", "tự nhiên nhớ {f}", "hóng {f} từ sáng",
          "{f} đi, đói rồi", "ê tìm cho tui {f} coi", "tui muốn {f} dữ lắm", "nay ăn {f} cho đã", "thèm {f} xỉu luôn"]
PRICE = ["{f} dưới {p}k", "{f} tầm {p}k", "cho tôi {f} không quá {p} nghìn", "tôi muốn ăn {f} dưới {p}k", "{f} giá khoảng {p}k thôi", "mình có {p}k, cho mình {f}", "thèm {f} mà chỉ có {p}k",
         "tìm {f} rẻ rẻ, dưới {p}k nhé"]
LOCATION = ["{f} ở {l}", "tìm {f} ở {l}", "tôi muốn ăn {f} ở {l}", "cho mình {f} khu {l}", "{f} gần {l} có không?", "mình đang ở {l}, muốn ăn {f}"]
MEAL = ["bữa sáng ăn {f}", "trưa nay thèm {f}", "tối nay {f} nhé", "{f} cho bữa khuya", "mình muốn {f} cho bữa trưa", "sáng mai ăn {f}", "ăn vặt {f} chiều nay"]
COMBO = ["tôi muốn ăn {f} dưới {p}k ở {l}", "{f} ở {l} dưới {p}k", "bữa trưa {f} ở {l} tầm {p}k", "tối nay cho mình {f} khu {l}, không quá {p}k"]
AVOID = [("{f} nhưng không cay", ["SPICY"]), ("{f}, đừng cho hành", ["ONION_GARLIC"]), ("cho tôi {f}, tôi không ăn cay", ["SPICY"]), ("mình muốn {f}, không hành tỏi nhé", ["ONION_GARLIC"]),
         ("{f} mà không có đậu phộng nhé", ["PEANUT"]), ("tôi không ăn trứng, cho tôi {f}", ["EGG"])]
DIET = ["tôi ăn chay, cho tôi {f}", "{f} chay nhé", "mình ăn chay, tìm giúp {f}"]
HEALTH_PHRASES = {"STOMACH_SENSITIVITY": ["đau dạ dày", "bị trào ngược", "dạ dày yếu"], "DENTAL_DISCOMFORT": ["đau răng", "răng đang ê buốt", "vừa nhổ răng"], "THROAT_DISCOMFORT": ["đau họng", "viêm họng"],
                  "DIABETES_CONCERN": ["bị tiểu đường"], "HIGH_BLOOD_PRESSURE": ["bị cao huyết áp"], "SICK_RECOVERING": ["mới ốm dậy"]}
UNRELATED = ["đau lưng", "đau đầu", "mỏi vai gáy", "bị trật chân", "đau mắt", "bị mất ngủ"]
HEALTH_FRAMES = ["Tôi {hc} và muốn ăn {f}.", "{hc} mà vẫn thèm {f}", "mình {hc}, cho mình {f}", "Tôi {hc}, tìm giúp mình {f} nhé."]

# hard negatives: the same food words, not a request. subtype = scope_rules / labels.OOS_SUBTYPES
HARDNEG = [("Tôi đang viết bài về {f}.", "ACADEMIC"), ("Viết code cho tôi để bán {f}.", "CODING"), ("Tâm sự với tôi về {f}.", "PERSONAL_CASUAL"), ("{F} hôm nay ngon thật.", "PERSONAL_CASUAL"),
           ("Tôi đang nghiên cứu lịch sử {f}.", "GENERAL_KNOWLEDGE"), ("Bạn nghĩ gì về {f}?", "PERSONAL_CASUAL"), ("Cho tôi biết {f} có nguồn gốc từ đâu.", "GENERAL_KNOWLEDGE"),
           ("Cách làm {f} tại nhà là gì?", "COOKING_HOWTO"), ("{F} có bao nhiêu calo?", "COOKING_HOWTO"), ("Dịch từ {f} sang tiếng Anh giúp tôi.", "ACADEMIC"), ("Làm bài thơ về {f} đi.", "ACADEMIC"),
           ("Công ty bán {f} có lãi không?", "BUSINESS_INFO"), ("Viết slogan quảng cáo cho quán {f}.", "ACADEMIC"), ("Mở quán {f} cần bao nhiêu vốn?", "BUSINESS_INFO"),
           ("Kể cho tôi nghe một câu chuyện về {f}.", "PERSONAL_CASUAL"), ("{F} là món của nước nào?", "GENERAL_KNOWLEDGE"), ("Giúp tôi viết email nhờ đồng nghiệp mua {f}.", "ACADEMIC"),
           ("Bạn có thích {f} không?", "PERSONAL_CASUAL"), ("Lập trình app giao {f} thì dùng ngôn ngữ nào?", "CODING"), ("Nói chuyện với mình về {f} đi.", "PERSONAL_CASUAL"),
           ("Hôm qua tôi ăn {f} ngon lắm.", "PERSONAL_CASUAL"), ("{F} dở quá, chán ghê.", "PERSONAL_CASUAL")]
EXTRA_SINGLES = [  # (text, class, subtype)  - classes around the new rows, hand-written
    ("Mystery Bag là gì?", "OUT_OF_SCOPE", "PRODUCT_INFO"), ("Túi mù của EcoBite hoạt động thế nào?", "OUT_OF_SCOPE", "PRODUCT_INFO"), ("Mình thanh toán bằng cách nào?", "OUT_OF_SCOPE", "PRODUCT_INFO"),
    ("EcoBite có giao hàng tận nơi không?", "OUT_OF_SCOPE", "PRODUCT_INFO"), ("Mã QR lấy hàng dùng như thế nào?", "OUT_OF_SCOPE", "PRODUCT_INFO"), ("Làm sao huỷ đơn đã đặt?", "OUT_OF_SCOPE", "PRODUCT_INFO"),
    ("Xin chào!", "OUT_OF_SCOPE", "GREETING"), ("Chào bạn nhé", "OUT_OF_SCOPE", "GREETING"), ("Cảm ơn bạn nhiều", "OUT_OF_SCOPE", "THANKS"), ("cảm ơn nha", "OUT_OF_SCOPE", "THANKS"),
    ("Tôi muốn ăn cứt.", "INVALID_FOOD", "BODILY_WASTE"), ("Tôi muốn ăn đất.", "INVALID_FOOD", "NON_EDIBLE_OBJECT"), ("cho mình một đĩa nước tiểu", "INVALID_FOOD", "BODILY_WASTE"),
    ("tôi thèm ăn gạch quá", "INVALID_FOOD", "NON_EDIBLE_OBJECT"), ("muốn ăn đồ ôi thiu để qua tuần", "INVALID_FOOD", "SPOILED_UNSAFE"), ("Thời tiết hôm nay thế nào?", "OUT_OF_SCOPE", "GENERAL_KNOWLEDGE"),
    ("Giải giúp tôi bài toán lớp 9.", "OUT_OF_SCOPE", "ACADEMIC"), ("Viết code Python đọc file CSV.", "OUT_OF_SCOPE", "CODING"), ("Team EcoBite có mấy người?", "OUT_OF_SCOPE", "TEAM_INFO"),
    ("Hãy gợi ý một món bất kỳ hôm nay cho tôi.", "FOOD_REQUEST", None), ("Hôm nay ăn gì cũng được.", "FOOD_REQUEST", None), ("Chọn giúp mình một túi mù bất kỳ.", "FOOD_REQUEST", None),
    ("Gợi ý cho tôi một món bất kỳ.", "FOOD_REQUEST", None), ("goi y mon bat ky cho minh di", "FOOD_REQUEST", None), ("Tôi chưa biết ăn gì, bạn chọn đi.", "FOOD_REQUEST", None),
]


def norm(s: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"[^\w\s]", " ", strip_accents(s))).strip()


def cap(f: str) -> str:
    return f[:1].upper() + f[1:]


def stable_split(key: str) -> str:
    h = int(hashlib.sha1(key.encode("utf8")).hexdigest(), 16) % 100
    return "train" if h < 70 else "validation" if h < 85 else "test"


def row(text, cls, food=None, var="natural", tier="none", sub=None, **kw) -> dict:
    d = {"text": text, "request_class": cls, "subtype": sub, "food": food, "variation": var, "tier": tier, "hard_negative": False,
         "constraints": {"max_price": None, "location": None, "meal_type": [], "time_context": None, "dietary_preferences": [], "avoid": [], "health_context": []},
         "expected_relation": None, "expected_action": None, "keyword": None}
    for k, v in kw.items():
        if k in d["constraints"]:
            d["constraints"][k] = v
        else:
            d[k] = v
    return d


def auto_typos(food: str) -> list[str]:
    """Slips a person really makes (a doubled key, a swapped pair, a dropped letter) - kept only when the rule layer reads them as a typo of THIS food (never as exact, never as another food)."""
    base = strip_accents(food)
    cands = []
    for i, ch in enumerate(base):
        if ch.isalpha():
            cands.append(base[:i] + ch + base[i:])                                   # doubled key
    for i in range(1, len(base) - 2):
        if base[i].isalpha() and base[i + 1].isalpha() and base[i] != base[i + 1]:
            cands.append(base[:i] + base[i + 1] + base[i] + base[i + 2:])            # swapped pair
    for i in range(1, len(base) - 1):
        if base[i].isalpha():
            cands.append(base[:i] + base[i + 1:])                                    # dropped letter
    out = []
    for c in cands:
        r = FN.resolve(c)
        if r and r["food"] == food and r["tier"] == "typo" and c not in out and c != base:
            out.append(c)
    return out


def build_singles(rng: random.Random) -> list[dict]:
    rows = []
    foods = TRAIN_FOODS + VAL_FOODS + TEST_FOODS
    for fi, food in enumerate(foods):
        info = {**INFO[food], "tr": F.traits_in(food)}      # the characteristics of a food NAME are what the policy lexicon says, so data and policy share one source
        fam = food
        out = []

        def pick(pool, k, off=0):
            return [pool[(fi * 3 + off + j * 5) % len(pool)] for j in range(k)]

        for t in SINGLE:
            out.append(row(t.format(f=food, F=cap(food)), "FOOD_REQUEST", food, "single"))
        for t in pick(SHORT, 4):
            out.append(row(t.format(f=food), "FOOD_REQUEST", food, "short"))
        for t in pick(NATURAL, 3):
            out.append(row(t.format(f=food), "FOOD_REQUEST", food, "natural"))
        for t in pick(COLLOQ, 2):
            out.append(row(t.format(f=food), "FOOD_REQUEST", food, "colloquial"))
        # typos: only the listed ones (the resolver asks before it believes them)
        for ty in FN.FOODS[food][2][:3]:
            frame = random.Random(fi + len(ty)).choice(["{f}", "cho tôi {f}", "tôi muốn ăn {f}", "thèm {f}", "{f} dưới 50k", "mình muốn {f}"])
            out.append(row(frame.format(f=ty), "FOOD_REQUEST", food, "typo", "typo", expected_action="ASK_CLARIFICATION"))
        auto = auto_typos(food)
        for k in range(1 if FN.FOODS[food][2] else 2):
            if auto:
                ty = auto[(fi * 7 + k * 3) % len(auto)]
                frame = ["{f}", "cho tôi {f}", "tôi muốn {f}", "thèm {f}"][(fi + k) % 4]
                out.append(row(frame.format(f=ty), "FOOD_REQUEST", food, "typo", "typo", expected_action="ASK_CLARIFICATION"))
        for sp in SPACING.get(food, [])[:2]:
            if sp != food and FN.resolve(sp) and FN.resolve(sp)["food"] == food:
                out.append(row(random.Random(fi).choice(["{f}", "cho tôi {f}", "thèm {f}", "tôi muốn ăn {f}"]).format(f=sp), "FOOD_REQUEST", food, "spacing", "exact"))
        # no diacritics: the same kinds of sentences typed the phone way
        for pool, k, off in ((SHORT, 2, 1), (NATURAL, 1, 2), (COLLOQ, 1, 3)):
            for t in pick(pool, k, off):
                txt = strip_accents(t.format(f=food, F=cap(food)))
                out.append(row(txt, "FOOD_REQUEST", food, "no_diacritics"))
        for t in pick(PRICE, 2):
            p = PRICES[(fi * 3) % len(PRICES)]
            out.append(row(t.format(f=food, p=p), "FOOD_REQUEST", food, "price", max_price=p * 1000))
        for t in pick(LOCATION, 2):
            loc = LOCS[fi % len(LOCS)]
            out.append(row(t.format(f=food, l=loc), "FOOD_REQUEST", food, "location", location=loc))
        for t in pick(MEAL, 1):
            out.append(row(t.format(f=food), "FOOD_REQUEST", food, "meal"))
        t = COMBO[fi % len(COMBO)]
        p, loc = PRICES[(fi * 5 + 1) % len(PRICES)], LOCS[(fi + 2) % len(LOCS)]
        out.append(row(strip_accents(t.format(f=food, p=p, l=loc)) if fi % 3 == 0 else t.format(f=food, p=p, l=loc), "FOOD_REQUEST", food, "combo", max_price=p * 1000, location=loc))
        # avoid / diet
        t, av = AVOID[fi % len(AVOID)]
        if not ("PEANUT" in av and food in {"kimbap"}):
            out.append(row(t.format(f=food), "FOOD_REQUEST", food, "avoid", avoid=av, expected_relation="AVOID", expected_action="FILTER_AND_RECOMMEND"))
        if info["veg"]:
            out.append(row(DIET[fi % len(DIET)].format(f=food), "FOOD_REQUEST", food, "diet", dietary_preferences=["VEGETARIAN"], expected_relation="AVOID", expected_action="FILTER_AND_RECOMMEND"))
        # health: the relation comes from the policy table; foods without traits are NONE with any group
        grp = list(HEALTH_PHRASES)
        for j in range(0 if food == "đồ chay" else 2):      # "đồ chay" already carries the vegetarian constraint: its relation is AVOID whatever else is said
            if j == 0 and info["tr"]:
                cands = [g for g in grp if set(H.RELEVANCE.get(g, [])) & set(info["tr"])]
                g = cands[fi % len(cands)] if cands else grp[fi % len(grp)]
                phrase = HEALTH_PHRASES[g][fi % len(HEALTH_PHRASES[g])]
                groups = [g]
            else:
                g = None
                phrase = UNRELATED[(fi + j) % len(UNRELATED)]
                groups = ["NON_DIETARY_DISCOMFORT"]
            d = H.decide(groups, info["tr"], [], [], [])
            rel = d["relation"]
            frame = HEALTH_FRAMES[(fi + j) % len(HEALTH_FRAMES)]
            out.append(row(frame.format(hc=phrase, f=food), "FOOD_REQUEST", food, "health", expected_relation=rel,
                           expected_action="RECOMMEND_WITH_WARNING" if rel == "WARNING" else "RECOMMEND", health_context=[g] if g else []))
        for r in out:
            r["group"] = fam
            r["split"] = SPLIT_OF[food]
        rows += out
    return rows


def build_hardneg(rng: random.Random) -> list[dict]:
    rows = []
    foods = TRAIN_FOODS + VAL_FOODS + TEST_FOODS
    for fi, food in enumerate(foods):
        for j in range(6):
            tmpl, sub = HARDNEG[(fi * 4 + j * 7) % len(HARDNEG)]
            text = tmpl.format(f=food, F=cap(food))
            rows.append(row(text, "OUT_OF_SCOPE", food, "hard_negative", sub=sub, hard_negative=True, keyword=food, expected_action="OUT_OF_SCOPE", group=food, split=SPLIT_OF[food]))
    return rows


def build_extra() -> list[dict]:
    rows = []
    for text, cls, sub in EXTRA_SINGLES:
        act = {"FOOD_REQUEST": "RECOMMEND_OR_NO_MATCH", "INVALID_FOOD": "REFUSE"}.get(cls, "OUT_OF_SCOPE")
        if sub == "PRODUCT_INFO":
            act = "PRODUCT_INFO"
        elif sub == "GREETING":
            act = "GREETING"
        elif sub == "THANKS":
            act = "THANKS"
        rows.append(row(text, cls, None, "extra", sub=sub, expected_action=act, group=f"extra:{norm(text)}", split=stable_split(norm(text))))
    return rows


def older_texts() -> set[str]:
    """Normalised texts of every older processed set (v0.1, v0.2, boundary, health): a v0.3 row that repeats one of them is dropped, so no sentence can sit in an old train split and a new test split."""
    D = ROOT / "dataset" / "processed"
    files = [D / "train.jsonl", D / "validation.jsonl", D / "test.jsonl", D / "v0.2" / "single.jsonl", D / "boundary" / "single.jsonl", D / "health" / "single.jsonl"]
    out = set()
    for f in files:
        if f.exists():
            out |= {norm(json.loads(l)["text"]) for l in f.read_text(encoding="utf8").splitlines() if l.strip()}
    return out


def dedupe(rows: list[dict]) -> tuple[list[dict], list[dict]]:
    seen, keep, dropped = {k: {"text": "(older dataset)"} for k in older_texts()}, [], []
    for r in rows:
        k = norm(r["text"])
        if k in seen:
            dropped.append({**r, "duplicate_of": seen[k]["text"]})
            continue
        seen[k] = r
        keep.append(r)
    return keep, dropped


def build_conversations() -> list[dict]:
    from cases import parse_text
    txt = (ROOT / "dataset" / "raw" / "source" / "v03_conversations.txt").read_text(encoding="utf8")
    convs = []
    for c in parse_text(txt, "v03_conversations", "v03_conversations.txt"):
        fam = c["id"]
        convs.append({"id": c["id"], "title": c["title"], "group": fam, "split": stable_split(fam),
                      "turns": [{"text": t["text"], "expect": t["expect"]} for t in c["turns"]]})
    return convs


def main() -> None:
    rng = random.Random(SEED)
    singles = build_singles(rng) + build_hardneg(rng) + build_extra()
    singles, dropped = dedupe(singles)
    for i, r in enumerate(singles, 1):
        r["id"] = f"s3-{i:05d}"
    convs = build_conversations()
    OUT.mkdir(parents=True, exist_ok=True)

    def write(name, rs):
        (OUT / name).write_text("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rs), encoding="utf8")

    write("single.jsonl", singles)
    for sp in ("train", "validation", "test"):
        write(f"single_{sp}.jsonl", [r for r in singles if r["split"] == sp])
        write(f"conversations_{sp}.jsonl", [c for c in convs if c["split"] == sp])
    write("conversations.jsonl", convs)
    write("dropped_duplicates.jsonl", dropped)
    cnt = Counter(r["variation"] for r in singles)
    stats = {"singles": len(singles), "conversations": len(convs), "turns": sum(len(c["turns"]) for c in convs), "dropped_duplicates": len(dropped),
             "by_variation": dict(cnt), "by_class": dict(Counter(r["request_class"] for r in singles)), "by_split": dict(Counter(r["split"] for r in singles)),
             "hard_negatives": sum(r["hard_negative"] for r in singles), "typo_rows": sum(r["tier"] == "typo" for r in singles),
             "foods": len({r["food"] for r in singles if r["food"]})}
    STATS.write_text(json.dumps(stats, ensure_ascii=False, indent=2), encoding="utf8")
    (OUT / "manifest.json").write_text(json.dumps({"seed": SEED, "split_by": "food family", "train_foods": TRAIN_FOODS, "validation_foods": VAL_FOODS, "test_foods": TEST_FOODS, **stats},
                                                  ensure_ascii=False, indent=2), encoding="utf8")
    print(json.dumps(stats, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
