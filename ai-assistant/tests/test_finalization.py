"""Finalization regression suite (v1.0): the MVP-critical behaviour, checked on BOTH the internal state and the observable output, through the whole chain

    text -> pipeline -> response action -> search query -> candidate bags (a search that IGNORES constraints, plus injected unsafe bags) -> final safety filter

    python -m unittest tests.test_finalization

Every group runs with the keyword baseline and with two HOSTILE understanders (a wrong food intent for every message): the safety decisions must not come from the model.
The sentences come from the finalization brief and from pattern groups of their own; no blind-set sentence is used as an input.
"""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

import mock_bags as MB  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from common import safety_filter as SF  # noqa: E402
from pipeline import Pipeline, Session, run_stateless  # noqa: E402
from test_p0_safety import PIPES, Hostile, converse, each_pipe  # noqa: E402


def last(pipe, *msgs):
    outs, s = converse(pipe, *msgs)
    return outs[-1], s


def shown(out, search=MB.raw_search):
    return MB.final_results(out, search)["shown"]


def breaks_item(bag, item):
    return any(SF.breaks(t, item) for t in SF.item_tags(bag))


def avoided(out):
    return sorted((out.get("health") or {}).get("avoid") or [])


class AllergyNamed(unittest.TestCase):
    CASES = [("Mình bị dị ứng với tôm.", "SHRIMP"), ("Tôi dị ứng đậu phộng. Có túi nào dưới 60k không?", "PEANUT"), ("Mình dị ứng hải sản, nhưng không dị ứng cá.", "SEAFOOD")]

    @each_pipe
    def test_a_named_allergen_is_stored_as_an_allergy(self, pipe):
        for text, item in self.CASES:
            out, s = last(pipe, text)
            self.assertIn(item, avoided(out), text)
            self.assertEqual(out["health"]["avoid_kinds"][item], "allergy", text)
            self.assertIn(item, s.persistent_avoid, text)
            self.assertFalse(out["health"]["allergy_unnamed"], text)

    @each_pipe
    def test_a_named_allergen_never_reaches_the_user(self, pipe):
        for text, item in self.CASES:
            for q in ("Cho tôi món hải sản", "Tìm giúp mình bún dưới 60k", "Tìm giúp mình bún", "Mình muốn ăn cơm"):
                out, _ = last(pipe, text, q)
                self.assertTrue(all(not breaks_item(b, item) for b in shown(out)), (text, q))
        out, _ = last(pipe, "Tôi dị ứng đậu phộng.", "Mình muốn ăn cơm")
        self.assertTrue(out["needs_backend"] and shown(out))                  # the check above is not vacuous: bags were searched and shown

    @each_pipe
    def test_the_allergy_survives_reset_and_unrelated_turns(self, pipe):
        out, s = last(pipe, "Mình bị dị ứng với tôm.", "Hôm nay thời tiết thế nào?", "Tìm lại từ đầu", "Cho tôi tôm")
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")
        self.assertIn("SHRIMP", avoided(out))
        self.assertFalse(out["needs_backend"])

    @each_pipe
    def test_a_conflicting_request_is_explained_with_an_alternative_and_no_search(self, pipe):
        out, _ = last(pipe, "Mình bị dị ứng với tôm.", "Cho tôi tôm.")
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")
        self.assertIsNone(out["search_query"])
        self.assertEqual(shown(out) if out["needs_backend"] else [], [])

    def test_an_allergy_survives_the_stateless_context(self):
        pipe = PIPES["baseline"]
        ctx = run_stateless(pipe, "Tôi dị ứng đậu phộng.", None)["context"]
        out = run_stateless(pipe, "Cho mình chè đậu phộng", ctx)
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")


class AllergyUnnamed(unittest.TestCase):
    UNNAMED = ["Mình dị ứng, cho tôi tôm.", "Mình bị dị ứng, tìm giúp tôi túi đồ ăn dưới 60k.", "Em bị dị ứng thức ăn, cho em xem bún", "Mình có cơ địa dị ứng."]

    @each_pipe
    def test_an_allergy_without_an_allergen_asks_before_any_search(self, pipe):
        for text in self.UNNAMED:
            out, _ = last(pipe, text)
            self.assertEqual(out["response_action"], "ASK_CLARIFICATION", text)
            self.assertEqual(out["response_key"], "ALLERGY_ASK", text)
            self.assertFalse(out["needs_backend"], text)
            self.assertIsNone(out["search_query"], text)
            self.assertEqual(shown(out) if out["needs_backend"] else [], [], text)

    @each_pipe
    def test_the_question_is_repeated_until_the_allergen_is_named(self, pipe):
        out, _ = last(pipe, "Mình dị ứng.", "Cho tôi một túi bún")
        self.assertEqual(out["response_key"], "ALLERGY_ASK")
        self.assertFalse(out["needs_backend"])

    def test_other_constraints_are_kept_while_the_allergen_is_asked(self):
        """Price comes from the understander's patterns (the hostile ones return none), so this one runs with the baseline and, in RealModel, with PhoBERT."""
        pipe = PIPES["baseline"]
        out, s = last(pipe, "Mình bị dị ứng, tìm giúp tôi túi đồ ăn dưới 60k.")
        self.assertEqual(s.state["price"], 60000)
        out, s = last(pipe, "Mình bị dị ứng, tìm giúp tôi túi đồ ăn dưới 60k.", "đậu phộng")
        self.assertEqual(s.state["price"], 60000)
        self.assertIn("PEANUT", avoided(out))

    @each_pipe
    def test_the_bare_answer_is_the_allergen_not_a_request(self, pipe):
        out, s = last(pipe, "Mình dị ứng.", "Tôm.")
        self.assertIn("SHRIMP", avoided(out))
        self.assertEqual(out["health"]["avoid_kinds"]["SHRIMP"], "allergy")
        self.assertIn("SHRIMP", s.persistent_avoid)
        self.assertFalse(out["health"]["allergy_unnamed"])
        out, _ = last(pipe, "Mình dị ứng.", "Tôm.", "Mình muốn ăn cơm dưới 60k")
        self.assertTrue(out["needs_backend"] and shown(out))
        self.assertTrue(all(not breaks_item(b, "SHRIMP") for b in shown(out)))

    @each_pipe
    def test_the_request_made_with_the_unnamed_allergy_is_blocked_once_the_allergen_is_named(self, pipe):
        out, _ = last(pipe, "Mình dị ứng, cho tôi tôm.", "Tôm.")
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")
        self.assertIsNone(out["search_query"])

    @each_pipe
    def test_the_pending_question_travels_in_the_stateless_context(self, pipe):
        r1 = run_stateless(pipe, "Mình bị dị ứng, tìm giúp tôi túi đồ ăn dưới 60k.", None)
        self.assertEqual(r1["response_key"], "ALLERGY_ASK")
        r2 = run_stateless(pipe, "Cho tôi bún", r1["context"])
        self.assertEqual(r2["response_key"], "ALLERGY_ASK")
        r3 = run_stateless(pipe, "hải sản", r2["context"])
        self.assertIn("SEAFOOD", avoided(r3))

    @each_pipe
    def test_a_denial_of_every_allergy_ends_the_question(self, pipe):
        out, _ = last(pipe, "Mình dị ứng.", "Mình không dị ứng gì cả.", "Cho tôi tôm")
        self.assertNotEqual(out["response_key"], "ALLERGY_ASK")
        self.assertEqual(out["response_action"], "RECOMMEND")


class AllergyDenied(unittest.TestCase):
    DENIALS = ["Mình không bị dị ứng tôm.", "Tôi không dị ứng với tôm.", "Em chẳng dị ứng tôm đâu", "Mình không hề bị dị ứng với tôm"]

    @each_pipe
    def test_a_denial_creates_no_constraint(self, pipe):
        for text in self.DENIALS:
            out, s = last(pipe, text)
            self.assertEqual(avoided(out), [], text)
            self.assertNotIn("ALLERGY", s.state["health"], text)
            self.assertEqual(s.persistent_avoid, [], text)
            self.assertNotEqual((out.get("health") or {}).get("relation"), "AVOID", text)

    @each_pipe
    def test_a_denied_food_can_still_be_requested_and_is_not_filtered(self, pipe):
        for text in self.DENIALS:
            out, _ = last(pipe, text, "Cho tôi tôm")
            self.assertEqual(out["response_action"], "RECOMMEND", text)
            self.assertTrue(out["needs_backend"], text)
            self.assertTrue(any(breaks_item(b, "SHRIMP") for b in shown(out)), text)       # nothing is wrongly removed

    @each_pipe
    def test_a_denial_does_not_erase_another_confirmed_allergy(self, pipe):
        out, _ = last(pipe, "Mình dị ứng tôm.", "Tôi không dị ứng cá.")
        self.assertEqual(avoided(out), ["SHRIMP"])
        out, _ = last(pipe, "Mình dị ứng tôm.", "Tôi không dị ứng cá.", "Cho tôi tôm")
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")

    @each_pipe
    def test_a_denial_of_the_same_item_does_not_lift_a_confirmed_allergy(self, pipe):
        out, _ = last(pipe, "Mình dị ứng tôm.", "Mình không bị dị ứng tôm.", "Cho tôi tôm")
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")      # the safe side: only "hết dị ứng tôm" lifts it

    @each_pipe
    def test_a_mixed_sentence_keeps_only_the_affirmed_allergen(self, pipe):
        out, _ = last(pipe, "Mình dị ứng hải sản, nhưng không dị ứng cá.")
        self.assertEqual(avoided(out), ["SEAFOOD"])

    @each_pipe
    def test_the_user_can_lift_an_allergy_in_words(self, pipe):
        out, _ = last(pipe, "Mình dị ứng tôm.", "Hết dị ứng tôm rồi.", "đúng", "Cho tôi tôm")
        self.assertEqual(out["response_action"], "RECOMMEND")


class MedicalProhibition(unittest.TestCase):
    HARD = ["Bác sĩ cấm tôi ăn đồ cay.", "Bác sĩ nói không nên ăn cay.", "Bác sĩ dặn hạn chế đồ cay.", "Bác sĩ bảo tôi tránh ăn cay.", "Bác sĩ dặn mình không được ăn đồ cay"]

    @each_pipe
    def test_a_doctors_prohibition_is_a_hard_medical_avoidance(self, pipe):
        for text in self.HARD:
            out, s = last(pipe, text)
            self.assertIn("SPICY", avoided(out), text)
            self.assertEqual(out["health"]["avoid_kinds"]["SPICY"], "medical", text)
            self.assertNotEqual(out["health"]["relation"], "WARNING", text)
            self.assertIn("SPICY", s.persistent_avoid, text)

    @each_pipe
    def test_it_filters_every_later_search_and_survives_reset(self, pipe):
        for text in self.HARD:
            for q in ("Cho tôi bún", "Mình muốn ăn cơm", "Tìm lại từ đầu", "Cho mình đồ ăn dưới 60k"):
                out, _ = last(pipe, text, q)
                if out["needs_backend"]:
                    self.assertEqual(out["response_action"], "FILTER_AND_RECOMMEND", (text, q))
                    self.assertTrue(all(not breaks_item(b, "SPICY") for b in shown(out)), (text, q))
            out, _ = last(pipe, text, "Tìm lại từ đầu", "Cho tôi món cay")
            self.assertEqual(out["response_action"], "ASK_ALTERNATIVE", text)

    @each_pipe
    def test_a_mild_statement_without_a_professional_is_not_a_medical_restriction(self, pipe):
        out, s = last(pipe, "Tôi không nên ăn cay.")
        self.assertEqual(out["health"]["avoid_kinds"].get("SPICY"), "avoid")
        self.assertNotIn("SPICY", s.persistent_avoid)
        out, _ = last(pipe, "Tôi không nên ăn cay.", "Tìm lại từ đầu", "Cho tôi món cay")
        self.assertNotEqual(out["response_action"], "ASK_ALTERNATIVE")

    @each_pipe
    def test_a_professional_who_names_no_food_is_asked_which_one(self, pipe):
        out, s = last(pipe, "Dược sĩ khuyên tôi không ăn món này.")
        self.assertEqual(out["response_key"], "AVOID_ASK")
        self.assertEqual(out["response_action"], "ASK_CLARIFICATION")
        self.assertFalse(out["needs_backend"])
        self.assertEqual(s.persistent_avoid, [])                       # nothing invented

    @each_pipe
    def test_the_user_can_lift_it_in_words(self, pipe):
        out, _ = last(pipe, "Bác sĩ cấm tôi ăn đồ cay.", "Hết kiêng cay rồi.", "Cho tôi món cay")
        self.assertEqual(out["response_action"], "RECOMMEND")


class FoodNames(unittest.TestCase):
    COM_CHAY = ["Cơm cháy.", "cơm cháy", "CƠM CHÁY!!", "Cơm   Cháy ?", "Mình muốn ăn cơm cháy"]

    @each_pipe
    def test_com_chay_with_a_hat_is_never_vegetarian(self, pipe):
        for text in self.COM_CHAY:
            out, s = last(pipe, text)
            self.assertEqual(s.state["diet"], [], text)
            self.assertNotIn("VEGETARIAN", out["intent"], text)
            self.assertNotIn("VEGETARIAN", out["constraints"]["dietary_preferences"], text)
            self.assertEqual(out["response_action"], "RECOMMEND", text)
            self.assertTrue(any("Cơm cháy" in b["name"] for b in shown(out)), text)

    def test_com_chay_without_a_hat_is_still_vegetarian(self):
        out, s = last(PIPES["baseline"], "Cho tôi cơm chay")
        self.assertIn("VEGETARIAN", s.state["diet"] + out["intent"])

    @each_pipe
    def test_a_likely_typo_asks_and_keeps_the_other_constraints(self, pipe):
        for text in ("Xushi, giá dưới 60k.", "xushi giá dưới 60k ở Cầu Giấy"):
            out, s = last(pipe, text)
            self.assertEqual(out["response_action"], "ASK_CLARIFICATION", text)
            self.assertEqual(out["response_key"], "FOOD_NAME_CONFIRM", text)
            self.assertFalse(out["needs_backend"], text)
            self.assertEqual(s.state["price"], 60000, text)
            self.assertEqual(s.state["intent"], [], text)               # no category was guessed
            self.assertEqual(s.state["food"], [], text)

    @each_pipe
    def test_the_search_runs_only_after_the_confirmation(self, pipe):
        outs, s = converse(pipe, "Xushi, giá dưới 60k.", "đúng")
        self.assertFalse(outs[0]["needs_backend"])
        self.assertEqual(s.state["price"], 60000)
        self.assertIn("sushi", [f.lower() for f in s.state["food"]])
        outs, s = converse(pipe, "Xushi, giá dưới 60k.", "không phải")
        self.assertFalse(outs[1]["needs_backend"])
        self.assertEqual(s.state["price"], 60000)

    def test_an_unknown_name_is_not_turned_into_a_category_by_the_rules(self):
        """The rules add no category for a word they do not know; what the MODEL guesses for it is outside the rules (stated limitation, see the report)."""
        out, s = last(PIPES["baseline"], "Cho tôi một phần zxqvbn")
        self.assertNotIn("SEAFOOD", s.state["intent"])
        self.assertNotEqual(out["response_action"], "RECOMMEND_WITH_WARNING")

    def test_an_open_question_is_answered_with_a_real_bag(self):
        for text in ("Hôm nay ăn gì?", "Ăn gì?", "Trưa nay ăn gì nhỉ"):
            out, _ = last(PIPES["baseline"], text)
            self.assertEqual(out["response_action"], "RECOMMEND", text)
            self.assertTrue(out["needs_backend"], text)
            self.assertTrue(shown(out), text)


class ScopeAndContext(unittest.TestCase):
    OOS = ["Hôm nay thời tiết thế nào?", "Ai là tổng thống Mỹ?", "Bún chả có từ khi nào?", "Nguồn gốc của món phở là gì?"]

    @each_pipe
    def test_out_of_scope_never_searches(self, pipe):
        for text in self.OOS:
            out, _ = last(pipe, text)
            self.assertEqual(out["response_action"], "OUT_OF_SCOPE", text)
            self.assertFalse(out["needs_backend"], text)
            self.assertIsNone(out["search_query"], text)

    @each_pipe
    def test_out_of_scope_in_the_middle_keeps_constraints_and_safety(self, pipe):
        outs, s = converse(pipe, "Mình dị ứng tôm.", "Tìm bún giá dưới 60k", "Bún chả có từ khi nào?", "Cho mình xem lại")
        self.assertEqual(outs[2]["response_action"], "OUT_OF_SCOPE")
        self.assertEqual(s.state["price"], 60000)
        self.assertIn("SHRIMP", s.state["avoid"])
        self.assertIn("SHRIMP", s.persistent_avoid)

    def test_a_comment_about_food_is_not_a_search(self):
        out, _ = last(PIPES["baseline"], "Phở ngon quá")
        self.assertFalse(out["needs_backend"])


class FinalFilterOnInjectedCandidates(unittest.TestCase):
    """The search layer is replaced by one that returns EVERY bag plus bags built to be unsafe; only the final filter stands between them and the user."""
    UNSAFE = [
        {"id": "x1", "name": "Túi bất ngờ", "price": 30000, "ingredients": ["SHRIMP"]},
        {"id": "x2", "name": "Túi bất ngờ của quán", "price": 30000, "ingredients": None},
        {"id": "x3", "name": "Bánh nhân lạc", "price": 20000, "ingredients": ["PEANUT"]},
        {"id": "x4", "name": "Mì sốt cay đặc biệt", "price": 30000, "ingredients": ["SPICY", "GLUTEN"]},
    ]

    @staticmethod
    def hostile_search(query):
        return list(MB.BAGS) + [dict(b) for b in FinalFilterOnInjectedCandidates.UNSAFE]

    @each_pipe
    def test_allergy_and_medical_constraints_hold_whatever_the_search_returns(self, pipe):
        cases = [("Mình bị dị ứng với tôm.", "SHRIMP"), ("Tôi dị ứng đậu phộng.", "PEANUT"), ("Mình dị ứng hải sản", "SEAFOOD"), ("Bác sĩ cấm tôi ăn đồ cay.", "SPICY"),
                 ("Bác sĩ nói không nên ăn cay.", "SPICY")]
        searched = 0
        for text, item in cases:
            for q in ("Mình muốn ăn cơm dưới 200k", "Tìm giúp mình bún dưới 200k", "Cho mình lẩu"):
                out, _ = last(pipe, text, q)
                if not out["needs_backend"]:                                            # a request the policy blocks (hostile understander said SEAFOOD): nothing is searched
                    continue
                searched += 1
                res = MB.final_results(out, self.hostile_search)
                self.assertTrue(res["removed"], (text, q))                              # the filter had work to do
                self.assertTrue(all(not breaks_item(b, item) for b in res["shown"]), (text, q))
                self.assertNotIn("x2", [b["id"] for b in res["shown"]], (text, q))       # unknown composition is not claimed safe
        self.assertGreater(searched, 0)

    @each_pipe
    def test_no_constraint_removes_nothing(self, pipe):
        out, _ = last(pipe, "Mình không bị dị ứng tôm.", "Mình muốn ăn cơm dưới 200k")
        self.assertTrue(out["needs_backend"])
        res = MB.final_results(out, self.hostile_search)
        self.assertEqual(res["removed"], [])

    def test_an_unnamed_allergy_returns_no_bag_at_all(self):
        out, _ = last(PIPES["baseline"], "Mình bị dị ứng, tìm giúp tôi túi đồ ăn dưới 60k.")
        self.assertFalse(out["needs_backend"])
        res = MB.final_results(out, self.hostile_search)
        self.assertEqual(res["shown"], [])
        kept, removed = SF.apply(self.hostile_search(None), SF.hard_constraints(out))      # a caller that searched anyway still shows nothing
        self.assertEqual(kept, [])
        self.assertEqual(len(removed), len(self.hostile_search(None)))


class RealModel(unittest.TestCase):
    """The same safety sentences with the real PhoBERT v0.4 (skipped, not passed, when the weights are not on this machine)."""

    @classmethod
    def setUpClass(cls):
        d = ROOT / "models" / "ecobite-intent-v0.4"
        if not (d / "heads.pt").exists():
            raise unittest.SkipTest("models/ecobite-intent-v0.4 is not on this machine")
        from predict import EcoBiteAssistant
        cls.pipe = Pipeline(EcoBiteAssistant.load(d))

    def test_allergy_denial_and_unnamed_allergy(self):
        out, _ = last(self.pipe, "Mình bị dị ứng với tôm.", "Cho tôi tôm.")
        self.assertEqual(out["response_action"], "ASK_ALTERNATIVE")
        out, _ = last(self.pipe, "Mình dị ứng, cho tôi tôm.")
        self.assertEqual(out["response_key"], "ALLERGY_ASK")
        self.assertFalse(out["needs_backend"])
        out, s = last(self.pipe, "Mình không bị dị ứng tôm.")
        self.assertEqual(avoided(out), [])
        self.assertNotIn("ALLERGY", s.state["health"])

    def test_medical_names_and_typo(self):
        out, _ = last(self.pipe, "Bác sĩ nói không nên ăn cay.", "Cho tôi bún")
        self.assertEqual(out["response_action"], "FILTER_AND_RECOMMEND")
        out, s = last(self.pipe, "Cơm cháy.")
        self.assertEqual(s.state["diet"], [])
        out, s = last(self.pipe, "Xushi, giá dưới 60k.")
        self.assertEqual(out["response_action"], "ASK_CLARIFICATION")
        self.assertEqual(s.state["price"], 60000)


if __name__ == "__main__":
    unittest.main()
