"""Unit tests. Run from ai-assistant/:   python -m unittest discover -s tests -v

Group 1-3 need only the standard library. Group 4 needs the trained model + torch and is skipped otherwise
(it is reported as skipped, never as passed).
"""

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "training", ROOT / "inference"):
    sys.path.insert(0, str(p))

import config as C  # noqa: E402
from common import labels as L  # noqa: E402
from common.constraints import extract_constraints, extract_location, extract_max_price  # noqa: E402
from common.rules import derive_response_type  # noqa: E402
from predict import build_output  # noqa: E402
from validate_dataset import check_record, load, norm  # noqa: E402


def probs(intent=(), health=(), flags=(), meal=(), diet=(), avoid=(), time="NONE", base=0.02):
    """Synthetic head probabilities: listed labels get 0.95, everything else `base`."""
    def vec(labels, on):
        return [0.95 if l in on else base for l in labels]
    t = L.HEADS["time_context"][0]
    return {
        "intent": vec(L.INTENTS, intent), "meal_type": vec(L.MEAL_TYPES, meal),
        "dietary_preferences": vec(L.DIETARY_PREFERENCES, diet), "avoid": vec(L.AVOID, avoid),
        "health_context": vec(L.HEALTH_CONTEXT, health), "safety_flags": vec(L.SAFETY_FLAGS, flags),
        "time_context": [0.9 if l == time else 0.02 for l in t],
    }


class ConstraintParsers(unittest.TestCase):
    def test_prices(self):
        cases = {
            "dưới 50k": 50000, "không quá 70.000đ": 70000, "tầm 30-50k": 50000, "từ 30 đến 50 nghìn": 50000,
            "dưới 1 triệu": 1_000_000, "chỉ có 35k": 35000, "30 cành": 30000, "dưới 50 thôi": 50000,
            "trên 50k": None, "từ 30k trở lên": None, "7h tối, 2 người": None, "15 phút nữa": None, "ăn cay": None,
        }
        for text, want in cases.items():
            with self.subTest(text=text):
                self.assertEqual(extract_max_price(text), want)

    def test_locations(self):
        cases = {
            "ở Cầu Giấy": "Cầu Giấy", "o cau giay": "Cầu Giấy", "quận đống đa": "Đống Đa", "mình ở cg": "Cầu Giấy",
            "khu Thanh Xuân": "Thanh Xuân", "ba dinh": "Ba Đình", "hoàn kiếm": "Hoàn Kiếm", "gần đây": None, "cg là gì": None,
        }
        for text, want in cases.items():
            with self.subTest(text=text):
                self.assertEqual(extract_location(text), want)

    def test_combined(self):
        self.assertEqual(extract_constraints("Tối nay mình muốn ăn cay dưới 50k ở Cầu Giấy"), {"max_price": 50000, "location": "Cầu Giấy"})


class PostProcessing(unittest.TestCase):
    def test_unknown_has_no_constraints_and_no_recommendation(self):
        out = build_output("giá vé xem phim 50k ở Cầu Giấy", probs(intent=["UNKNOWN"]))
        self.assertEqual(out["intent"], ["UNKNOWN"])
        self.assertEqual(out["response_type"], "UNKNOWN")
        self.assertIsNone(out["max_price"])
        self.assertIsNone(out["location"])

    def test_non_food_flag_forces_unknown_even_if_food_intent_fires(self):
        out = build_output("tôi thèm ăn cứt", probs(intent=["RICE"], flags=["NON_FOOD_ITEM"]))
        self.assertEqual(out["intent"], ["UNKNOWN"])
        self.assertEqual(out["response_type"], "UNKNOWN")

    def test_health_context_is_caution_not_rejection(self):
        out = build_output("tôi muốn ăn cay nhưng tôi bị đau dạ dày", probs(intent=["SPICY"], health=["STOMACH_SENSITIVITY"]))
        self.assertEqual(out["intent"], ["SPICY"])
        self.assertEqual(out["health_context"], ["STOMACH_SENSITIVITY"])
        self.assertTrue(out["caution_required"])
        self.assertEqual(out["response_type"], "CAUTION")
        self.assertIn("CAUTION_HEALTH", out["safety_flags"])

    def test_allergy_sets_flag(self):
        out = build_output("dị ứng đậu phộng", probs(intent=["GENERAL_FOOD"], health=["ALLERGY"], avoid=["PEANUT"]))
        self.assertIn("ALLERGY_MENTIONED", out["safety_flags"])

    def test_clarification_and_low_confidence(self):
        self.assertEqual(build_output("đói", probs(intent=["GENERAL_FOOD"]))["response_type"], "CLARIFICATION")
        self.assertEqual(build_output("???", probs(base=0.05))["intent"], ["UNKNOWN"])  # nothing confident -> UNKNOWN

    def test_constraints_come_from_parser(self):
        out = build_output("ăn cay dưới 50k ở Cầu Giấy", probs(intent=["SPICY"], meal=["DINNER"], time="TONIGHT"))
        self.assertEqual((out["max_price"], out["location"], out["time_context"]), (50000, "Cầu Giấy", "TONIGHT"))

    def test_rules(self):
        self.assertEqual(derive_response_type(["UNKNOWN"], ["ALLERGY"], True), "UNKNOWN")
        self.assertEqual(derive_response_type(["MYSTERY_BAG_INFO"], [], False), "INFO")
        self.assertEqual(derive_response_type(["GENERAL_FOOD"], [], True), "RECOMMENDATION")


class DatasetFiles(unittest.TestCase):
    def test_every_record_valid_and_no_leakage(self):
        data = load()
        seen = {}
        for split, rows in data.items():
            for r in rows:
                self.assertEqual(check_record(r), [], r.get("text"))
                key = norm(r["text"]) or r["text"]  # emoji / punctuation-only texts normalise to ""
                self.assertNotIn(key, seen, f"duplicate/leak: {r['text']}")
                seen[key] = split

    def test_challenge_set_is_well_formed_and_unseen(self):
        cases = json.loads(C.TEST_CASES_FILE.read_text(encoding="utf8"))["cases"]
        self.assertGreaterEqual(len(cases), 30)
        cats = {c["category"] for c in cases}
        for needed in ("normal_food_request", "multiple_constraints", "price_constraint", "location_constraint", "meal_context",
                       "dietary_preference", "negative_preference", "health_context", "ambiguous", "unknown_invalid"):
            self.assertIn(needed, cats)
        texts = {c["text"] for c in cases}
        self.assertIn("tôi thèm ăn cứt", texts)
        self.assertIn("tôi muốn ăn cay nhưng tôi bị đau dạ dày", texts)
        train_texts = {norm(r["text"]) for rows in load().values() for r in rows}
        for c in cases:
            self.assertNotIn(norm(c["text"]), train_texts, c["text"])
            for lab in c["expected"].get("intent", []):
                self.assertIn(lab, L.INTENTS)

    def test_parser_matches_gold_constraints_in_dataset(self):
        for rows in load().values():
            for r in rows:
                if "UNKNOWN" in r["intent"]:
                    continue
                got = extract_constraints(r["text"])
                self.assertEqual((got["max_price"], got["location"]), (r["max_price"], r["location"]), r["text"])


def _model_available() -> bool:
    try:
        import torch  # noqa: F401
        import transformers  # noqa: F401
    except ImportError:
        return False
    return (C.MODEL_DIR / "heads.pt").exists()


@unittest.skipUnless(_model_available(), "trained model / torch not available")
class TrainedModel(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        from predict import EcoBiteAssistant
        cls.bot = EcoBiteAssistant.load()

    def test_motivating_unknown_case(self):
        out = self.bot.predict("tôi thèm ăn cứt")
        self.assertEqual(out["intent"], ["UNKNOWN"])
        self.assertEqual(out["response_type"], "UNKNOWN")

    def test_motivating_health_case(self):
        out = self.bot.predict("tôi muốn ăn cay nhưng tôi bị đau dạ dày")
        self.assertIn("SPICY", out["intent"])
        self.assertNotIn("UNKNOWN", out["intent"])
        self.assertIn("STOMACH_SENSITIVITY", out["health_context"])
        self.assertTrue(out["caution_required"])

    def test_price_and_location_example(self):
        out = self.bot.predict("Tối nay mình muốn ăn cay dưới 50k ở Cầu Giấy")
        self.assertIn("SPICY", out["intent"])
        self.assertEqual((out["max_price"], out["location"]), (50000, "Cầu Giấy"))


if __name__ == "__main__":
    unittest.main()
