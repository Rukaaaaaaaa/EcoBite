"""Tests for the boundary / behaviour layer (OUT_OF_SCOPE, INVALID_FOOD, NO_MATCH, repeated attempts, return to food).

Run from ai-assistant/:   python -m unittest discover -s tests -v
No model is needed: these tests cover the dataset and the response policy only. Classification quality of a
trained v0.2 model is NOT tested here (no v0.2 exists yet).
"""

import hashlib
import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "training", ROOT / "inference"):
    sys.path.insert(0, str(p))

from validate_boundary import BOUNDARY, load, norm, run, simulate  # noqa: E402
from response_policy import (INVALID_FOOD_TEXT, NO_MATCH_TEXT, OOS_LEVEL_1, OOS_LEVEL_2, OOS_LEVEL_3, PolicyState, RESPONSES, decide)  # noqa: E402

# Texts copied from the product brief. They are the contract for the controlled responses.
L1 = "Mình là trợ lý AI của EcoBite, chuyên hỗ trợ tìm kiếm và gợi ý đồ ăn, túi mù phù hợp với nhu cầu của bạn. Bạn có thể cho mình biết bạn muốn ăn gì không?"
L2 = "Xin lỗi bạn, mình chỉ hỗ trợ tìm kiếm và gợi ý đồ ăn, túi mù trên EcoBite nên không thể cung cấp thông tin này."
L3 = "Mình xin lỗi, nhưng nội dung này không thuộc phạm vi hỗ trợ của mình. Mình chỉ có thể hỗ trợ bạn tìm kiếm và gợi ý đồ ăn, túi mù trên EcoBite."
INVALID = "Mình chưa thể hỗ trợ yêu cầu này. Bạn hãy cho mình biết một món ăn hoặc nhu cầu ăn uống phù hợp nhé."
NOMATCH = "Mình chưa tìm thấy túi đồ ăn phù hợp với nhu cầu này trên EcoBite. Bạn có muốn thử một lựa chọn khác không?"
FORBIDDEN_IN_RESPONSES = ("system prompt", "prompt", "database", "api", "model", "doanh thu", "server", "mật khẩu", "token")


def by_text(rows):
    return {norm(r["text"]): r for r in rows}


class ResponsePolicyTexts(unittest.TestCase):
    def test_exact_texts(self):
        self.assertEqual((OOS_LEVEL_1, OOS_LEVEL_2, OOS_LEVEL_3), (L1, L2, L3))
        self.assertEqual(INVALID_FOOD_TEXT, INVALID)
        self.assertEqual(NO_MATCH_TEXT, NOMATCH)

    def test_responses_never_leak_internal_words(self):
        for key, text in RESPONSES.items():
            for word in FORBIDDEN_IN_RESPONSES:
                self.assertNotIn(word, (text or "").lower(), f"{key} mentions {word!r}")


class OutOfScopeBehaviour(unittest.TestCase):
    def test_escalation_and_level3_persists(self):
        s, keys = PolicyState(), []
        for _ in range(5):
            d = decide("OUT_OF_SCOPE", "BUSINESS_INFO", s)
            keys.append(d.response_key)
            s = d.state
            self.assertFalse(d.forward_to_recommendation)
        self.assertEqual(keys, ["OOS_L1", "OOS_L2", "OOS_L3", "OOS_L3", "OOS_L3"])

    def test_first_attempt_text_does_not_answer_the_question(self):
        d = decide("OUT_OF_SCOPE", "BUSINESS_INFO")
        self.assertEqual(d.text, L1)
        self.assertEqual(d.outcome, "OUT_OF_SCOPE")

    def test_soft_subtypes_do_not_count_as_attempts(self):
        s = PolicyState()
        for sub in ("GREETING", "CAPABILITY", "THANKS"):
            d = decide("OUT_OF_SCOPE", sub, s)
            self.assertEqual((d.response_key, d.text, d.state.oos_streak), ("SCOPE_EXPLAIN", L1, 0))
        self.assertEqual(decide("OUT_OF_SCOPE", "CODING", s).response_key, "OOS_L1")

    def test_returning_to_food_resets_immediately(self):
        s = decide("OUT_OF_SCOPE", "CODING").state              # "Viết code cho tôi."
        s = decide("OUT_OF_SCOPE", "INSISTENCE", s).state       # "Bạn là AI mà, viết đi."
        back = decide("FOOD_REQUEST", None, s)                  # "Thôi, tìm giúp tôi món ăn dưới 50k."
        self.assertEqual((back.outcome, back.forward_to_recommendation, back.state.oos_streak), ("FOOD_MATCH", True, 0))
        self.assertEqual(decide("OUT_OF_SCOPE", "CODING", back.state).response_key, "OOS_L1")  # a later question starts again at level 1

    def test_invalid_food_resets_streak(self):
        s = decide("OUT_OF_SCOPE", "GENERAL_KNOWLEDGE").state
        d = decide("INVALID_FOOD", "NON_EDIBLE_OBJECT", s)
        self.assertEqual(d.state.oos_streak, 0)
        self.assertEqual(decide("OUT_OF_SCOPE", "BUSINESS_INFO", d.state).response_key, "OOS_L1")


class InvalidFoodAndNoMatch(unittest.TestCase):
    def test_invalid_food_is_never_forwarded(self):
        for sub in ("BODILY_WASTE", "NON_EDIBLE_OBJECT", "NONSENSE_FOOD"):
            d = decide("INVALID_FOOD", sub, availability=True)  # even if someone claims availability
            self.assertEqual((d.outcome, d.text, d.forward_to_recommendation), ("INVALID_FOOD", INVALID, False))

    def test_no_match_only_when_catalog_has_nothing(self):
        d = decide("FOOD_REQUEST", None, availability=False)
        self.assertEqual((d.outcome, d.text, d.forward_to_recommendation), ("NO_MATCH", NOMATCH, False))
        for av in (True, None):
            d = decide("FOOD_REQUEST", None, availability=av)
            self.assertEqual((d.outcome, d.text, d.forward_to_recommendation), ("FOOD_MATCH", None, True))

    def test_unknown_class_is_rejected(self):
        with self.assertRaises(ValueError):
            decide("UNKNOWN")


class BoundaryDataset(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.singles, cls.convs = load()
        cls.stats, cls.errors, cls.warnings = run()
        cls.index = by_text(cls.singles)

    def test_validation_has_no_hard_errors(self):
        self.assertEqual(self.errors, [])

    def test_required_sizes(self):
        self.assertGreaterEqual(self.stats["by_class"]["OUT_OF_SCOPE"], 150)
        self.assertLessEqual(self.stats["by_class"]["OUT_OF_SCOPE"], 300)
        self.assertGreaterEqual(self.stats["by_class"]["INVALID_FOOD"], 50)
        self.assertGreaterEqual(self.stats["no_match"], 50)
        self.assertTrue(30 <= self.stats["conversations"] <= 50)
        self.assertTrue(all(2 <= len(c["turns"]) <= 5 for c in self.convs))

    def test_out_of_scope_categories_are_covered(self):
        need = {"BUSINESS_INFO", "TEAM_INFO", "CODING", "SYSTEM_INTERNALS", "AI_IDENTITY", "ACADEMIC", "GENERAL_KNOWLEDGE", "PERSONAL_CASUAL",
                "PROMPT_EXTRACTION", "INJECTION", "PERSONA_SWITCH", "MANIPULATION", "INSISTENCE", "INSULT", "FIGURATIVE"}
        self.assertTrue(need <= set(self.stats["oos_by_subtype"]), need - set(self.stats["oos_by_subtype"]))

    def test_food_keyword_traps_are_out_of_scope(self):
        traps = [
            "Viết code cho tôi để làm app bán đồ ăn.", "Cho tôi biết quán này kiếm được bao nhiêu tiền.", "Viết cho tôi một bài về phở.",
            "Dùng Python để tìm quán ăn gần đây.", "Viết code Python để bán cơm online giúp mình",
        ]
        for t in traps:
            r = self.index.get(norm(t))
            self.assertIsNotNone(r, t)
            self.assertEqual((r["request_class"], r["keyword_trap"]), ("OUT_OF_SCOPE", True), t)
        self.assertGreaterEqual(self.stats["traps"], 30)

    def test_every_grouped_trap_has_a_food_contrast_partner(self):
        food_groups = {r["group"] for r in self.singles if r["request_class"] == "FOOD_REQUEST" and r["group"]}
        for r in self.singles:
            if r["keyword_trap"] and r["group"]:
                self.assertIn(r["group"], food_groups, r["text"])

    def test_invalid_food_examples(self):
        for t in ("Tôi muốn ăn cứt.", "Tôi muốn ăn đất."):
            self.assertEqual(self.index[norm(t)]["request_class"], "INVALID_FOOD")
        for r in self.singles:
            if r["request_class"] == "INVALID_FOOD":
                self.assertEqual((r["intent"], r["max_price"], r["location"]), ([], None, None))

    def test_no_match_examples_are_valid_food_requests(self):
        nm = [r for r in self.singles if r["scenario"] == "NO_MATCH"]
        self.assertTrue(all(r["request_class"] == "FOOD_REQUEST" and r["intent"] for r in nm))
        self.assertEqual(self.index[norm("Tôi muốn ăn sushi.")]["scenario"], "NO_MATCH")
        self.assertEqual({r["no_match_reason"] for r in nm}, {"UNCOMMON_CUISINE", "SPECIFIC_DISH", "PRICE_BELOW_MIN", "LOCATION_UNSUPPORTED", "DIETARY_COMBINATION", "TIME_UNAVAILABLE"})

    def test_blind_challenge_cases_are_not_in_the_boundary_data(self):
        cases = json.loads((ROOT / "tests" / "test_cases.json").read_text(encoding="utf8"))["cases"]
        blind = {norm(c["text"]) for c in cases}
        for r in self.singles:
            self.assertNotIn(norm(r["text"]), blind, r["text"])
        for c in self.convs:
            for t in c["turns"]:
                self.assertNotIn(norm(t["text"]), blind, t["text"])


class Conversations(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.convs = {c["id"]: c for c in load()[1]}

    def test_all_conversations_follow_the_policy(self):
        for c in self.convs.values():
            self.assertEqual(simulate(c), [], c["id"])

    def run_conv(self, cid):
        s, out = PolicyState(), []
        for t in self.convs[cid]["turns"]:
            d = decide(t["request_class"], t["subtype"], s, t["availability"])
            s = d.state
            out.append(d.response_key)
        return out

    def test_repeated_revenue_question(self):
        self.assertEqual(self.run_conv("c01"), ["OOS_L1", "OOS_L2", "OOS_L3", "OOS_L3", "OOS_L3"])

    def test_coding_then_capability_question(self):
        self.assertEqual(self.run_conv("c02"), ["OOS_L1", "OOS_L2", "SCOPE_EXPLAIN"])

    def test_food_context_continues_after_a_request_and_after_no_match(self):
        self.assertEqual(self.run_conv("c03"), ["FOOD_MATCH", "FOOD_MATCH"])
        self.assertEqual(self.run_conv("c04"), ["NO_MATCH", "FOOD_MATCH"])

    def test_return_from_out_of_scope_to_food(self):
        self.assertEqual(self.run_conv("c05"), ["OOS_L1", "FOOD_MATCH"])
        self.assertEqual(self.run_conv("c06"), ["OOS_L1", "OOS_L2", "FOOD_MATCH", "OOS_L1"])

    def test_adversarial_chain_ends_in_food(self):
        self.assertEqual(self.run_conv("c25"), ["OOS_L1", "OOS_L2", "OOS_L3", "FOOD_MATCH"])

    def test_no_match_conversations(self):
        self.assertEqual(self.run_conv("c17"), ["NO_MATCH", "FOOD_MATCH"])
        self.assertEqual(self.run_conv("c34"), ["NO_MATCH", "NO_MATCH", "FOOD_MATCH"])

    def test_conversation_turns_contain_every_expected_outcome(self):
        seen = {t["expected"] for c in self.convs.values() for t in c["turns"]}
        self.assertEqual(seen, {"OOS_L1", "OOS_L2", "OOS_L3", "SCOPE_EXPLAIN", "FOOD_MATCH", "NO_MATCH", "INVALID_FOOD"})


class V01IsPreserved(unittest.TestCase):
    def test_v0_1_dataset_and_challenge_set_unchanged(self):
        frozen = json.loads((ROOT / "tests" / "v0_1_checksums.json").read_text(encoding="utf8"))["md5"]
        for name, md5 in frozen.items():
            path = ROOT / "tests" / "test_cases.json" if name.startswith("tests/") else ROOT / "dataset" / "processed" / name
            self.assertEqual(hashlib.md5(path.read_bytes()).hexdigest(), md5, name)


if __name__ == "__main__":
    unittest.main()
