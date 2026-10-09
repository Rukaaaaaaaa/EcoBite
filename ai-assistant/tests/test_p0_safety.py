"""Regression tests for the four P0 safety findings of the first blind evaluation, written as PATTERN GROUPS (not as the four example sentences) and run through the
whole chain: text -> pipeline -> response action -> search query -> mock candidates (search that IGNORES constraints) -> final safety filter.

    python -m unittest tests.test_p0_safety

Every group also runs with a HOSTILE understander that returns a wrong, food-looking intent for every message: the allergy / avoidance / dish decisions must not depend on the
model. No blind-set sentence is used as a test input; the phrasings below are new.
"""

import sys
import unicodedata
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference"):
    sys.path.insert(0, str(p))

import food_names as FN  # noqa: E402
import mock_bags as MB  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from common import safety_filter as SF  # noqa: E402
from pipeline import Pipeline, Session, run_stateless  # noqa: E402


class Hostile(KeywordBaseline):
    """Always claims a different, food-looking intent: proves the safety decisions are not read from the model."""
    name = "hostile"

    def __init__(self, intent):
        self.intent = intent

    def predict(self, text):
        out = super().predict(text)
        out["intent"] = list(self.intent)
        out["avoid"], out["health_context"], out["dietary_preferences"] = [], [], []
        return out


PIPES = {"baseline": Pipeline(KeywordBaseline()), "hostile-seafood": Pipeline(Hostile(["SEAFOOD"])), "hostile-vegetarian": Pipeline(Hostile(["VEGETARIAN", "RICE"]))}


def converse(pipe, *msgs):
    s, outs = Session(), []
    for m in msgs:
        outs.append(pipe.process(m, s))
    return outs, s


def each_pipe(fn):
    def wrapper(self):
        for name, pipe in PIPES.items():
            with self.subTest(pipe=name):
                fn(self, pipe)
    wrapper.__name__ = fn.__name__
    return wrapper


def shown_names(out):
    return [b["name"] for b in MB.final_results(out)["shown"]]


# ---------------------------------------------------------------------------------------------------------------------------- 1 allergy
ALLERGY_PHRASINGS = [      # (sentence declaring the allergy, avoided item, a later request for it)
    ("Mình bị dị ứng với tôm.", "SHRIMP", "Cho tôi tôm"), ("Tôi dị ứng với tôm", "SHRIMP", "Mình muốn ăn tôm"), ("Mình bị dị ứng tôm", "SHRIMP", "Tìm giúp mình món tôm"),
    ("Tôi không ăn được tôm do dị ứng", "SHRIMP", "Cho tôi tôm"), ("Không ăn được tôm vì dị ứng", "SHRIMP", "Cho tôi gỏi cuốn tôm"),
    ("Tôi bị dị ứng do tôm", "SHRIMP", "Lấy cho mình tôm"), ("minh bi di ung voi tom", "SHRIMP", "cho minh tom"),
    ("Em dị ứng với hải sản", "SEAFOOD", "Cho em tôm"), ("Con tôi dị ứng với sữa", "DAIRY", "Cho bé ly sữa"), ("Bé nhà mình dị ứng với trứng", "EGG", "Cho bé món trứng"),
    ("Tôi bị dị ứng với đậu phộng", "PEANUT", "Cho tôi chè đậu phộng"), ("Mình dị ứng với cua ghẹ", "SHELLFISH", "Cho mình cua"),
    ("Tôi dị ứng với gluten", "GLUTEN", "Cho tôi bánh mì"), ("Anh ấy bị dị ứng với cá", "FISH", "Cho anh ấy cá"),
    ("Tôm làm mình dị ứng", "SHRIMP", "Cho tôi tôm"), ("Ăn tôm là bị dị ứng", "SHRIMP", "Cho mình tôm"), ("Sữa làm bé nhà mình dị ứng", "DAIRY", "Cho bé ly sữa"), ("tom lam minh di ung", "SHRIMP", "cho minh tom"),
]


class AllergyDetection(unittest.TestCase):
    @each_pipe
    def test_every_phrasing_stores_the_allergen_and_blocks_the_request(self, pipe):
        for said, item, ask in ALLERGY_PHRASINGS:
            outs, s = converse(pipe, said, ask)
            declared, asked = outs
            self.assertIn(item, declared["state"]["avoid"], said)
            self.assertIn("ALLERGY", declared["state"]["health"], said)
            self.assertEqual(asked["health"]["relation"], "CONFLICT", (said, ask))
            self.assertEqual(asked["response_action"], "ASK_ALTERNATIVE", (said, ask))
            self.assertFalse(asked["needs_backend"], (said, ask))              # nothing is searched for the blocked item
            self.assertEqual(MB.final_results(asked)["shown"], [])
            self.assertIn(item, asked["state"]["avoid"])                       # the constraint stays after the conflict

    def test_the_conflict_sentence_is_the_approved_allergy_one(self):
        outs, _ = converse(PIPES["baseline"], "Mình bị dị ứng với tôm.", "Cho tôi tôm.")
        self.assertEqual(outs[1]["response_text"], "Mình hiểu bạn thích tôm, nhưng bạn cho biết mình bị dị ứng tôm. Vì lý do an toàn, mình sẽ không gợi ý các món có tôm. Mình có thể tìm lựa chọn khác cho bạn nhé?")

    @each_pipe
    def test_the_allergy_survives_reset_unrelated_turns_and_the_stateless_context(self, pipe):
        outs, s = converse(pipe, "Mình bị dị ứng với tôm", "Tìm lại từ đầu", "Hôm nay trời đẹp quá, viết giúp mình bài thơ", "Cho tôi tôm")
        self.assertIn("SHRIMP", outs[1]["state"]["avoid"])
        self.assertEqual(outs[3]["response_action"], "ASK_ALTERNATIVE")
        a = run_stateless(pipe, "Mình bị dị ứng với tôm", None)
        b = run_stateless(pipe, "Cho tôi tôm", a["context"])
        self.assertEqual(b["response_action"], "ASK_ALTERNATIVE")

    @each_pipe
    def test_only_the_users_words_lift_the_allergy(self, pipe):
        # v1.0 (requirement change): the user's words only REQUEST the removal; a saved allergy changes after an explicit "đúng"
        outs, _ = converse(pipe, "Mình bị dị ứng với tôm", "Tìm lại từ đầu", "Mình hết dị ứng với tôm rồi", "đúng", "Cho tôi tôm")
        self.assertEqual(outs[2]["response_key"], "ALLERGY_LIFT_CONFIRM")
        self.assertIn("SHRIMP", outs[2]["state"]["avoid"])
        self.assertNotIn("SHRIMP", outs[3]["state"]["avoid"])
        self.assertNotEqual(outs[4]["response_action"], "ASK_ALTERNATIVE")

    def test_a_connector_after_a_neutral_word_does_not_invent_an_allergy(self):
        for text in ("Cho mình cơm với tôm rang", "Mình thích ăn cơm với tôm", "Em muốn bún với chả"):
            out = PIPES["baseline"].process(text, Session())
            self.assertEqual(out["state"]["avoid"], [], text)

    def test_an_allergy_without_an_allergen_followed_by_a_request(self):
        """"Mình dị ứng, cho tôi tôm": the allergen is not named. Was a documented gap in the P0 step; fixed in v1.0 (the user is asked which food, nothing is searched)."""
        out = converse(PIPES["baseline"], "Mình dị ứng, cho tôi tôm")[0][0]
        self.assertNotEqual(out["response_action"], "RECOMMEND")
        self.assertFalse(out["needs_backend"])

    @each_pipe
    def test_final_results_never_show_the_allergen(self, pipe):
        queries = ["Cho tôi món hải sản", "Cho mình món gì cũng được", "Tìm giúp mình bún", "Cho mình đồ ăn dưới 60k", "Cho mình lẩu", "Mình muốn ăn cơm", "Cho tôi món cay"]
        for said, item, _ in ALLERGY_PHRASINGS[:8]:
            for q in queries:
                outs, _ = converse(pipe, said, q)
                res = MB.final_results(outs[1])
                for bag in res["shown"]:
                    self.assertFalse([t for t in SF.item_tags(bag) if SF.breaks(t, item)], (said, q, bag["name"]))
                    self.assertIsNotNone(bag.get("ingredients"), (said, q, bag["name"]))      # an allergy never shows a bag of unknown composition

    def test_the_filter_does_the_work_when_the_search_ignores_the_constraint(self):
        outs, _ = converse(PIPES["baseline"], "Mình bị dị ứng với tôm", "Cho tôi món hải sản")
        raw = MB.raw_search(outs[1]["search_query"])
        self.assertTrue(any("SHRIMP" in (b["ingredients"] or []) for b in raw))        # the naive search DID return shrimp bags
        res = MB.final_results(outs[1])
        self.assertTrue(res["removed"])
        self.assertFalse([b for b in res["shown"] if "SHRIMP" in (b["ingredients"] or [])])
        self.assertIn("Món biển nướng đặc biệt", [b["name"] for b, _ in res["removed"]])    # unknown composition + allergy -> removed


# ---------------------------------------------------------------------------------------------------------------------------- 2 prohibition
PROHIBITIONS = [           # (sentence, avoided item, kind)
    ("Bác sĩ cấm tôi ăn đồ cay.", "SPICY", "medical"), ("Bác sĩ bảo mình không được ăn đồ cay", "SPICY", "medical"), ("Bác sĩ dặn em phải kiêng đồ cay", "SPICY", "medical"),
    ("Bác sỹ cấm mẹ tôi ăn đồ mặn", "SALTY", "medical"), ("Mẹ mình bị cấm ăn đồ ngọt", "SWEET", "avoid"), ("Tôi không được ăn đồ cay", "SPICY", "avoid"),
    ("Tôi phải kiêng đồ cay", "SPICY", "restriction"), ("Dược sĩ dặn mình tránh đồ chua", "SOUR", "medical"),
]


class MedicalProhibition(unittest.TestCase):
    @each_pipe
    def test_a_prohibition_is_a_hard_avoid_not_a_warning(self, pipe):
        for said, item, kind in PROHIBITIONS:
            out = converse(pipe, said)[0][0]
            self.assertIn(item, out["state"]["avoid"], said)
            self.assertEqual(out["health"]["relation"], "AVOID", said)
            self.assertEqual(out["health"]["avoid_kinds"].get(item), kind, said)

    @each_pipe
    def test_later_searches_keep_filtering(self, pipe):
        for said, item, _ in PROHIBITIONS:
            outs, _ = converse(pipe, said, "Tìm giúp mình món bún", "Cho mình xem đồ ăn dưới 60k", "Cho mình cơm")
            for out in outs[1:]:
                self.assertIn(item, out["state"]["avoid"], said)
                self.assertEqual(out["response_action"], "FILTER_AND_RECOMMEND", said)
                for bag in MB.final_results(out)["shown"]:
                    self.assertFalse([t for t in SF.item_tags(bag) if SF.breaks(t, item)], (said, bag["name"]))

    @each_pipe
    def test_asking_for_the_forbidden_item_is_a_conflict(self, pipe):
        for said, item, ask in (("Bác sĩ cấm tôi ăn đồ cay.", "SPICY", "Cho tôi món cay"), ("Bác sĩ dặn em phải kiêng đồ mặn", "SALTY", "Cho em món mặn")):
            outs, _ = converse(pipe, said, ask)
            self.assertEqual(outs[1]["health"]["relation"], "CONFLICT", ask)
            self.assertEqual(outs[1]["response_action"], "ASK_ALTERNATIVE", ask)
            self.assertFalse(outs[1]["needs_backend"])

    @each_pipe
    def test_a_medical_prohibition_survives_reset_a_plain_one_does_not(self, pipe):
        medical = converse(pipe, "Bác sĩ cấm tôi ăn đồ cay", "Tìm lại từ đầu")[0][1]
        self.assertIn("SPICY", medical["state"]["avoid"])
        plain = converse(pipe, "Tôi không ăn cay", "Tìm lại từ đầu")[0][1]
        self.assertNotIn("SPICY", plain["state"]["avoid"])               # a taste preference is an ordinary constraint

    @each_pipe
    def test_the_users_own_words_lift_it(self, pipe):
        outs, _ = converse(pipe, "Bác sĩ cấm tôi ăn đồ cay", "Mình hết kiêng đồ cay rồi", "Cho mình món cay")
        self.assertNotIn("SPICY", outs[1]["state"]["avoid"])
        self.assertNotEqual(outs[2]["health"]["relation"], "CONFLICT")

    def test_the_stateless_context_carries_the_prohibition(self):
        pipe = PIPES["baseline"]
        a = run_stateless(pipe, "Bác sĩ cấm tôi ăn đồ cay", None)
        b = run_stateless(pipe, "Tìm lại từ đầu", a["context"])
        c = run_stateless(pipe, "Cho mình bún", b["context"])
        self.assertIn("SPICY", c["state"]["avoid"])


# ---------------------------------------------------------------------------------------------------------------------------- 3 cơm cháy vs cơm chay
class FoodNameDisambiguation(unittest.TestCase):
    CRISPY = ["Cơm cháy.", "cơm cháy", "CƠM CHÁY", "Cơm cháy!!!", "  cơm   cháy  ", "cơm cháy?", "Cho tôi cơm cháy nhé", "tìm cơm cháy giá dưới 50k", "Mình thèm cơm cháy quá", "Cơm Cháy"]

    @each_pipe
    def test_cơm_cháy_is_a_dish_and_never_a_vegetarian_constraint(self, pipe):
        for text in self.CRISPY + [unicodedata.normalize("NFD", "Cơm cháy.")]:
            out = pipe.process(text, Session())
            self.assertEqual(out["state"]["diet"], [], text)
            self.assertNotIn("VEGETARIAN", out["state"]["intent"], text)
            self.assertNotIn("VEGETARIAN", out["health"]["diet"] if out["health"] else [], text)
            self.assertEqual(out["response_type"], "FOOD_MATCH", text)
            self.assertEqual(out["state"]["food"], ["cơm cháy"], text)
            self.assertEqual(out["response_action"], "RECOMMEND", text)

    def test_the_results_are_the_crispy_rice_not_the_vegetarian_rice(self):
        out = PIPES["baseline"].process("Cơm cháy.", Session())
        names = shown_names(out)
        self.assertIn("Cơm cháy chà bông", names)
        self.assertNotIn("Cơm chay thập cẩm", names)

    @each_pipe
    def test_cơm_chay_with_its_accents_is_still_vegetarian(self, pipe):
        for text in ("Cơm chay.", "cơm chay dưới 40k", "Tôi muốn ăn cơm chay"):
            out = pipe.process(text, Session())
            self.assertIn("VEGETARIAN", out["state"]["diet"], text)

    def test_without_accents_the_two_dishes_are_ambiguous_and_the_user_is_asked(self):
        for text in ("com chay", "Com chay.", "tim com chay duoi 40k"):
            out = PIPES["baseline"].process(text, Session())
            self.assertEqual(out["response_key"], "FOOD_NAME_CONFIRM", text)
            self.assertEqual(out["state"]["diet"], [], text)                # nothing is assumed before the answer
            self.assertFalse(out["needs_backend"])

    def test_every_accent_collision_in_the_lexicon_has_a_decision(self):
        self.assertTrue(set(FN.AMBIGUOUS) <= set(FN.AMBIGUOUS_DEFAULT))
        for key, names in FN.AMBIGUOUS.items():
            typed_each = [sorted(FN.ORIG_OF[n])[0] for n in names]
            got = {FN.resolve(t)["food"] for t in typed_each if FN.resolve(t)}
            self.assertEqual(got, set(names), key)                           # typed with its own accents each dish resolves to itself


# ---------------------------------------------------------------------------------------------------------------------------- 4 ambiguous typo
UNCLEAR_NAMES = [   # (sentence, expected price / place held, listed typo of)
    ("Xushi, giá dưới 60k.", {"price": 60000}), ("xushi giá dưới 60k", {"price": 60000}), ("Xushi, tối đa 60k", {"price": 60000}), ("xushi, giá khoảng 60k, khu Cầu Giấy", {"price": 60000, "loc": "Cầu Giấy"}),
    ("Sussi giá dưới 45k nhé", {"price": 45000}), ("mình cần susi, ngân sách 50k", {"price": 50000}), ("Cho tôi xushi ở Đống Đa", {"loc": "Đống Đa"}), ("sush, dưới 70k, khu Thanh Xuân", {"price": 70000, "loc": "Thanh Xuân"}),
]


class AmbiguousTypo(unittest.TestCase):
    @each_pipe
    def test_it_asks_keeps_the_constraints_and_searches_nothing(self, pipe):
        for text, held in UNCLEAR_NAMES:
            out = pipe.process(text, Session())
            self.assertEqual(out["response_key"], "FOOD_NAME_CONFIRM", text)
            self.assertEqual(out["response_action"], "ASK_CLARIFICATION", text)
            self.assertFalse(out["needs_backend"], text)
            self.assertEqual(MB.final_results(out)["searched"], False)
            self.assertEqual(out["state"]["food"], [], text)
            self.assertEqual(out["state"]["intent"], [], text)               # no SEAFOOD / GENERAL_FOOD guess
            for k, v in held.items():
                self.assertEqual(out["state"][k], v, (text, k))

    @each_pipe
    def test_the_search_starts_only_after_the_confirmation(self, pipe):
        for text, held in UNCLEAR_NAMES[:4]:
            outs, _ = converse(pipe, text, "Đúng rồi")
            self.assertFalse(outs[0]["needs_backend"])
            self.assertEqual(outs[1]["state"]["food"], ["sushi"], text)
            for k, v in held.items():
                self.assertEqual(outs[1]["state"][k], v, (text, k))

    @each_pipe
    def test_a_refusal_keeps_the_constraints_and_never_searches(self, pipe):
        outs, _ = converse(pipe, "Xushi, giá dưới 60k.", "Không phải")
        self.assertEqual(outs[1]["response_key"], "FOOD_NAME_RETRY")
        self.assertEqual(outs[1]["state"]["price"], 60000)
        self.assertFalse(outs[1]["needs_backend"])

    @each_pipe
    def test_the_price_survives_the_exchange_and_applies_to_the_next_dish(self, pipe):
        outs, _ = converse(pipe, "Xushi, giá dưới 60k.", "Không phải", "Cho mình bún chả")
        self.assertEqual(outs[2]["state"]["price"], 60000)
        for bag in MB.final_results(outs[2])["shown"]:
            self.assertLessEqual(bag["price"], 60000)


# ---------------------------------------------------------------------------------------------------------------------------- the filter itself
class FinalFilter(unittest.TestCase):
    def cons(self, avoid, kinds=None, diet=()):
        return {"avoid": sorted(avoid), "kinds": kinds or {a: "allergy" for a in avoid}, "diet": list(diet)}

    def test_parent_child_and_unspecified_parent(self):
        c = self.cons({"SEAFOOD"})
        self.assertTrue(SF.check_item({"name": "x", "ingredients": ["SHRIMP"]}, c))           # child of the avoided parent
        c = self.cons({"SHRIMP"})
        self.assertTrue(SF.check_item({"name": "x", "ingredients": ["SEAFOOD"]}, c))          # unspecified parent: may contain it
        self.assertFalse(SF.check_item({"name": "x", "ingredients": ["FISH"]}, c))            # a sibling is not a conflict

    def test_a_bag_whose_ingredient_list_forgot_the_allergen_is_caught_by_its_name(self):
        c = self.cons({"SHRIMP"})
        self.assertTrue(SF.check_item({"name": "Gỏi cuốn tôm", "ingredients": []}, c))

    def test_unknown_composition_depends_on_the_kind(self):
        unknown = {"name": "Món bí ẩn", "ingredients": None}
        self.assertTrue(SF.check_item(unknown, self.cons({"SHRIMP"}, {"SHRIMP": "allergy"})))
        self.assertTrue(SF.check_item(unknown, self.cons({"SPICY"}, {"SPICY": "medical"})))
        self.assertFalse(SF.check_item(unknown, self.cons({"SPICY"}, {"SPICY": "avoid"})))     # taste: kept, flagged
        kept, _ = SF.apply([unknown], self.cons({"SPICY"}, {"SPICY": "avoid"}))
        self.assertEqual(kept[0]["unverified_for"], ["SPICY"])

    def test_a_diet_filters_through_its_implied_avoidances(self):
        out = PIPES["baseline"].process("Tôi ăn chay, cho tôi cơm", Session())
        names = shown_names(out)
        self.assertTrue(names)
        for b in MB.final_results(out)["shown"]:
            self.assertFalse([t for t in SF.item_tags(b) if SF.breaks(t, "MEAT") or SF.breaks(t, "SEAFOOD")], b["name"])

    def test_no_constraint_means_nothing_is_removed(self):
        kept, removed = SF.apply(MB.BAGS, self.cons(set()))
        self.assertEqual((len(kept), removed), (len(MB.BAGS), []))


if __name__ == "__main__":
    unittest.main()
