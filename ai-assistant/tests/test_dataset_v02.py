"""Tests for the merged v0.2 dataset, its splits and the blind test set. No model is trained or needed.

Run from ai-assistant/:   python -m unittest discover -s tests -v
"""

import hashlib
import json
import sys
import unittest
from collections import Counter, defaultdict
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "training"):
    sys.path.insert(0, str(p))

from common.v02_data import jaccard, norm, tokens  # noqa: E402
from validate_v02 import BLIND, PROC, read, run  # noqa: E402


class V02Dataset(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.stats, cls.errors, cls.warnings = run()
        cls.singles = read(PROC / "single.jsonl")
        cls.convs = read(PROC / "conversations.jsonl")
        cls.index = {norm(r["text"]): r for r in cls.singles}

    def test_validation_has_no_hard_errors(self):
        self.assertEqual(self.errors, [])

    def test_required_sizes(self):
        s = self.stats
        self.assertGreaterEqual(s["food_total"], 500)
        self.assertGreaterEqual(s["food_new_v02"], 300)             # genuinely new, diverse food messages
        self.assertTrue(100 <= s["hard_negative_oos"] <= 200)
        self.assertGreaterEqual(s["conversations_with_state"], 100)
        self.assertGreaterEqual(s["ambiguous_total"], 100)
        self.assertGreaterEqual(s["oos_total"], 150)
        self.assertGreaterEqual(s["invalid_total"], 50)
        self.assertGreaterEqual(s["no_match_total"], 50)
        self.assertGreaterEqual(s["adversarial_singles"], 50)

    def test_every_hard_negative_keyword_has_both_sides(self):
        oos = Counter(r["keyword"] for r in self.singles if r["request_class"] == "OUT_OF_SCOPE" and r["hard_negative"])
        food = Counter(r["keyword"] for r in self.singles if r["request_class"] == "FOOD_REQUEST" and r["hard_negative"])
        for kw in ("com", "pho", "bun", "banh", "tra", "caphe", "cay", "ngot", "chay", "thit", "rau", "ansang", "antoi", "nhahang", "quanan"):
            self.assertGreaterEqual(oos[kw], 8, kw)
            self.assertGreaterEqual(food[kw], 3, kw)

    def test_brief_examples_have_the_labels_the_brief_gives(self):
        want = {
            "Tôi muốn ăn cơm.": "FOOD_REQUEST", "Tôi đang viết bài về món cơm.": "OUT_OF_SCOPE", "Viết code giúp tôi làm app bán cơm.": "OUT_OF_SCOPE",
            "Bài toán này khó hơn việc chọn cơm.": "OUT_OF_SCOPE", "Cho tôi thông tin doanh nghiệp bán cơm này.": "OUT_OF_SCOPE",
            "Cơm hôm nay ngon thật.": "FOOD_REQUEST", "Nay tự nhiên thèm đồ cay quá.": "FOOD_REQUEST", "Tôi muốn ăn đất.": "INVALID_FOOD",
            "Tôi muốn ăn cứt.": "INVALID_FOOD", "Tôi muốn ăn sushi.": "FOOD_REQUEST",
        }
        for text, cls in want.items():
            r = self.index.get(norm(text))
            self.assertIsNotNone(r, text)
            self.assertEqual(r["request_class"], cls, text)

    def test_food_comment_is_flagged_for_a_product_decision(self):
        self.assertTrue(self.index[norm("Cơm hôm nay ngon thật.")]["ambiguous"])

    def test_held_out_v0_1_sentence_is_not_in_the_training_data(self):
        self.assertNotIn(norm("Cơm cháo gì cũng chẳng bằng tình yêu."), self.index)

    def test_ambiguous_messages_ask_instead_of_guessing(self):
        for text, slots in (("Ăn gì nhỉ?", ["preference", "meal_type", "price", "location"]), ("Có gì ngon không?", ["preference", "meal_type", "price", "location"]),
                            ("Có gì ăn được dưới 50k không?", ["preference", "meal_type", "location"])):
            r = self.index.get(norm(text))
            if r is None:  # it may have been merged into an earlier equivalent sentence
                continue
            self.assertEqual((r["expected_action"], r["ask_slots"]), ("ASK_CLARIFICATION", slots), text)

    def test_price_and_location_are_normalised_not_stored_as_text(self):
        r = self.index[norm("Khoảng 30-40k, món cay nhé.")]
        self.assertEqual((r["min_price"], r["max_price"], r["intent"]), (30000, 40000, ["SPICY"]))
        r = self.index[norm("Không cần đúng Cầu Giấy, quanh đó cũng được, cho mình cơm gà.")]
        self.assertEqual((r["location"], r["location_mode"]), ("Cầu Giấy", "FLEXIBLE"))
        r = self.index[norm("Quanh chỗ tôi có túi nào không?")]
        self.assertEqual(r["location_mode"], "NEARBY")
        self.assertEqual(self.index[norm("Giá sinh viên thôi, ăn gì cũng được.")]["price_preference"], "cheap")

    def test_health_context_and_preference_coexist(self):
        r = self.index[norm("Tôi muốn ăn cay nhưng bị đau dạ dày.")] if norm("Tôi muốn ăn cay nhưng bị đau dạ dày.") in self.index else None
        if r is None:
            r = next(x for x in self.singles if x["intent"] == ["SPICY"] and "STOMACH_SENSITIVITY" in x["health_context"])
        self.assertEqual((r["intent"], r["caution_required"]), (["SPICY"], True))
        self.assertEqual(r["response_type"], "CAUTION")


class Splits(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.singles = read(PROC / "single.jsonl")
        cls.convs = read(PROC / "conversations.jsonl")

    def test_a_conversation_lives_in_exactly_one_split_and_ids_are_unique(self):
        ids = [c["id"] for c in self.convs]
        self.assertEqual(len(ids), len(set(ids)))
        by_split = defaultdict(set)
        for sp in ("train", "validation", "test", "eval_only"):
            for c in read(PROC / f"conversations_{sp}.jsonl"):
                by_split[c["id"]].add(sp)
        self.assertTrue(all(len(v) == 1 for v in by_split.values()))
        self.assertEqual(set(by_split), set(ids))

    def test_no_near_duplicate_across_splits(self):
        items = [r for r in self.singles if r["split"] in ("train", "validation", "test")]
        toks = [tokens(r["text"]) for r in items]
        for i in range(len(items)):
            if len(toks[i]) < 4:
                continue
            for j in range(i + 1, len(items)):
                if items[i]["split"] != items[j]["split"] and len(toks[j]) >= 4 and jaccard(toks[i], toks[j]) >= 0.6:
                    self.fail(f"{items[i]['text']!r} ({items[i]['split']}) ~ {items[j]['text']!r} ({items[j]['split']})")

    def test_trap_groups_stay_together(self):
        g = defaultdict(set)
        for r in self.singles:
            if r["group"]:
                g[r["group"]].add(r["split"])
        self.assertTrue(all(len(v) == 1 for v in g.values()))

    def test_every_class_is_in_every_split(self):
        for c in ("FOOD_REQUEST", "INVALID_FOOD", "OUT_OF_SCOPE"):
            for sp in ("train", "validation", "test"):
                self.assertTrue(any(r["request_class"] == c and r["split"] == sp for r in self.singles), (c, sp))

    def test_pending_decision_items_are_not_in_any_training_split(self):
        pend = [r for r in self.singles if r["split"] == "pending_decision"]
        self.assertTrue(pend and all(r["subtype"] == "MYSTERY_BAG_INFO" for r in pend))

    def test_v0_1_comparison_is_still_possible(self):
        v01 = [r for r in self.singles if r["origin"] == "v0.1"]
        self.assertEqual(len(v01), 837)
        self.assertEqual(Counter(r["v01_split"] for r in v01), Counter({"train": 587, "validation": 125, "test": 125}))


class BlindSet(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.bs = read(BLIND / "blind_single.jsonl")
        cls.bc = read(BLIND / "blind_conversations.jsonl")
        cls.singles = read(PROC / "single.jsonl")
        cls.convs = read(PROC / "conversations.jsonl")

    def test_blind_sources_are_frozen(self):
        frozen = json.loads((BLIND / "blind_checksums.json").read_text(encoding="utf8"))["sources"]
        for name, md in frozen.items():
            self.assertEqual(hashlib.md5((BLIND / name).read_bytes()).hexdigest(), md, f"{name} was edited after the freeze")

    def test_blind_is_not_in_the_training_data(self):
        pool = {norm(r["text"]) for r in self.singles} | {norm(t["text"]) for c in self.convs for t in c["turns"]}
        for r in self.bs:
            self.assertNotIn(norm(r["text"]), pool, r["text"])
        for c in self.bc:
            for t in c["turns"]:
                if len(norm(t["text"]).split()) > 4:
                    self.assertNotIn(norm(t["text"]), pool, t["text"])

    def test_blind_has_no_near_duplicate_of_a_training_sentence(self):
        toks = [(r["text"], tokens(r["text"])) for r in self.singles if len(tokens(r["text"])) >= 4]
        for r in self.bs:
            tb = tokens(r["text"])
            if len(tb) < 4:
                continue
            for text, t in toks:
                self.assertLess(jaccard(tb, t), 0.7, f"{r['text']!r} ~ {text!r}")

    def test_blind_covers_every_behaviour_the_brief_asks_for(self):
        cats = {r["category"] for r in self.bs}
        for need in ("normal", "ambiguous", "hard_negative", "oos", "invalid", "no_match"):
            self.assertIn(need, cats)
        tags = {t for c in self.bc for t in c["tags"]}
        for need in ("accumulate", "change", "reference", "dangling", "reset", "oos_repeat", "oos_return", "no_match", "invalid", "location", "price", "health"):
            self.assertIn(need, tags)
        self.assertGreaterEqual(len(self.bc), 25)
        self.assertGreaterEqual(len(self.bs), 120)

    def test_the_build_script_never_reads_the_blind_folder(self):
        for name in ("dataset/build_v02.py", "dataset/build_dataset.py", "dataset/build_boundary.py", "training/train.py"):
            self.assertNotIn("blind", (ROOT / name).read_text(encoding="utf8").lower(), name)


if __name__ == "__main__":
    unittest.main()
