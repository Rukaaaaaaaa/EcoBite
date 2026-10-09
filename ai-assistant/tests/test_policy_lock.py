"""Locked product policy (2026-10-08) that the first retraining relies on. Keyword baseline only; no model, no blind data.

    python -m unittest tests.test_policy_lock
"""

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

import food_names as FN  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from common import health as H  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402

P = Pipeline(KeywordBaseline())


def say(*msgs, s=None):
    s = s or Session()
    out = None
    for m in msgs:
        out = P.process(m, s)
    return out, s


class OpenEnded(unittest.TestCase):          # policy 17
    def test_what_to_eat_is_answered_with_a_recommendation(self):
        for m in ("Hôm nay ăn gì?", "Tôi không biết ăn gì", "ăn gì đây", "nay ăn j", "Tối nay ăn gì?", "Gợi ý cho tôi một món bất kỳ"):
            o, _ = say(m)
            self.assertEqual((o["response_type"], o["response_action"]), ("FOOD_MATCH", "RECOMMEND"), m)

    def test_a_preference_inside_the_question_is_not_open_ended(self):
        self.assertFalse(FN.open_request("Tôi muốn ăn gì đó nhẹ"))
        self.assertFalse(FN.open_request("ăn gì cay cay nhé"))
        self.assertFalse(FN.open_request("Tôi muốn ăn phở"))

    def test_constraints_around_the_question_are_kept(self):
        o, _ = say("Hôm nay ăn gì dưới 50k ở Cầu Giấy?")
        self.assertEqual((o["state"]["price"], o["state"]["loc"], o["state"]["intent"]), (50000, "Cầu Giấy", ["SURPRISE_ME"]))


class DietPersistence(unittest.TestCase):    # policies 9, 14, 15
    def test_a_diet_statement_survives_reset_and_filters_the_next_request(self):
        o, s = say("Tôi ăn chay, cho tôi cơm", "Tìm lại từ đầu.")
        self.assertEqual((o["context_operation"], o["state"]["diet"], o["state"]["intent"]), ("RESET", ["VEGETARIAN"], []))
        o = P.process("cho tôi gà", s)
        self.assertEqual((o["health"]["relation"], o["response_action"]), ("CONFLICT", "ASK_CLARIFICATION"))

    def test_a_vegetarian_request_is_a_current_constraint_only(self):
        o, s = say("Tôi muốn ăn món chay", "Tìm lại từ đầu.")
        self.assertEqual(o["state"]["diet"], [])
        self.assertEqual(P.process("cho tôi gà", s)["health"]["relation"], "NONE")

    def test_vegan_and_halal_statements_persist(self):
        for m, d in (("Mình ăn thuần chay, cho mình cơm", "VEGAN"), ("Mình theo halal, cho mình cơm", "HALAL")):
            o, _ = say(m, "Quên hết yêu cầu lúc nãy đi.")
            self.assertEqual(o["state"]["diet"], [d], m)

    def test_a_lifted_diet_is_gone_after_reset(self):
        o, _ = say("Tôi ăn chay, cho tôi cơm", "Mình không ăn chay nữa", "Tìm lại từ đầu.")
        self.assertEqual(o["state"]["diet"], [])

    def test_persistent_diets_travel_in_the_stateless_context(self):
        _, s = say("Tôi ăn chay, cho tôi cơm")
        self.assertEqual(Session.from_dict(s.to_dict()).persistent_diets, ["VEGETARIAN"])


class ConflictTexts(unittest.TestCase):      # policies 11, 12, 13
    def test_allergy_conflict_uses_the_approved_sentence_and_an_alternative(self):
        o, _ = say("Tôi thích ăn tôm nhưng tôi bị dị ứng tôm")
        self.assertEqual(o["response_action"], "ASK_ALTERNATIVE")
        self.assertEqual(o["response_text"], "Mình hiểu bạn thích tôm, nhưng bạn cho biết mình bị dị ứng tôm. Vì lý do an toàn, mình sẽ không gợi ý các món có tôm. Mình có thể tìm lựa chọn khác cho bạn nhé?")
        self.assertEqual(o["state"]["avoid"], ["SHRIMP"])

    def test_diet_conflict_uses_the_approved_sentence_and_a_clarification(self):
        o, _ = say("Tôi ăn chay nhưng muốn tìm gà")
        self.assertEqual(o["response_action"], "ASK_CLARIFICATION")
        self.assertEqual(o["response_text"], "Mình thấy bạn đang muốn ăn gà, nhưng bạn cũng cho biết mình ăn chay. Bạn muốn mình ưu tiên món chay hay thay đổi yêu cầu này?")

    def test_an_allergy_conflict_on_a_later_turn_is_still_an_alternative(self):
        o, _ = say("Tôi dị ứng tôm", "Tìm lại từ đầu.", "cho tôi tôm")
        self.assertEqual((o["health"]["relation"], o["response_action"]), ("CONFLICT", "ASK_ALTERNATIVE"))
        self.assertIn("dị ứng tôm", o["response_text"])

    def test_generic_text_remains_for_a_plain_avoidance(self):
        self.assertIn("giữ yêu cầu tránh", H.render_conflict(["BEEF"], ["BEEF"], {"BEEF": "avoid"}))


if __name__ == "__main__":
    unittest.main()
