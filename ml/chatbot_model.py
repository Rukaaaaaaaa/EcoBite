"""EcoBite food-recommendation chatbot model (pure Python, no third-party packages).

What it does
    * Understands a customer message and classifies it as
        - food_rec     : asking for / describing food they want  -> recommend food bags
        - mystery_bag  : asking about the Mystery Bag ("túi bất ngờ")
        - greeting     : hello
        - off_topic    : anything else -> fixed reply FALLBACK_REPLY
    * For food_rec it also predicts the food category and price preference.
    * Replies in Vietnamese with matching food bags from the EcoBite catalog.

How it is trained
    * `data/data recommendation/{data_discrete,data_dist}/{train,valid,test}.json`
      (user utterances annotated with slots + value distributions) train the
      intent model's food_rec class and the category / price slot models.
    * That dataset is English only, so Vietnamese seed phrases generated from the
      lexicons below are added; off_topic / greeting / mystery_bag examples are
      also seeds because the dataset has no such messages.

Usage
    python ml/chatbot_model.py train     # train + save ml/artifacts/model.json
    python ml/chatbot_model.py eval      # print metrics on the held-out test data
    python ml/chatbot_model.py chat      # quick terminal chat
UI lives in ml/chatbot_ui.py and only imports `load_or_train`.
"""

from __future__ import annotations

import json
import math
import random
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from itertools import product
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = ROOT / "data" / "data recommendation"
ARTIFACT = Path(__file__).resolve().parent / "artifacts" / "model.json"

FALLBACK_REPLY = "bạn đang hỏi sai, có thể hỏi lại được không"
SLOTS = ("category", "price")
SEED = 7

# --------------------------------------------------------------------------- text


def normalize(text: str) -> str:
    """Lower-case, strip Vietnamese accents so 'rẻ' and 're' look the same."""
    text = unicodedata.normalize("NFD", text.lower().replace("đ", "d"))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    return re.sub(r"[^a-z0-9]+", " ", text).strip()


def features(text: str) -> list[str]:
    tokens = normalize(text).split()
    return tokens + [a + "_" + b for a, b in zip(tokens, tokens[1:])]


# ------------------------------------------------------------------- naive bayes


class NaiveBayes:
    """Multinomial naive Bayes with Laplace smoothing and uniform class prior."""

    def __init__(self, alpha: float = 0.5):
        self.alpha = alpha
        self.counts: dict[str, Counter] = defaultdict(Counter)
        self.vocab: set[str] = set()
        self._totals: dict[str, float] | None = None

    def add(self, feats: list[str], label: str, weight: float = 1.0) -> None:
        self._totals = None
        for f in feats:
            self.counts[label][f] += weight
            self.vocab.add(f)

    def proba(self, feats: list[str]) -> dict[str, float]:
        v = max(len(self.vocab), 1)
        if self._totals is None:
            self._totals = {k: sum(c.values()) for k, c in self.counts.items()}
        logp = {}
        for label, c in self.counts.items():
            total = self._totals[label]
            denom = total + self.alpha * v
            logp[label] = sum(math.log((c.get(f, 0) + self.alpha) / denom) for f in feats if f in self.vocab)
        if not logp:
            return {}
        m = max(logp.values())
        exp = {k: math.exp(x - m) for k, x in logp.items()}
        z = sum(exp.values())
        return {k: x / z for k, x in exp.items()}

    def to_json(self) -> dict:
        return {"alpha": self.alpha, "counts": {k: dict(v) for k, v in self.counts.items()}}

    @classmethod
    def from_json(cls, d: dict) -> "NaiveBayes":
        nb = cls(d["alpha"])
        for label, c in d["counts"].items():
            nb.counts[label] = Counter(c)
            nb.vocab.update(c)
        return nb


class LogReg:
    """Binary logistic regression on sparse binary features, trained with SGD."""

    def __init__(self):
        self.w: dict[str, float] = {}
        self.b = 0.0

    def _p(self, feats) -> float:
        z = self.b + sum(self.w.get(f, 0.0) for f in feats)
        return 1 / (1 + math.exp(-max(-30.0, min(30.0, z))))

    def fit(self, rows: list[tuple[list[str], int, float]], epochs: int = 6, lr: float = 0.3, l2: float = 1e-5) -> None:
        rng = random.Random(SEED)
        for e in range(epochs):
            rng.shuffle(rows)
            rate = lr / (1 + e)
            for feats, y, wt in rows:
                g = (self._p(feats) - y) * wt * rate
                self.b -= g
                for f in set(feats):
                    self.w[f] = self.w.get(f, 0.0) * (1 - l2) - g

    def proba(self, feats: list[str]) -> float:
        return self._p(set(feats))

    def to_json(self) -> dict:
        return {"w": self.w, "b": self.b}

    @classmethod
    def from_json(cls, d: dict) -> "LogReg":
        m = cls()
        m.w, m.b = d["w"], d["b"]
        return m


class OneVsRest:
    """Multi-class classifier = one LogReg per label, scores normalised to sum to 1."""

    def __init__(self):
        self.models: dict[str, LogReg] = {}

    def fit(self, rows: list[tuple[list[str], str, float]]) -> None:
        for label in sorted({y for _, y, _ in rows}):
            m = LogReg()
            m.fit([(f, int(y == label), w) for f, y, w in rows])
            self.models[label] = m

    def proba(self, feats: list[str]) -> dict[str, float]:
        raw = {k: m.proba(feats) for k, m in self.models.items()}
        z = sum(raw.values()) or 1.0
        return {k: v / z for k, v in raw.items()}

    def to_json(self) -> dict:
        return {k: m.to_json() for k, m in self.models.items()}

    @classmethod
    def from_json(cls, d: dict) -> "OneVsRest":
        o = cls()
        o.models = {k: LogReg.from_json(v) for k, v in d.items()}
        return o


# ----------------------------------------------------------------- seed (Vietnamese)

CATEGORY_LEXICON = {
    "japanese": ["sushi", "sashimi", "đồ nhật", "món nhật", "cơm nhật", "ramen", "tempura", "cuốn sushi"],
    "sushi": ["sushi", "sushi cá hồi", "cơm cuộn", "maki"],
    "chinese": ["món hoa", "đồ trung", "dimsum", "há cảo", "mì vịt tiềm", "món trung hoa"],
    "italian": ["mì ý", "pasta", "spaghetti", "món ý", "lasagna"],
    "pizza": ["pizza", "bánh pizza", "pizza phô mai"],
    "burger": ["burger", "hamburger", "bánh burger"],
    "sandwich": ["bánh mì", "sandwich", "bánh mì kẹp"],
    "mexican": ["taco", "burrito", "món mexico"],
    "coffee_and_tea": ["cà phê", "cafe", "trà", "trà sữa", "đồ uống", "nước uống", "latte"],
    "dessert": ["tráng miệng", "chè", "đồ ngọt", "kem", "món ngọt", "chè sen", "hoa quả"],
    "bakery": ["bánh ngọt", "bánh kem", "bánh nướng", "bánh quy", "croissant", "tiệm bánh"],
    "salad": ["salad", "rau củ", "đồ ăn healthy", "eat clean", "ức gà", "ăn kiêng", "giảm cân", "ít calo"],
    "vegetarian": ["đồ chay", "món chay", "ăn chay", "thuần chay", "cơm chay", "vegan"],
    "thai": ["món thái", "tom yum", "pad thai"],
    "bbq": ["đồ nướng", "thịt nướng", "bbq", "nướng"],
    "seafood": ["hải sản", "tôm", "cua", "cá"],
    "steakhouse": ["bít tết", "steak", "bò bít tết"],
    "fast_food": ["đồ ăn nhanh", "gà rán", "khoai tây chiên"],
    "rice": ["cơm", "cơm niêu", "cơm gạo lứt", "cơm trưa", "cơm chiều", "cơm văn phòng", "cơm nhà", "cơm trắng"],
    "noodle": ["bún", "phở", "mì", "bún bò", "miến", "bún chả", "mì cay", "bún bò huế"],
    "spicy": ["món cay", "đồ cay", "cay cay", "ăn cay", "thật cay"],
}
PRICE_LEXICON = {
    "cheap": ["rẻ", "giá rẻ", "tiết kiệm", "bình dân", "giá sinh viên", "ít tiền", "rẻ nhất", "dưới 30k", "cho sinh viên"],
    "affordable": ["giá phải chăng", "vừa túi tiền", "giá hợp lý", "không quá đắt", "giá ổn", "hợp túi tiền"],
    "moderately_priced": ["giá tầm trung", "giá vừa phải", "mức giá trung bình", "giá trung bình"],
    "expensive": ["đắt tiền", "cao cấp", "sang trọng", "xịn", "không ngại giá", "chất lượng cao", "giá cao một chút"],
}
REC_TEMPLATES = [
    "{x}", "mình muốn ăn {x}", "gợi ý {x} cho mình", "tìm giúp mình {x}", "có {x} nào không",
    "bạn ơi gợi ý món {x}", "tối nay ăn {x} nhé", "mình thèm {x}", "hôm nay muốn ăn {x}",
    "cho mình xin gợi ý {x}", "đề xuất {x} đi", "ăn gì bây giờ, mình muốn {x}", "có túi {x} không",
    "recommend me {x}", "i want {x}", "any {x} nearby", "tối nay ăn gì, mình thích {x}",
    "quán nào có {x} vậy", "đói quá, tìm {x} giúp mình", "mua túi {x} ở đâu",
    "mình là sinh viên, có túi {x} nào không", "đề xuất {x} để ăn chiều", "cho mình {x} để ăn xế",
    "có túi {x} nào còn không", "muốn mua túi {x}", "túi {x} nào đang giảm giá", "ăn {x} cho nhẹ bụng",
    "mình đang muốn ăn {x}, bạn có gợi ý không", "{x} nhé", "cần tìm {x} để mang đi",
]
GENERIC_REC = [
    "gợi ý món ăn cho mình", "hôm nay ăn gì", "tối nay ăn gì nhỉ", "mình đói quá, ăn gì đây",
    "bạn có món nào ngon không", "đề xuất giúp mình món ăn", "có túi nào ngon không", "không biết ăn gì",
    "món nào thanh đạm cho mình", "mình muốn ăn gì đó nhẹ bụng", "có món nào no bụng không", "ăn gì để giảm cân",
    "cho mình món ngọt ngọt", "muốn ăn gì đó ấm bụng", "ăn gì để uống trà chiều", "mình là sinh viên, ăn gì rẻ",
    "gợi ý cho mình bữa tối", "bữa trưa nay nên ăn gì", "cho mình vài gợi ý đồ ăn", "món nào đang còn túi vậy",
    "what should i eat tonight", "recommend something to eat", "i am hungry any suggestions",
    "gợi y mon an", "toi muon an gi do", "co tui nao con khong", "tìm quán ăn gần đây", "có món nào giảm giá không",
    "nhà hàng nào đang còn túi", "mình muốn ăn thứ gì đó", "giúp mình chọn món với", "chiều nay có túi cơm nào không",
]
MYSTERY = [
    "mystery bag là gì", "túi bất ngờ là gì", "túi mù là gì", "túi bất ngờ có gì bên trong", "mystery bag có những gì",
    "mình muốn mua mystery bag", "gợi ý mystery bag cho mình", "có mystery bag nào không", "túi bất ngờ giá bao nhiêu",
    "mystery bag có đáng mua không", "mystery bag hoạt động như thế nào", "tại sao túi bất ngờ rẻ vậy",
    "mua túi bất ngờ ở đâu", "túi bất ngờ cuối ngày còn không", "mystery bag có chọn món được không",
    "mystery bag có an toàn không", "surprise bag là gì", "what is a mystery bag", "tell me about the mystery bag",
    "tui bat ngo la gi", "mystery bag gia bao nhieu", "túi bất ngờ nhận lúc mấy giờ", "mình dị ứng có mua túi bất ngờ được không",
    "túi bí ẩn là gì", "cho mình hỏi về mystery bag", "túi mystery có gì ngon không", "mystery bag còn không",
]
GREETINGS = [
    "xin chào", "chào bạn", "hello", "hi", "hey", "alo", "chào buổi sáng", "chào buổi tối", "hi bạn ơi",
    "good morning", "hello there", "chào bot", "xin chào bạn ơi", "hê lô",
]
OFF_TOPIC_BASE = [
    "thời tiết hôm nay thế nào", "ngày mai có mưa không", "giá vàng hôm nay bao nhiêu", "giá bitcoin là bao nhiêu",
    "kể cho mình một câu chuyện cười", "viết giúp mình đoạn code python", "giải bài toán phương trình bậc hai",
    "ai là tổng thống mỹ", "kết quả trận bóng đá tối qua", "làm sao để học tiếng anh nhanh", "bạn bao nhiêu tuổi",
    "bạn tên là gì", "hát cho mình một bài", "dịch câu này sang tiếng anh", "đặt vé máy bay đi đà nẵng",
    "lịch chiếu phim cuối tuần", "cách sửa lỗi máy tính không lên nguồn", "mình bị đau đầu nên uống thuốc gì",
    "làm thế nào để có người yêu", "cách xin việc làm thêm", "thủ đô của pháp là gì", "tin tức mới nhất hôm nay",
    "viết email xin nghỉ phép", "cách nấu phở bò tại nhà", "công thức làm bánh bông lan", "cách làm nước mắm chấm",
    "hướng dẫn cài windows", "giải thích thuyết tương đối", "đổi tiền usd sang vnd", "mình buồn quá",
    "xe máy bị hỏng phải làm sao", "đường đến sân bay nội bài", "cổ phiếu nào nên mua", "bài tập về nhà môn lý",
    "what is the weather today", "who won the football match", "write me a python function", "tell me a joke",
    "how do i learn english", "what is the capital of france", "translate this sentence", "how old are you",
    "who is the president", "solve this math problem", "book me a flight", "how to fix my laptop",
    "recipe for homemade bread", "what is bitcoin price", "sing me a song", "what is the meaning of life",
    "tại sao trời lại mưa", "tại sao mặt trời mọc ở hướng đông", "vì sao nước biển mặn", "tại sao con người cần ngủ",
    "can you help me with my project", "can you help me write a report", "what is the best phone to buy",
    "what is the best movie of the year", "why is the ocean salty", "how do i get a job", "help me with my essay",
    "explain how airplanes fly", "what time is it", "do you like dogs", "how do i lose weight at the gym",
    "bạn có thể giúp mình làm bài tập không", "bạn có thích chó không", "mình nên mua xe hãng nào",
    "hướng dẫn mình cách làm cv", "cách tính thuế thu nhập", "đặt khách sạn ở nha trang", "bạn khỏe không",
    "thuê nhà ở cầu giấy giá bao nhiêu", "cho mình số điện thoại taxi", "tư vấn mua điện thoại mới", "làm sao để giảm cân bằng tập gym",
    "bạn có yêu mình không", "hôm nay là thứ mấy", "mấy giờ rồi", "thi đại học khi nào", "viết thơ tình giúp mình",
]
OFF_SUBJECTS = [
    "thời tiết", "giá vàng", "bitcoin", "bóng đá", "chính trị", "lập trình", "toán học", "vật lý", "bài văn", "du lịch",
    "vé máy bay", "phim ảnh", "ca nhạc", "chứng khoán", "bất động sản", "sửa xe", "điện thoại", "laptop", "tiếng anh",
    "luật pháp", "bệnh viện", "thuốc men", "người yêu", "đám cưới", "xổ số", "tin tức", "game", "facebook", "tiktok",
]
OFF_ASKS = [
    "cho mình hỏi về {x}", "{x} thế nào", "bạn biết gì về {x}", "nói về {x} đi", "giải thích {x} giúp mình",
    "tư vấn {x}", "mình cần thông tin {x}", "tell me about {x}", "hôm nay {x} ra sao",
]

# Hand-written evaluation set. None of these sentences appear in the seeds above.
EVAL_CASES = [
    ("mình muốn ăn gì đó cay cay giá rẻ", "food_rec"),
    ("gợi ý cho mình món chay thanh đạm", "food_rec"),
    ("có sushi không bạn", "food_rec"),
    ("tối nay mình thèm bún bò", "food_rec"),
    ("tìm giúp mình món tráng miệng ngọt ngọt", "food_rec"),
    ("mình là sinh viên, có túi cơm nào rẻ không", "food_rec"),
    ("đề xuất món healthy để giảm cân", "food_rec"),
    ("muốn ăn đồ nhật giá vừa phải", "food_rec"),
    ("trưa nay nên ăn gì vậy", "food_rec"),
    ("goi y mon an ngon cho toi", "food_rec"),
    ("i would like some noodles tonight", "food_rec"),
    ("any cheap vegetarian food for dinner", "food_rec"),
    ("mình muốn một bữa cơm gia đình ấm cúng", "food_rec"),
    ("cho mình bánh ngọt để uống trà chiều", "food_rec"),
    ("mystery bag là cái gì vậy", "mystery_bag"),
    ("túi bất ngờ bên trong có món gì", "mystery_bag"),
    ("mình có nên mua mystery bag không", "mystery_bag"),
    ("tui bat ngo con khong", "mystery_bag"),
    ("how does the mystery bag work", "mystery_bag"),
    ("túi mù cuối ngày giá sao", "mystery_bag"),
    ("xin chào bạn", "greeting"),
    ("hello", "greeting"),
    ("hôm nay trời có nắng không", "off_topic"),
    ("giá xăng hôm nay là bao nhiêu", "off_topic"),
    ("viết giúp mình bài thơ về mùa thu", "off_topic"),
    ("ai đang dẫn đầu giải ngoại hạng anh", "off_topic"),
    ("làm sao để học lập trình nhanh", "off_topic"),
    ("1 cộng 1 bằng mấy", "off_topic"),
    ("kể chuyện cười đi", "off_topic"),
    ("mình muốn đặt phòng khách sạn ở đà lạt", "off_topic"),
    ("tại sao bầu trời màu xanh", "off_topic"),
    ("what is the best programming language", "off_topic"),
    ("can you help me with my homework", "off_topic"),
    ("mình nên mua laptop hãng nào", "off_topic"),
    ("hướng dẫn mình cách đóng thuế", "off_topic"),
    ("bạn có thích mèo không", "off_topic"),
]


def _seed_rec_examples(rng: random.Random):
    """Yield (text, {slot: value}) Vietnamese food_rec seeds."""
    for cat, words in CATEGORY_LEXICON.items():
        for w in words:
            for t in rng.sample(REC_TEMPLATES, 6):
                yield t.format(x=w), {"category": cat}
    for price, words in PRICE_LEXICON.items():
        for w in words:
            for t in rng.sample(["mình muốn ăn gì đó {x}", "gợi ý món {x}", "có túi nào {x} không", "tìm đồ ăn {x}", "{x}"], 4):
                yield t.format(x=w), {"price": price}
    for (cat, cw), (price, pw) in product(CATEGORY_LEXICON.items(), PRICE_LEXICON.items()):
        for _ in range(2):
            c, p = rng.choice(CATEGORY_LEXICON[cat]), rng.choice(PRICE_LEXICON[price])
            yield rng.choice(["gợi ý {c} {p}", "mình muốn ăn {c} {p}", "có {c} nào {p} không", "tìm {c} {p} giúp mình"]).format(c=c, p=p), {
                "category": cat,
                "price": price,
            }
    for text in GENERIC_REC:
        yield text, {}


def _seed_off_topic(rng: random.Random):
    out = list(OFF_TOPIC_BASE)
    for s, a in product(OFF_SUBJECTS, OFF_ASKS):
        if rng.random() < 0.35:
            out.append(a.format(x=s))
    return out


# --------------------------------------------------------------------------- dataset


def _top(dist_entry) -> tuple[str, float]:
    return max(((v, p) for v, p in dist_entry[1:]), key=lambda vp: vp[1])


def load_dataset(split: str):
    """Return [(utterance, {slot: [(value, prob), ...]})] from both dataset folders."""
    rows = []
    for folder in ("data_discrete", "data_dist"):
        path = DATA_DIR / folder / f"{split}.json"
        if not path.exists():
            continue
        for conv in json.loads(path.read_text(encoding="utf8")):
            for turn in conv["dialogue"]:
                if turn["role"] != "user" or not turn["text"].strip():
                    continue
                slots = {e[0]: [(v, p) for v, p in e[1:]] for e in (turn.get("dist") or []) if e[0] in SLOTS}
                rows.append((turn["text"], slots))
    return rows


# --------------------------------------------------------------------------- model


class ChatbotModel:
    def __init__(self):
        self.intent = NaiveBayes(alpha=0.3)
        self.mention = {s: LogReg() for s in SLOTS}  # is the slot mentioned?
        self.value: dict = {"category": NaiveBayes(alpha=0.3), "price": OneVsRest()}  # which value

    # ---- training
    def train(self, verbose: bool = True) -> None:
        rng = random.Random(SEED)
        data = load_dataset("train")
        if not data:
            raise SystemExit(f"No dataset found in {DATA_DIR}")
        rng.shuffle(data)
        seeds = list(_seed_rec_examples(rng))
        # The dataset is large and English-only: keep intent classes balanced.
        n_ds = 6000
        for text, _ in data[:n_ds]:
            self.intent.add(features(text), "food_rec")
        for text, _ in seeds:
            self.intent.add(features(text), "food_rec", 2.0)
        for text in MYSTERY:
            self.intent.add(features(text), "mystery_bag", 6.0)
        for text in GREETINGS:
            self.intent.add(features(text), "greeting", 8.0)
        off = _seed_off_topic(rng)
        for text in off:
            self.intent.add(features(text), "off_topic", 5.0)

        # (text, slots, weight): seeds are few but carry all the Vietnamese signal, so weigh them up.
        examples = [(t, {s: v for s, v in sl.items()}, 1.0) for t, sl in data]
        examples += [(t, {s: [(v, 1.0)] for s, v in sl.items()}, 8.0) for t, sl in seeds]
        mention_rows = {s: [] for s in SLOTS}
        value_rows = {s: [] for s in SLOTS}
        for text, sl, w in examples:
            f = features(text)
            for s in SLOTS:
                mention_rows[s].append((f, int(s in sl), w))
                if s in sl and s == "category":
                    for value, p in sl[s]:
                        if p > 0:
                            self.value[s].add(f, value, p * w)
                elif s in sl:
                    value, p = max(sl[s], key=lambda vp: vp[1])
                    value_rows[s].append((f, value, w * p))
        for text in off + MYSTERY + GREETINGS:
            for s in SLOTS:
                mention_rows[s].append((features(text), 0, 3.0))
        for s in SLOTS:
            self.mention[s].fit(mention_rows[s])
        self.value["price"].fit(value_rows["price"])
        if verbose:
            print(f"trained on {n_ds} dataset utterances + {len(seeds)} food seeds + {len(off)} off-topic seeds")

    # ---- inference
    def understand(self, text: str) -> dict:
        f = features(text)
        if not f:
            return {"intent": "off_topic", "confidence": 1.0, "slots": {}}
        probs = self.intent.proba(f)
        intent, conf = max(probs.items(), key=lambda kv: kv[1])
        if intent in ("food_rec", "mystery_bag") and conf < 0.6:
            intent = "off_topic"
        slots = {}
        if intent == "food_rec":
            for s in SLOTS:
                if self.mention[s].proba(f) < 0.5:
                    continue
                ranked = sorted(self.value[s].proba(f).items(), key=lambda kv: -kv[1])
                slots[s] = [(v, round(p, 3)) for v, p in ranked[:3] if p >= 0.2]
        return {"intent": intent, "confidence": round(conf, 3), "slots": slots, "probs": probs}

    def reply(self, text: str) -> dict:
        u = self.understand(text)
        intent = u["intent"]
        if intent == "off_topic":
            u["reply"] = FALLBACK_REPLY
        elif intent == "greeting":
            u["reply"] = "Xin chào! Mình có thể gợi ý món ăn từ các túi giải cứu hoặc giải thích về Mystery Bag. Bạn muốn ăn gì hôm nay?"
        elif intent == "mystery_bag":
            u["reply"] = _mystery_reply()
        else:
            u["reply"] = _recommend_reply(u["slots"])
        return u

    # ---- persistence
    def save(self, path: Path = ARTIFACT) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        blob = {
            "intent": self.intent.to_json(),
            "mention": {s: m.to_json() for s, m in self.mention.items()},
            "value": {s: m.to_json() for s, m in self.value.items()},
        }
        path.write_text(json.dumps(blob, ensure_ascii=False), encoding="utf8")

    @classmethod
    def load(cls, path: Path = ARTIFACT) -> "ChatbotModel":
        blob = json.loads(path.read_text(encoding="utf8"))
        m = cls()
        m.intent = NaiveBayes.from_json(blob["intent"])
        m.mention = {s: LogReg.from_json(x) for s, x in blob["mention"].items()}
        m.value = {"category": NaiveBayes.from_json(blob["value"]["category"]), "price": OneVsRest.from_json(blob["value"]["price"])}
        return m


def load_or_train(force: bool = False) -> ChatbotModel:
    if ARTIFACT.exists() and not force:
        return ChatbotModel.load()
    m = ChatbotModel()
    m.train()
    m.save()
    return m


# ---------------------------------------------------------------- catalog + replies
# Mirrors src/data/mock (restaurants + food bags). Kept here so the model stays standalone.

BAGS = [
    dict(id="bag_01", name="Túi cơm chiều", res="Bếp Nhà Lá", area="Cầu Giấy", price=45000, left=3, window="17:30 – 19:30", rating=4.8, tags=["rice"]),
    dict(id="bag_02", name="Túi chay thanh đạm", res="Bếp Nhà Lá", area="Cầu Giấy", price=38000, left=1, window="18:00 – 20:00", rating=4.8, tags=["vegan", "healthy", "rice"]),
    dict(id="bag_03", name="Túi bất ngờ cuối ngày", res="Bếp Nhà Lá", area="Cầu Giấy", price=29000, left=1, window="20:00 – 21:30", rating=4.8, tags=["mystery", "rice"]),
    dict(id="bag_04", name="Túi bún bò cay", res="Bún Bò Cay", area="Đống Đa", price=45000, left=3, window="17:30 – 19:00", rating=4.7, tags=["noodle", "spicy"]),
    dict(id="bag_05", name="Túi salad chiều", res="Salad Nhà Gấu", area="Cầu Giấy", price=52000, left=2, window="17:00 – 18:30", rating=4.9, tags=["healthy", "vegan"]),
    dict(id="bag_06", name="Túi tráng miệng", res="Chè Sen Bà Tâm", area="Đống Đa", price=25000, left=3, window="19:00 – 21:30", rating=4.5, tags=["dessert"]),
    dict(id="bag_07", name="Túi sushi chiều", res="Sushi House", area="Ba Đình", price=60000, left=0, window="18:30 – 21:00", rating=4.7, tags=["japanese"]),
    dict(id="bag_08", name="Túi cơm niêu", res="Cơm Niêu Quê", area="Thanh Xuân", price=38000, left=4, window="19:00 – 21:00", rating=4.6, tags=["rice"]),
]
# dataset / seed category -> EcoBite bag tags
CATEGORY_TO_TAGS = {
    "japanese": ["japanese"], "sushi": ["japanese"], "salad": ["healthy"], "vegetarian": ["vegan", "healthy"],
    "dessert": ["dessert"], "bakery": ["dessert"], "coffee_and_tea": ["dessert"], "cafe": ["dessert"],
    "rice": ["rice"], "noodle": ["noodle"], "spicy": ["spicy"], "chinese": ["rice"], "asian_fusion": ["rice", "noodle"],
    "thai": ["noodle", "spicy"], "bbq": ["rice"],
}
PRICE_RANK = {"cheap": 0.0, "affordable": 0.33, "moderately_priced": 0.66, "expensive": 1.0}


def _money(v: int) -> str:
    return f"{v:,}".replace(",", ".") + "đ"


def _line(b: dict) -> str:
    stock = f"còn {b['left']} túi" if b["left"] else "hiện đã hết"
    return f"• {b['name']} – {b['res']} ({b['area']}) – {_money(b['price'])}, {stock}, nhận {b['window']}"


def _mystery_reply() -> str:
    b = next(x for x in BAGS if "mystery" in x["tags"])
    return (
        "Mystery Bag (túi bất ngờ) là túi đồ ăn còn dư cuối ngày của quán, bạn không biết trước món cụ thể nhưng giá rất rẻ "
        "và giúp giảm lãng phí thức ăn. Bạn nhận trực tiếp tại quán bằng mã QR.\n"
        f"Hiện có: \n{_line(b)}"
    )


def _recommend_reply(slots: dict) -> str:
    wanted: dict[str, float] = {}
    for value, p in slots.get("category", []):
        for tag in CATEGORY_TO_TAGS.get(value, []):
            wanted[tag] = max(wanted.get(tag, 0), p)
    price_pref = None
    if slots.get("price"):
        price_pref = PRICE_RANK.get(slots["price"][0][0])
    prices = [b["price"] for b in BAGS]
    lo, hi = min(prices), max(prices)

    def score(b):
        s = sum(wanted.get(t, 0) for t in b["tags"]) * 3 + b["rating"] * 0.1
        if price_pref is not None:
            s += 1 - abs((b["price"] - lo) / (hi - lo) - price_pref)
        return s

    available = sorted((b for b in BAGS if b["left"] > 0 and "mystery" not in b["tags"]), key=score, reverse=True)
    matched = [b for b in available if any(t in wanted for t in b["tags"])] if wanted else []
    sold_out = [b for b in BAGS if b["left"] == 0 and any(t in wanted for t in b["tags"])]
    top = (matched or available)[:3]
    if wanted and not matched:
        head = "Hiện chưa có túi đúng món bạn muốn, mình gợi ý các túi gần nhất:"
    elif wanted or price_pref is not None:
        head = "Dựa trên yêu cầu của bạn, mình gợi ý:"
    else:
        head = "Mình gợi ý vài túi đang được yêu thích (bạn thích món gì, mức giá nào để mình chọn kỹ hơn nhé):"
    lines = [head] + [_line(b) for b in top]
    if sold_out:
        lines.append(f"Lưu ý: {sold_out[0]['name']} của {sold_out[0]['res']} đã hết túi hôm nay.")
    return "\n".join(lines)


# ------------------------------------------------------------------------ evaluation


def evaluate(model: ChatbotModel) -> dict:
    """Metrics on (1) held-out dataset test split, (2) hand-written Vietnamese cases."""
    out = {}
    test = load_dataset("test")
    in_dom = [model.understand(t)["intent"] == "food_rec" for t, _ in test]
    out["dataset_food_rec_recall"] = sum(in_dom) / len(in_dom)
    out["dataset_utterances"] = len(test)
    for s in SLOTS:
        gold = [(t, max(sl[s], key=lambda vp: vp[1])[0]) for t, sl in test if s in sl]
        hit = top3 = 0
        for t, g in gold:
            f = features(t)
            ranked = [v for v, _ in sorted(model.value[s].proba(f).items(), key=lambda kv: -kv[1])]
            hit += ranked[:1] == [g]
            top3 += g in ranked[:3]
        out[f"{s}_top1"] = hit / len(gold)
        out[f"{s}_top3"] = top3 / len(gold)
    right, wrong = 0, []
    per = defaultdict(lambda: [0, 0])
    for text, gold in EVAL_CASES:
        pred = model.understand(text)["intent"]
        per[gold][1] += 1
        if pred == gold:
            right += 1
            per[gold][0] += 1
        else:
            wrong.append((text, gold, pred))
    out["manual_intent_accuracy"] = right / len(EVAL_CASES)
    out["manual_cases"] = len(EVAL_CASES)
    out["manual_per_intent"] = {k: f"{a}/{b}" for k, (a, b) in per.items()}
    out["manual_errors"] = wrong
    return out


def format_report(r: dict) -> str:
    lines = [
        f"Dataset test ({r['dataset_utterances']} câu tiếng Anh): nhận ra yêu cầu món ăn = {r['dataset_food_rec_recall']:.1%}",
        f"  category top-1 {r['category_top1']:.1%} | top-3 {r['category_top3']:.1%}",
        f"  price    top-1 {r['price_top1']:.1%} | top-3 {r['price_top3']:.1%}",
        f"Bộ câu tự viết ({r['manual_cases']} câu VN/EN, gồm cả câu ngoài phạm vi): đúng {r['manual_intent_accuracy']:.1%}",
        "  theo intent: " + ", ".join(f"{k} {v}" for k, v in r["manual_per_intent"].items()),
    ]
    for text, gold, pred in r["manual_errors"]:
        lines.append(f"  ✗ \"{text}\"  đúng={gold}  dự đoán={pred}")
    return "\n".join(lines)


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    cmd = sys.argv[1] if len(sys.argv) > 1 else "chat"
    if cmd == "train":
        load_or_train(force=True)
        print(f"saved {ARTIFACT}")
    elif cmd == "eval":
        print(format_report(evaluate(load_or_train())))
    else:
        bot = load_or_train()
        print("Gõ tin nhắn (Enter trống để thoát)")
        while (line := input("> ").strip()):
            r = bot.reply(line)
            print(f"[{r['intent']} {r['confidence']} {r['slots']}]\n{r['reply']}\n")
