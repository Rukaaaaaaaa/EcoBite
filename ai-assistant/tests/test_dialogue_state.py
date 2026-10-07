"""Tests for the dialogue state, the ask-or-search rule and the conversation replay (the "context" part of v0.2).

Run from ai-assistant/:   python -m unittest discover -s tests -v
No model is involved: this tests the dataset contract (what must be remembered / asked after every turn), not a classifier.
"""

import copy
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from common.conversation import parse_conversations, replay  # noqa: E402
from common.dialogue_state import apply_ops, canonical, new_state, next_action, parse_ops, parse_spec, state_to_spec  # noqa: E402

SRC = ROOT / "dataset" / "raw" / "source"


def conv(cid: str) -> dict:
    for f in sorted(SRC.glob("v02_conv_*.txt")):
        for c in parse_conversations(f):
            if c["id"] == cid:
                return c
    raise KeyError(cid)


def states(cid: str) -> list[dict]:
    turns, errs = replay(conv(cid))
    assert errs == [], errs
    return [t.get("state_after") for t in turns]


class Reducer(unittest.TestCase):
    def test_add_remove_scalar_reset(self):
        s = apply_ops(new_state(), parse_ops("+intent:SPICY,+avoid:OILY,price:50000,loc:Cầu Giấy"))
        self.assertEqual(state_to_spec(s), "intent=SPICY;avoid=OILY;price=50000;loc=Cầu Giấy")
        s = apply_ops(s, ["-intent:SPICY", "price:-"])
        self.assertEqual(state_to_spec(s), "avoid=OILY;loc=Cầu Giấy")
        self.assertEqual(state_to_spec(apply_ops(s, ["reset"])), "")

    def test_ops_are_applied_in_order_and_do_not_mutate_the_input(self):
        base = apply_ops(new_state(), ["+intent:SPICY"])
        snapshot = copy.deepcopy(base)
        out = apply_ops(base, ["reset", "+intent:DRINK"])
        self.assertEqual(base, snapshot)
        self.assertEqual(out["intent"], ["DRINK"])

    def test_errors_are_loud(self):
        for bad in (["-intent:SPICY"], ["+intent:NOT_A_LABEL"], ["intent:SPICY"], ["price:abc"], ["loc:Mars"], ["+unknown:x"], ["nearby:maybe"]):
            with self.subTest(op=bad):
                with self.assertRaises(ValueError):
                    apply_ops(new_state(), bad)

    def test_spec_round_trip(self):
        spec = "intent=NOODLES,SPICY;avoid=OILY;price=50000;loc=Đống Đa;nearby=true"
        self.assertEqual(canonical(parse_spec(spec)), canonical(parse_spec(state_to_spec(parse_spec(spec)))))


class AskOrSearch(unittest.TestCase):
    def check(self, ops, want):
        self.assertEqual(next_action(apply_ops(new_state(), ops)), want)

    def test_nothing_known_asks_for_everything(self):
        self.check([], ("Q", "ompl"))

    def test_specific_preference_is_enough_to_search(self):
        for op in ("+intent:SPICY", "+intent:VEGETARIAN,+diet:VEGETARIAN", "+intent:SURPRISE_ME", "+food:haggis"):
            self.check(parse_ops(op), ("R", ""))

    def test_vague_modifier_needs_two_more_slots(self):
        self.check(["+intent:LIGHT_MEAL"], ("Q", "mpl"))
        self.check(["+intent:LIGHT_MEAL", "+meal:DINNER"], ("Q", "pl"))
        self.check(["+intent:LIGHT_MEAL", "+meal:DINNER", "price:50000"], ("R", ""))

    def test_constraints_without_a_preference_still_ask_for_the_preference(self):
        self.check(["price:50000", "loc:Cầu Giấy"], ("Q", "om"))
        self.check(["+meal:DINNER", "price:50000", "+avoid:MEAT", "loc:Cầu Giấy"], ("Q", "o"))

    def test_nearby_and_budget_fill_slots(self):
        self.check(["nearby:true"], ("Q", "omp"))
        self.check(["+intent:BUDGET"], ("Q", "ml"))


class UserScenarios(unittest.TestCase):
    """The scenarios written in the product brief, replayed turn by turn."""

    def test_light_meal_accumulates_and_nothing_is_forgotten(self):  # v001
        st = states("v001")
        self.assertEqual([state_to_spec(s) for s in st], [
            "intent=LIGHT_MEAL", "intent=LIGHT_MEAL;meal=DINNER", "intent=LIGHT_MEAL;meal=DINNER;price=50000",
            "intent=LIGHT_MEAL;meal=DINNER;price=50000;loc=Cầu Giấy"])

    def test_spicy_keeps_every_earlier_constraint(self):  # v002
        final = states("v002")[-1]
        self.assertEqual((final["intent"], final["avoid"], final["price"], final["loc"]), (["SPICY"], ["OILY"], 50000, "Cầu Giấy"))

    def test_taking_back_a_request_removes_it(self):  # v101: "À thôi, hôm nay không ăn cay nữa."
        st = states("v101")
        self.assertEqual(st[0]["intent"], ["SPICY"])
        self.assertEqual(st[1]["intent"], [])
        self.assertNotIn("SPICY", st[1]["avoid"])  # dropping the wish is not the same as avoiding spice

    def test_price_location_diet_meal_changes(self):
        self.assertEqual(states("v102")[-1]["price"], 40000)
        self.assertEqual(states("v103")[-1]["loc"], "Đống Đa")
        self.assertEqual(states("v105")[-1]["diet"], [])
        self.assertEqual(states("v106")[-1]["diet"], ["VEGETARIAN"])
        self.assertEqual(states("v107")[-1]["meal"], ["BREAKFAST"])

    def test_reset_forgets_the_old_topic(self):  # v401
        st = states("v401")
        self.assertEqual(st[1]["price"], 50000)
        self.assertEqual((st[2]["intent"], st[2]["price"]), ([], None))
        self.assertEqual(st[-1]["intent"], ["BREAD_SNACK"])
        self.assertIsNone(st[-1]["price"])

    def test_references_depend_on_history(self):
        turns, _ = replay(conv("v201"))
        self.assertEqual([t["action_code"] for t in turns], ["R", "X:select", "X:ask", "X:ask"])
        self.assertEqual(turns[1]["state_after"]["focus"], "2")
        self.assertEqual(states("v202")[-1]["pprice"], "cheaper")
        self.assertEqual(states("v203")[-1]["excl"], ["last"])

    def test_dangling_reference_is_a_question_not_a_guess(self):  # v204, v212, v216
        for cid in ("v204", "v212", "v216"):
            turns, errs = replay(conv(cid))
            self.assertEqual(errs, [])
            self.assertEqual(turns[0]["action_code"], "Q:r")

    def test_ambiguous_start_asks_for_everything(self):  # v003
        turns, _ = replay(conv("v003"))
        self.assertEqual(turns[0]["action_code"], "Q:ompl")

    def test_health_context_and_preference_coexist(self):  # v012 / v320
        final = states("v012")[-1]
        self.assertEqual((final["intent"], final["health"]), (["SPICY"], ["STOMACH_SENSITIVITY"]))

    def test_out_of_scope_then_back_to_food(self):  # v404 / v403 / v405
        turns, _ = replay(conv("v404"))
        self.assertEqual([t["action_code"] for t in turns], ["O1", "Q:oml", "R"])
        self.assertEqual(states("v403")[-1]["intent"], ["VEGETARIAN"])  # the food context survives the off-topic message
        self.assertEqual([t["action_code"] for t in replay(conv("v405"))[0]], ["O1", "O2", "R"])

    def test_repeated_out_of_scope_levels(self):
        self.assertEqual([t["action_code"] for t in replay(conv("v407"))[0]], ["O1", "O2", "O3", "O3", "O3"])
        self.assertEqual([t["action_code"] for t in replay(conv("v408"))[0]], ["O1", "O2", "O3"])

    def test_no_match_never_pretends_results_exist(self):  # v213
        turns, _ = replay(conv("v213"))
        self.assertEqual([t["action_code"] for t in turns], ["N", "Q:r", "R"])


class ReplayCatchesAuthoringMistakes(unittest.TestCase):
    """Mutation tests: the replay must reject wrong data, otherwise a green validator means nothing."""

    def mutate(self, cid, fn):
        c = copy.deepcopy(conv(cid))
        fn(c)
        return replay(c)[1]

    def test_wrong_final_state(self):
        self.assertTrue(self.mutate("v002", lambda c: c.update(final="intent=SPICY;price=50000")))

    def test_wrong_ops(self):
        self.assertTrue(self.mutate("v001", lambda c: c["turns"][2].update(u="price:60000")))

    def test_wrong_expected_action(self):
        self.assertTrue(self.mutate("v001", lambda c: c["turns"][0].update(a="R")))

    def test_ask_letters_must_match_the_rule(self):
        self.assertTrue(self.mutate("v001", lambda c: c["turns"][0].update(a="Q:pl")))

    def test_reference_without_results(self):
        self.assertTrue(self.mutate("v204", lambda c: c["turns"][0].update(a="X:select")))

    def test_dangling_marker_with_results_present(self):
        self.assertTrue(self.mutate("v201", lambda c: c["turns"][1].update(a="Q:r")))

    def test_wrong_policy_level(self):
        self.assertTrue(self.mutate("v407", lambda c: c["turns"][1].update(a="O1")))

    def test_out_of_scope_turn_cannot_change_the_state(self):
        self.assertTrue(self.mutate("v404", lambda c: c["turns"][0].update(u="+intent:SPICY")))

    def test_removing_something_that_is_not_there(self):
        self.assertTrue(self.mutate("v001", lambda c: c["turns"][1].update(u="-meal:LUNCH")))

    def test_turn_count_bounds(self):
        self.assertTrue(self.mutate("v001", lambda c: c["turns"].pop()))


if __name__ == "__main__":
    unittest.main()
