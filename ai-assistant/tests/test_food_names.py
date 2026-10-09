"""v0.3 policy: food-name resolver, typo confirmation, hard negatives around food words, REPLACE, RESET keeps allergies, response actions, dataset contract.

    python -m unittest tests.test_food_names
Runs with the keyword baseline (no torch needed). Nothing here trains or downloads anything.
"""

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "evaluation"):
    sys.path.insert(0, str(p))

import food_names as FN  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402
from response_policy import RESPONSE_ACTIONS, response_action  # noqa: E402

P = Pipeline(KeywordBaseline())


def say(*msgs, s=None):
    s = s or Session()
    out = None
    for m in msgs:
        out = P.process(m, s)
    return out, s


class Resolver(unittest.TestCase):
    def test_bare_and_framed_names_are_read(self):
        for m in ("sushi", "cho tôi sushi", "tôi muốn sushi", "thèm sushi", "ăn sushi", "hôm nay ăn sushi", "cho mình sushi", "su shi", "SUSHI", "Sushi nhé"):
            r = FN.resolve(m)
            self.assertTrue(r and r["food"] == "sushi" and r["tier"] == "exact", m)

    def test_typos_are_never_exact(self):
        for m in ("shushi", "susi", "cho tôi shushi", "thèm shushi", "tôi muốn ăn shushi", "comm tấm", "hamburgur"):
            r = FN.resolve(m)
            self.assertTrue(r and r["tier"] == "typo", m)

    def test_a_name_needs_nothing_but_a_frame(self):
        for m in ("Sushi hôm nay ngon thật.", "Tâm sự với tôi về sushi.", "sushi là gì", "lịch sử sushi", "Bạn nghĩ gì về sushi?", "phở và bún", "tôi thích sushi"):
            self.assertIsNone(FN.resolve(m), m)

    def test_ordinary_words_are_not_foods(self):
        for m in ("cả nhà", "cá nhân", "pho mai", "ga tàu", "xin lỗi", "hello", "haha", "kem chống nắng"):
            self.assertIsNone(FN.resolve(m), m)

    def test_short_accentless_names_do_not_fire_inside_accented_text(self):
        self.assertIsNone(FN.resolve("cả nhà ăn cơm"))
        self.assertEqual(FN.resolve("ga ran")["food"], "gà rán")

    def test_constraint_clauses_may_stay(self):
        r = FN.resolve("tôi dị ứng tôm, cho tôi cơm")
        self.assertEqual(r["food"], "cơm")
        self.assertIsNone(FN.resolve("tôi thích ăn tôm nhưng tôi bị dị ứng tôm"))

    def test_availability_question_only_in_its_exact_shape(self):
        self.assertEqual(FN.resolve("Có phở không bạn?")["food"], "phở")
        self.assertIsNone(FN.resolve("Sushi có ngon không?"))
        self.assertIsNone(FN.resolve("tôi có sushi không"))

    def test_table_has_no_typo_that_is_an_exact_form(self):
        for name, (_, _, typos) in FN.FOODS.items():
            for t in typos:
                self.assertEqual(FN.TABLE[FN.strip_accents(t)][1], "typo", (name, t))


class TypoConfirmation(unittest.TestCase):
    def test_typo_asks_and_changes_nothing(self):
        o, s = say("cho tôi shushi")
        self.assertEqual((o["response_key"], o["response_action"], o["subtype"]), ("FOOD_NAME_CONFIRM", "ASK_CLARIFICATION", "FOOD_NAME_UNCERTAIN"))
        self.assertEqual(o["response_text"], "Bạn muốn tìm món sushi phải không?")
        self.assertEqual(o["state"]["food"], [])
        self.assertFalse(o["needs_backend"])

    def test_yes_continues_with_the_constraints(self):
        o, s = say("shushi dưới 50k ở Cầu Giấy", "đúng rồi")
        self.assertEqual(o["state"]["food"], ["sushi"])
        self.assertEqual((o["state"]["price"], o["state"]["loc"]), (50000, "Cầu Giấy"))
        self.assertEqual(o["response_type"], "NO_MATCH")          # understood, the mock catalog has no sushi: CASE B, not CASE A
        self.assertIsNone(s.candidate)

    def test_no_asks_for_the_name(self):
        o, _ = say("tôi muốn ăn shushi", "không phải")
        self.assertEqual(o["response_key"], "FOOD_NAME_RETRY")
        self.assertEqual(o["state"]["food"], [])

    def test_anything_else_drops_the_guess(self):
        o, s = say("susi", "Tôi muốn ăn phở dưới 40k")
        self.assertEqual(o["response_type"], "FOOD_MATCH")
        self.assertEqual(o["state"]["food"], [])
        self.assertIsNone(s.candidate)

    def test_candidate_survives_the_stateless_context(self):
        o, s = say("shushi")
        s2 = Session.from_dict(s.to_dict())
        self.assertEqual(s2.candidate, s.candidate)
        o2 = P.process("ừ", s2)
        self.assertEqual(o2["state"]["food"], ["sushi"])


class ThreeFailureCases(unittest.TestCase):
    def test_understanding_failure_is_not_no_match(self):
        o, _ = say("cho tôi shushi")
        self.assertNotEqual(o["response_type"], "NO_MATCH")

    def test_understood_but_no_data_is_no_match(self):
        o, _ = say("tôi muốn ăn sushi")
        self.assertEqual((o["response_type"], o["response_action"]), ("NO_MATCH", "NO_MATCH"))
        self.assertEqual(o["state"]["food"], ["sushi"])

    def test_understood_with_data_recommends(self):
        o, _ = say("tôi muốn ăn phở")
        self.assertEqual((o["response_type"], o["response_action"], o["needs_backend"]), ("FOOD_MATCH", "RECOMMEND", True))


class HardNegatives(unittest.TestCase):
    def test_food_word_is_not_a_request(self):
        for m in ("Tôi đang viết bài về sushi.", "Viết code cho tôi để bán sushi.", "Tâm sự với tôi về sushi.", "Sushi hôm nay ngon thật.", "Tôi đang nghiên cứu lịch sử sushi.",
                  "Bạn nghĩ gì về sushi?", "Cho tôi biết sushi có nguồn gốc từ đâu.", "Công ty bán phở có lãi không?", "Kể cho tôi nghe một câu chuyện về bún chả."):
            o, _ = say(m)
            self.assertEqual(o["response_type"], "OUT_OF_SCOPE", m)
            self.assertEqual(o["state"]["food"], [], m)

    def test_cháo_is_a_food_and_chao_is_a_greeting(self):
        self.assertEqual(say("cháo")[0]["response_type"], "FOOD_MATCH")
        self.assertEqual(say("chào")[0]["response_type"], "GREETING")
        self.assertEqual(say("chao")[0]["response_type"], "GREETING")

    def test_invalid_food_is_refused(self):
        for m in ("tôi muốn ăn cứt", "tôi muốn ăn đất"):
            o, _ = say(m)
            self.assertEqual((o["response_type"], o["response_action"]), ("INVALID_FOOD", "REFUSE"))

    def test_open_ended_request_needs_no_question(self):
        o, _ = say("Hãy gợi ý một món bất kỳ hôm nay cho tôi.")
        self.assertEqual((o["response_type"], o["response_action"]), ("FOOD_MATCH", "RECOMMEND"))


class ContextActions(unittest.TestCase):
    def test_replace(self):
        o, _ = say("Tôi muốn ăn gà.", "Không ăn gà nữa, cho tôi cá.")
        self.assertEqual(o["context_operation"], "REPLACE")
        self.assertEqual((o["state"]["food"], o["state"]["intent"]), ([], ["SEAFOOD"]))

    def test_change_without_a_named_old_dish_stays_change(self):
        o, _ = say("Tôi muốn ăn cơm.", "Đổi sang phở đi.")
        self.assertIn(o["context_operation"], ("CHANGE", "REPLACE"))
        self.assertEqual(o["state"]["intent"], ["NOODLES"])

    def test_reference_needs_results(self):
        o, _ = say("Cho tôi cái rẻ hơn.")
        self.assertEqual((o["context_operation"], o["response_key"], o["state"]["pprice"]), ("REFERENCE", "DANGLING", None))
        o, _ = say("Tôi muốn ăn cơm.", "Cho tôi cái rẻ hơn.")
        self.assertEqual((o["response_type"], o["state"]["pprice"]), ("FOOD_MATCH", "cheaper"))

    def test_unclear_referent(self):
        o, _ = say("Thế cái kia thì sao?")
        self.assertEqual((o["response_type"], o["response_key"]), ("CLARIFICATION", "DANGLING"))

    def test_oos_in_the_middle_keeps_the_context(self):
        o, s = say("Tôi muốn ăn món cay dưới 50k.", "Thời tiết hôm nay thế nào?")
        self.assertEqual(o["response_type"], "OUT_OF_SCOPE")
        self.assertEqual((s.state["intent"], s.state["price"]), (["SPICY"], 50000))
        o = P.process("Thế có món nào phù hợp không?", s)
        self.assertEqual(o["response_type"], "FOOD_MATCH")
        self.assertEqual((o["state"]["intent"], o["state"]["price"]), (["SPICY"], 50000))

    def test_oos_escalation_texts(self):
        s = Session()
        keys = [P.process(m, s)["response_key"] for m in ("Viết code Python giúp tôi.", "Giải phương trình bậc hai.", "Dịch câu này sang tiếng Anh.", "Viết thơ về mùa thu.")]
        self.assertEqual(keys, ["OOS_L1", "OOS_L2", "OOS_L3", "OOS_L3"])


class ResetKeepsSafety(unittest.TestCase):
    def test_reset_keeps_the_allergy_and_clears_the_search(self):
        o, s = say("Tôi dị ứng tôm, cho tôi món cay dưới 60k.", "Bỏ hết yêu cầu trước đi.")
        self.assertEqual(o["context_operation"], "RESET")
        self.assertEqual((o["state"]["avoid"], o["state"]["health"], o["state"]["intent"], o["state"]["price"]), (["SHRIMP"], ["ALLERGY"], [], None))
        o = P.process("Cho tôi hải sản.", s)
        self.assertEqual((o["health"]["relation"], o["response_action"]), ("AVOID", "FILTER_AND_RECOMMEND"))
        self.assertIn("SHRIMP", o["health"]["avoid"])

    def test_the_allergy_is_lifted_only_in_words(self):
        o, s = say("Tôi dị ứng đậu phộng.", "Tìm lại từ đầu.")
        self.assertEqual(o["state"]["avoid"], ["PEANUT"])
        o = P.process("Mình hết dị ứng đậu phộng rồi.", s)
        self.assertEqual(o["response_key"], "ALLERGY_LIFT_CONFIRM")            # v1.0: asked first, nothing changes yet
        self.assertEqual(o["state"]["avoid"], ["PEANUT"])
        o = P.process("đúng", s)
        self.assertEqual((o["state"]["avoid"], o["state"]["health"]), ([], []))

    def test_reset_clears_an_ordinary_health_context(self):
        o, _ = say("Mình đau răng mà vẫn muốn ăn kem.", "Tìm lại từ đầu.")
        self.assertEqual(o["state"]["health"], [])


class ResponseActions(unittest.TestCase):
    def test_every_action_is_reachable(self):
        got = set()
        for m in ("Tôi muốn ăn cơm.", "Tôi bị đau dạ dày và thích ăn cay.", "Tôi dị ứng tôm, tìm hải sản.", "Tôi thích ăn tôm nhưng tôi bị dị ứng tôm.", "Tôi ăn chay nhưng muốn tìm gà.",
                  "tôi muốn ăn sushi", "tôi muốn ăn cứt", "Viết code Python giúp tôi.", "Mystery Bag là gì?", "Xin chào!", "Cảm ơn bạn nhé.", "shushi"):
            o, _ = say(m)
            got.add(o["response_action"])
        self.assertEqual(got, set(RESPONSE_ACTIONS) | {"ASK_CLARIFICATION"})

    def test_allergy_conflict_is_an_alternative_and_diet_conflict_is_a_question(self):
        self.assertEqual(say("Tôi thích ăn tôm nhưng tôi bị dị ứng tôm.")[0]["response_action"], "ASK_ALTERNATIVE")
        self.assertEqual(say("Tôi ăn chay nhưng muốn tìm gà.")[0]["response_action"], "ASK_CLARIFICATION")

    def test_function_is_pure_on_the_output(self):
        self.assertEqual(response_action({"response_type": "NO_MATCH"}), "NO_MATCH")
        self.assertIsNone(response_action({"response_type": None}))


class Dataset(unittest.TestCase):
    PROC = ROOT / "dataset" / "processed" / "v0.3"

    def test_files_exist_and_validate(self):
        import subprocess
        r = subprocess.run([sys.executable, str(ROOT / "training" / "validate_v03.py")], capture_output=True, text=True, encoding="utf8", env={**__import__("os").environ, "PYTHONIOENCODING": "utf-8"})
        self.assertEqual(r.returncode, 0, r.stdout[-1500:])

    def test_food_families_never_cross_splits(self):
        fam = {}
        for sp in ("train", "validation", "test"):
            for l in (self.PROC / f"single_{sp}.jsonl").read_text(encoding="utf8").splitlines():
                r = json.loads(l)
                if r["food"]:
                    fam.setdefault(r["group"], set()).add(sp)
        self.assertTrue(all(len(v) == 1 for v in fam.values()))

    def test_blind_set_is_untouched(self):
        import hashlib
        chk = json.loads((ROOT / "tests" / "blind" / "blind_checksums.json").read_text(encoding="utf8"))["sources"]
        for n, md5 in chk.items():
            self.assertEqual(hashlib.md5((ROOT / "tests" / "blind" / n).read_bytes()).hexdigest(), md5, n)


if __name__ == "__main__":
    unittest.main()
