"""Integration-readiness tests (v1.0, second step): the decisions A-E of the integration brief, run through the whole chain, plus the fail-safe behaviour of the service entry
point. Everything here uses MOCK data (inference/mock_bags.py and synthetic bags): it proves the logic, it does not prove anything about a real database.

    python -m unittest discover -s tests -p test_v1_integration.py

Each safety group runs with the keyword baseline and two hostile understanders (wrong intent for every message).
"""

import sys
import time
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "tests"):
    sys.path.insert(0, str(p))

import mock_bags as MB  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from common import safety_filter as SF  # noqa: E402
from pipeline import Pipeline, Session, run_stateless, run_stateless_safe  # noqa: E402
from test_p0_safety import PIPES, converse, each_pipe  # noqa: E402


def last(pipe, *msgs):
    outs, s = converse(pipe, *msgs)
    return outs[-1], s


def broken(bag):
    return any(SF.breaks(t, "PEANUT") for t in SF.item_tags(bag))


class A_UnknownAllergen(unittest.TestCase):
    ASK = "Mình bị dị ứng, tìm túi đồ ăn dưới 60k ở Cầu Giấy."

    def test_1_the_question_keeps_price_and_place_and_names_them(self):
        pipe = PIPES["baseline"]
        out, s = last(pipe, self.ASK)
        self.assertEqual(out["response_text"], "Bạn dị ứng với món ăn hoặc nguyên liệu nào vậy? Mình sẽ giữ điều kiện dưới 60k và khu vực Cầu Giấy trong lúc chờ bạn xác nhận nhé.")
        self.assertEqual((s.state["price"], s.state["loc"]), (60000, "Cầu Giấy"))
        self.assertIn("ALLERGY", s.state["health"])                       # unresolved allergy
        self.assertEqual(out["clarification"]["reason"], "ALLERGEN_UNNAMED")   # pending clarification: allergen
        self.assertEqual(out["audit_events"], [])                          # nothing was recorded as an allergy yet

    @each_pipe
    def test_3_no_bag_is_returned_while_the_allergen_is_unknown(self, pipe):
        out, _ = last(pipe, self.ASK)
        self.assertFalse(out["needs_backend"])
        self.assertIsNone(out["search_query"])
        self.assertEqual(MB.final_results(out)["shown"], [])
        out, _ = last(pipe, self.ASK, "Thôi tìm lại từ đầu", "Cho tôi một túi bún")           # a reset or a new request does not dodge the question
        self.assertFalse(out["needs_backend"])
        self.assertEqual(out["response_key"], "ALLERGY_ASK")

    def test_2_the_answer_records_the_allergy_keeps_the_conditions_and_searches(self):
        pipe = PIPES["baseline"]
        outs, s = converse(pipe, self.ASK, "Tôm.")
        out = outs[1]
        self.assertEqual(out["audit_events"], [{"type": "ALLERGY_ADDED", "item": "SHRIMP", "turn": 2}])
        self.assertEqual((s.state["price"], s.state["loc"]), (60000, "Cầu Giấy"))
        self.assertEqual(s.persistent_kinds, {"SHRIMP": "allergy"})
        self.assertTrue(out["needs_backend"])
        self.assertEqual(out["search_query"]["price"], 60000)
        self.assertEqual(out["search_query"]["loc"], "Cầu Giấy")
        res = MB.final_results(out, lambda q: list(MB.BAGS) + [{"id": "x", "name": "Túi bất ngờ", "price": 30000, "ingredients": ["SHRIMP"]}])
        self.assertTrue(res["shown"])
        self.assertTrue(all("SHRIMP" not in SF.item_tags(b) and "SEAFOOD" not in SF.item_tags(b) for b in res["shown"]))

    @each_pipe
    def test_the_distinction_allergy_preference_denial(self, pipe):
        a, sa = last(pipe, "Tôi bị dị ứng tôm.")
        b, sb = last(pipe, "Tôi không thích tôm.")
        c, sc = last(pipe, "Tôi không bị dị ứng tôm.")
        self.assertEqual(sa.persistent_kinds, {"SHRIMP": "allergy"})
        self.assertEqual(sb.persistent_kinds, {})                           # a preference is not a saved restriction
        self.assertEqual(sb.persistent_avoid, [])
        self.assertEqual(sc.persistent_kinds, {})
        self.assertNotIn("ALLERGY", sc.state["health"])


class B_ResetAndProfile(unittest.TestCase):
    @each_pipe
    def test_6_reset_clears_the_search_but_keeps_a_confirmed_allergy(self, pipe):
        out, s = last(pipe, "Tôi bị dị ứng đậu phộng.", "Tìm bún dưới 50k ở Đống Đa", "RESET. Tìm cơm gà.")
        self.assertIsNone(s.state["price"])
        self.assertIsNone(s.state["loc"])
        self.assertIn("PEANUT", s.state["avoid"])
        self.assertEqual(s.persistent_kinds, {"PEANUT": "allergy"})
        self.assertIn("PEANUT", out["search_query"]["avoid"] if out["needs_backend"] else ["PEANUT"])

    @each_pipe
    def test_7_reset_keeps_an_explicit_medical_restriction(self, pipe):
        out, s = last(pipe, "Bác sĩ cấm tôi ăn đồ cay.", "Tìm lại từ đầu", "Cho tôi bún")
        self.assertEqual(s.persistent_kinds, {"SPICY": "medical"})
        self.assertEqual(out["health"]["avoid_kinds"]["SPICY"], "medical")       # still medical on a later turn, not weakened to a preference
        self.assertEqual(out["response_action"], "FILTER_AND_RECOMMEND")

    @each_pipe
    def test_8_reset_clears_an_ordinary_temporary_preference(self, pipe):
        for said in ("Hôm nay tôi không muốn ăn đồ cay.", "Tôi thường không thích đồ cay."):
            out, s = last(pipe, said, "Tìm lại từ đầu", "Cho tôi bún")
            self.assertNotIn("SPICY", s.state["avoid"], said)
            self.assertEqual(s.persistent_kinds, {}, said)
            self.assertEqual(out["response_action"], "RECOMMEND", said)

    @each_pipe
    def test_9_ambiguous_medical_advice_asks_and_invents_nothing(self, pipe):
        for said in ("Bác sĩ khuyên tôi nên hạn chế ăn một số món.", "Dược sĩ khuyên tôi không ăn món này."):
            out, s = last(pipe, "Tôi bị dị ứng tôm.", said)
            self.assertEqual(out["response_key"], "AVOID_ASK", said)
            self.assertFalse(out["needs_backend"], said)
            self.assertEqual(s.persistent_kinds, {"SHRIMP": "allergy"}, said)     # nothing new, nothing lost
            self.assertEqual(sorted(s.state["avoid"]), ["SHRIMP"], said)

    @each_pipe
    def test_a_negated_allergy_does_not_erase_a_different_confirmed_one(self, pipe):
        out, s = last(pipe, "Tôi dị ứng đậu phộng.", "Mình không bị dị ứng tôm.")
        self.assertEqual(s.persistent_kinds, {"PEANUT": "allergy"})
        self.assertEqual(out["audit_events"], [])
        out, s = last(pipe, "Mình dị ứng hải sản, nhưng không dị ứng cá.")
        self.assertEqual(s.persistent_kinds, {"SEAFOOD": "allergy"})

    @each_pipe
    def test_removing_a_saved_allergy_needs_an_explicit_confirmation_and_is_audited(self, pipe):
        for said in ("Tôi không còn dị ứng đậu phộng.", "Hết dị ứng đậu phộng rồi", "Mình không dị ứng gì cả"):
            outs, s = converse(pipe, "Tôi bị dị ứng đậu phộng.", said)
            self.assertEqual(outs[1]["response_key"], "ALLERGY_LIFT_CONFIRM", said)
            self.assertEqual(s.persistent_kinds, {"PEANUT": "allergy"}, said)                       # nothing changed yet
            self.assertEqual(outs[1]["audit_events"], [{"type": "ALLERGY_REMOVAL_REQUESTED", "item": "PEANUT", "turn": 2}], said)
            self.assertIn("PEANUT", s.state["avoid"], said)
            out_no, s_no = last(pipe, "Tôi bị dị ứng đậu phộng.", said, "không", "Cho tôi chè đậu phộng")
            self.assertEqual(out_no["response_action"], "ASK_ALTERNATIVE", said)                       # declined: still protected
            outs, s = converse(pipe, "Tôi bị dị ứng đậu phộng.", said, "đúng")
            self.assertEqual(outs[2]["response_key"], "ALLERGY_LIFTED", said)
            self.assertEqual(outs[2]["audit_events"], [{"type": "ALLERGY_REMOVED", "item": "PEANUT", "turn": 3}], said)
            self.assertEqual((s.persistent_kinds, s.state["avoid"], s.state["health"]), ({}, [], []), said)

    @each_pipe
    def test_an_unrelated_answer_to_the_confirmation_keeps_the_allergy(self, pipe):
        out, s = last(pipe, "Tôi bị dị ứng đậu phộng.", "Tôi không còn dị ứng đậu phộng.", "Hôm nay thời tiết thế nào?", "đúng")
        self.assertIn("PEANUT", s.state["avoid"])                                  # the pending question was dropped by the unrelated turn
        self.assertEqual(s.persistent_kinds, {"PEANUT": "allergy"})

    def test_a_lift_of_one_allergy_leaves_the_others(self):
        pipe = PIPES["baseline"]
        outs, s = converse(pipe, "Tôi bị dị ứng đậu phộng.", "Tôi dị ứng tôm.", "Hết dị ứng đậu phộng rồi", "đúng")
        self.assertEqual(s.persistent_kinds, {"SHRIMP": "allergy"})
        self.assertIn("ALLERGY", s.state["health"])

    def test_a_context_from_before_the_kinds_existed_is_not_weakened(self):
        old = Session().to_dict()
        old["state"]["avoid"], old["state"]["health"], old["persistent_avoid"] = ["PEANUT"], ["ALLERGY"], ["PEANUT"]
        old.pop("persistent_kinds")
        out = run_stateless(PIPES["baseline"], "Hết dị ứng đậu phộng rồi", old)
        self.assertEqual(out["response_key"], "ALLERGY_LIFT_CONFIRM")

    @each_pipe
    def test_13_safety_survives_unrelated_and_out_of_scope_turns(self, pipe):
        out, s = last(pipe, "Tôi bị dị ứng đậu phộng.", "Bác sĩ cấm tôi ăn đồ cay.", "Bún chả có từ khi nào?", "Hôm nay thời tiết thế nào?", "Cảm ơn nhé", "Cho tôi một túi bún")
        self.assertEqual(s.persistent_kinds, {"PEANUT": "allergy", "SPICY": "medical"})
        self.assertTrue({"PEANUT", "SPICY"} <= set(out["health"]["avoid"]))


class C_FinalFilterData(unittest.TestCase):
    CON = {"avoid": ["PEANUT"], "kinds": {"PEANUT": "allergy"}, "diet": [], "block_all": False}

    def test_10_unknown_ingredients_are_removed_for_a_health_restriction(self):
        bag = {"id": "u", "name": "Túi bất ngờ", "ingredients": None}
        kept, removed = SF.apply([bag], self.CON)
        self.assertEqual((kept, len(removed)), ([], 1))
        self.assertTrue(removed[0][1][0].startswith("unverified:"))
        for kind in ("medical", "restriction"):
            kept, _ = SF.apply([bag], {"avoid": ["SPICY"], "kinds": {"SPICY": kind}, "diet": [], "block_all": False})
            self.assertEqual(kept, [], kind)

    def test_11_a_verified_empty_list_is_not_unknown(self):
        bag = {"id": "e", "name": "Túi bất ngờ", "ingredients": []}
        kept, removed = SF.apply([bag], self.CON)
        self.assertEqual([b["id"] for b in kept], ["e"])
        self.assertNotIn("unverified_for", kept[0])
        self.assertEqual(removed, [])
        unknown = {"id": "n", "name": "Túi bất ngờ", "ingredients": None}
        kept, _ = SF.apply([unknown], {"avoid": ["SPICY"], "kinds": {"SPICY": "avoid"}, "diet": [], "block_all": False})
        self.assertEqual(kept[0]["unverified_for"], ["SPICY"])                      # a taste avoidance keeps it but flags it: unknown is never "safe"

    def test_an_ingredient_list_is_never_invented_for_a_missing_field(self):
        bag = {"id": "m", "name": "Túi bất ngờ"}                                       # no `ingredients` key at all = unknown, not []
        kept, removed = SF.apply([bag], self.CON)
        self.assertEqual((kept, len(removed)), ([], 1))

    def test_a_safe_name_does_not_make_a_bag_safe(self):
        bag = {"id": "s", "name": "Cơm gà thập cẩm", "ingredients": None}
        self.assertEqual(SF.apply([bag], self.CON)[0], [])

    @each_pipe
    def test_12_dangerous_candidates_are_removed_whatever_the_intent_says(self, pipe):
        unsafe = [{"id": "d1", "name": "Túi bất ngờ", "price": 20000, "ingredients": ["PEANUT"]}, {"id": "d2", "name": "Túi mù", "price": 20000, "ingredients": None},
                  {"id": "d3", "name": "Chè đậu phộng", "price": 20000, "ingredients": []}]
        out, _ = last(pipe, "Tôi bị dị ứng đậu phộng.", "Mình muốn ăn cơm dưới 200k")
        self.assertTrue(out["needs_backend"])
        res = MB.final_results(out, lambda q: list(MB.BAGS) + unsafe)
        ids = [b["id"] for b in res["shown"]]
        self.assertTrue(ids)
        self.assertFalse({"d1", "d2", "d3"} & set(ids))
        self.assertTrue(all(not broken(b) for b in res["shown"]))


class D_Scope(unittest.TestCase):
    def test_a_question_about_the_ingredients_of_a_bag_is_in_scope_and_answered_by_data(self):
        out, s = last(PIPES["baseline"], "Tôi dị ứng tôm.", "Trong túi bún chả này có những thành phần gì?")
        self.assertEqual(out["response_action"], "PRODUCT_INFO")
        self.assertTrue(out["needs_backend"])
        self.assertIsNone(out["response_text"])                                     # the AI writes no ingredient
        self.assertEqual(out["product_query"]["topic"], "ingredients")
        self.assertIsNone(out["search_query"])
        self.assertEqual(s.persistent_kinds, {"SHRIMP": "allergy"})                  # state untouched

    def test_a_user_statement_about_ingredients_is_not_a_product_question(self):
        out, _ = last(PIPES["baseline"], "Tôi không ăn được nguyên liệu có tôm")
        self.assertNotEqual(out["response_key"], "PRODUCT_DETAIL")

    def test_food_history_is_out_of_scope_and_keeps_the_search(self):
        outs, s = converse(PIPES["baseline"], "Tìm bún dưới 60k", "Bún chả có từ khi nào?")
        self.assertEqual(outs[1]["response_action"], "OUT_OF_SCOPE")
        self.assertEqual(s.state["price"], 60000)

    def test_14_unclear_dish_names_are_confirmed_not_substituted(self):
        for said in ("Xushi, giá dưới 60k.", "Cho tôi xushi giá dưới 60k"):
            out, s = last(PIPES["baseline"], said)
            self.assertEqual(out["response_action"], "ASK_CLARIFICATION", said)
            self.assertEqual(s.state["food"] + s.state["intent"], [], said)
            self.assertEqual(s.state["price"], 60000, said)
        out, s = last(PIPES["baseline"], "Cơm cháy.")
        self.assertEqual(s.state["diet"], [])


class F_BackendShape(unittest.TestCase):
    """The backend's real FoodBag shape (backend/src/domain/types/catalog.ts): `allergens` = six flags (true | false | "maybe") and free-text `contents`; no `ingredients` list.
    Fixtures: hand-written bags of that shape and, when the repository has it, the backend's own seed bags."""

    def bag(self, **flags):
        base = {"peanut": False, "seafood": False, "gluten": False, "dairy": False, "egg": False, "spicy": False}
        base.update(flags)
        return {"id": "b", "name": "Túi cơm trưa", "summary": "Cơm và món mặn", "contents": ["Cơm trắng", "1 món rau"], "allergens": base}

    def con(self, item, kind):
        return {"avoid": [item], "kinds": {item: kind}, "diet": [], "block_all": False}

    def test_flags_decide_for_the_six_tracked_allergens(self):
        self.assertEqual(SF.apply([self.bag()], self.con("PEANUT", "allergy"))[0][0]["id"], "b")             # verified absent
        self.assertEqual(SF.apply([self.bag(peanut=True)], self.con("PEANUT", "allergy"))[0], [])             # present
        self.assertEqual(SF.apply([self.bag(peanut="maybe")], self.con("PEANUT", "allergy"))[0], [])          # "maybe" is not verification
        self.assertEqual(SF.apply([self.bag(seafood="maybe")], self.con("SPICY", "avoid"))[0][0]["id"], "b")   # another allergen's flag does not matter
        kept, _ = SF.apply([self.bag(spicy="maybe")], self.con("SPICY", "avoid"))
        self.assertEqual(kept[0]["unverified_for"], ["SPICY"])                                                # a taste avoidance keeps it, flagged

    def test_a_child_allergen_is_read_through_its_parent_flag(self):
        self.assertEqual(SF.apply([self.bag(seafood=True)], self.con("SHRIMP", "allergy"))[0], [])
        self.assertEqual(SF.apply([self.bag(seafood="maybe")], self.con("FISH", "allergy"))[0], [])
        self.assertEqual(SF.apply([self.bag()], self.con("SHRIMP", "allergy"))[0][0]["id"], "b")

    def test_an_item_no_flag_covers_is_unknown_for_a_strict_kind(self):
        for item in ("SOY", "TREE_NUT", "MEAT", "BEEF"):
            self.assertEqual(SF.apply([self.bag()], self.con(item, "allergy"))[0], [], item)
        self.assertEqual(SF.apply([self.bag()], self.con("MEAT", "avoid"))[0][0]["unverified_for"], ["MEAT"])

    def test_missing_or_malformed_allergens_are_unknown_not_none(self):
        for bad in (None, "x", {}, {"peanut": "no"}, []):
            b = self.bag()
            b["allergens"] = bad
            self.assertEqual(SF.apply([b], self.con("PEANUT", "allergy"))[0], [], repr(bad))
        b = self.bag()
        del b["allergens"]
        self.assertEqual(SF.apply([b], self.con("PEANUT", "allergy"))[0], [])

    def test_free_text_overrides_a_false_flag(self):
        b = self.bag()
        b["contents"] = ["Cơm", "Gỏi cuốn tôm thịt"]
        self.assertEqual(SF.apply([b], self.con("SHRIMP", "allergy"))[0], [])

    def test_a_canonical_ingredient_list_takes_precedence_when_present(self):
        b = self.bag(peanut=True)
        b["ingredients"] = []
        self.assertEqual(SF.apply([b], self.con("PEANUT", "allergy"))[0][0]["id"], "b")                      # the verified list wins over the coarse flag

    def test_the_backends_own_seed_bags(self):
        import json
        seed = ROOT.parent / "backend" / "src" / "seed" / "seed-data.json"
        if not seed.exists():
            self.skipTest("backend seed data is not in this checkout")
        bags = json.loads(seed.read_text(encoding="utf8"))["foodBags"]
        self.assertTrue(bags and all("ingredients" not in b for b in bags))                                    # the premise of this adapter
        for item, flag in (("PEANUT", "peanut"), ("SEAFOOD", "seafood"), ("DAIRY", "dairy"), ("EGG", "egg")):
            kept, removed = SF.apply(bags, self.con(item, "allergy"))
            shown_ids = {b["id"] for b in kept}
            self.assertTrue(all(b["allergens"][flag] is False for b in bags if b["id"] in shown_ids), item)    # only a verified False reaches the user
            self.assertEqual(len(kept) + len(removed), len(bags), item)
        kept, _ = SF.apply(bags, self.con("MEAT", "restriction"))
        self.assertEqual(kept, [])                                                                             # no data on meat: nothing can be called vegetarian

    def test_the_whole_chain_with_a_backend_shaped_search(self):
        seed = ROOT.parent / "backend" / "src" / "seed" / "seed-data.json"
        if not seed.exists():
            self.skipTest("backend seed data is not in this checkout")
        import json
        bags = json.loads(seed.read_text(encoding="utf8"))["foodBags"]
        out, _ = last(PIPES["baseline"], "Tôi bị dị ứng đậu phộng.", "Mình muốn ăn cơm dưới 100k")
        res = MB.final_results(out, lambda q: bags)
        self.assertTrue(res["searched"])
        self.assertTrue(all(b["allergens"]["peanut"] is False for b in res["shown"]))
        self.assertTrue(res["removed"])


# ---------------------------------------------------------------------------------------------- 15. failures
class Raises(KeywordBaseline):
    name = "raises"

    def predict(self, text):
        raise RuntimeError("model crashed")


class Garbage(KeywordBaseline):
    name = "garbage"

    def predict(self, text):
        return None


class Slow(KeywordBaseline):
    name = "slow"

    def predict(self, text):
        time.sleep(1.0)
        return super().predict(text)


class E_FailSafe(unittest.TestCase):
    CTX = None

    @classmethod
    def setUpClass(cls):
        cls.CTX = run_stateless(PIPES["baseline"], "Tôi bị dị ứng đậu phộng.", None)["context"]

    def check_safe(self, out, code):
        self.assertEqual(out["response_type"], "ERROR")
        self.assertEqual(out["response_action"], "ERROR")
        self.assertFalse(out["needs_backend"])
        self.assertIsNone(out["search_query"])
        self.assertEqual(out["error"]["code"], code)
        self.assertEqual(MB.final_results(out)["shown"], [])
        self.assertTrue(out["response_text"])

    def test_15_a_model_exception_fails_safe_and_returns_the_context_unchanged(self):
        out = run_stateless_safe(Pipeline(Raises()), "Tôi muốn ăn cơm", self.CTX)
        self.check_safe(out, "AI_FAILED")
        self.assertEqual(out["context"], self.CTX)                                  # the saved allergy is not lost
        self.assertEqual(out["context"]["persistent_kinds"], {"PEANUT": "allergy"})

    def test_15_a_malformed_model_output_fails_safe(self):
        self.check_safe(run_stateless_safe(Pipeline(Garbage()), "Tôi muốn ăn cơm", self.CTX), "AI_FAILED")

    def test_15_a_malformed_pipeline_output_fails_safe(self):
        class Odd(Pipeline):
            def process(self, message, s, catalog=None):
                return {"response_type": "FOOD_MATCH", "needs_backend": True}         # no state, no context, no query
        self.check_safe(run_stateless_safe(Odd(KeywordBaseline()), "Tôi muốn ăn cơm", self.CTX), "AI_MALFORMED")

    def test_15_a_timeout_fails_safe(self):
        t0 = time.time()
        out = run_stateless_safe(Pipeline(Slow()), "Tôi muốn ăn cơm", self.CTX, timeout_s=0.2)
        self.assertLess(time.time() - t0, 0.9)
        self.check_safe(out, "AI_TIMEOUT")
        self.assertEqual(out["context"], self.CTX)

    def test_15_invalid_input_fails_safe(self):
        self.check_safe(run_stateless_safe(PIPES["baseline"], None, self.CTX), "INVALID_MESSAGE")
        self.check_safe(run_stateless_safe(PIPES["baseline"], "xin chào", "not a dict"), "INVALID_CONTEXT")
        self.check_safe(run_stateless_safe(PIPES["baseline"], "xin chào", ["x"]), "INVALID_CONTEXT")

    def test_a_good_call_through_the_safe_entry_point_is_the_normal_response(self):
        out = run_stateless_safe(PIPES["baseline"], "Tôi muốn ăn cơm dưới 50k", None)
        ref = run_stateless(PIPES["baseline"], "Tôi muốn ăn cơm dưới 50k", None)
        self.assertEqual(out["response_action"], ref["response_action"])
        self.assertTrue(out["needs_backend"])
        for msg in ("Xin chào", "Cảm ơn", "Hôm nay ăn gì?", "Thời tiết thế nào?", "Cho tôi tôm", "😀", "   "):
            self.assertNotEqual(run_stateless_safe(PIPES["baseline"], msg, None).get("response_type"), "ERROR", msg)

    def test_15_a_failing_or_malformed_backend_shows_nothing(self):
        out, _ = last(PIPES["baseline"], "Tôi bị dị ứng đậu phộng.", "Mình muốn ăn cơm dưới 200k")
        self.assertTrue(out["needs_backend"])

        def down(q):
            raise TimeoutError("db down")

        res = MB.final_results(out, down)
        self.assertEqual((res["shown"], res["error"]), ([], "SEARCH_FAILED"))
        res = MB.final_results(out, lambda q: "oops")
        self.assertEqual((res["shown"], res["error"]), ([], "SEARCH_MALFORMED"))
        kept, removed = SF.apply([None, 5, {"id": "ok", "name": "Cơm", "ingredients": []}], SF.hard_constraints(out))
        self.assertEqual([b["id"] for b in kept], ["ok"])
        self.assertEqual(len(removed), 2)

    def test_the_filter_fails_closed_without_readable_constraints(self):
        for bad in (None, {}, "x", {"state": "no"}):
            c = SF.hard_constraints(bad)
            self.assertTrue(c["block_all"])
            self.assertEqual(SF.apply([{"id": "a", "ingredients": []}], c)[0], [])


if __name__ == "__main__":
    unittest.main()
