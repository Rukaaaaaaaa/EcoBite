"""Contract tests for service/server.py (the HTTP wrapper the backend calls). Keyword baseline: no torch, no model weights needed.

Run from ai-assistant/:  python -m unittest discover -s tests -p test_service.py -v
"""

import json
import sys
import threading
import unittest
from http.client import HTTPConnection
from http.server import ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "service"))

import server as S  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from pipeline import Pipeline  # noqa: E402

KEY = "test-key"


class Service(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        pipe = Pipeline(S.LockedUnderstander(KeywordBaseline(), "keyword-baseline"), catalog="has_results")
        cls.srv = ThreadingHTTPServer(("127.0.0.1", 0), S.make_handler(pipe, {"understander": "keyword-baseline", "model_dir": None}, KEY, 5.0))
        cls.port = cls.srv.server_address[1]
        threading.Thread(target=cls.srv.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.srv.shutdown()
        cls.srv.server_close()

    def call(self, method, path, body=None, key=KEY, raw=None):
        c = HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {"Content-Type": "application/json"}
        if key is not None:
            headers["X-AI-Key"] = key
        payload = raw if raw is not None else (json.dumps(body).encode("utf8") if body is not None else None)
        c.request(method, path, payload, headers)
        r = c.getresponse()
        data = json.loads(r.read().decode("utf8") or "null")
        c.close()
        return r.status, data

    # ---- health / auth / validation
    def test_health_is_public_and_reports_the_understander(self):
        code, d = self.call("GET", "/health", key=None)
        self.assertEqual((code, d["status"], d["understander"], d["contract_version"]), (200, "ok", "keyword-baseline", "1.0"))

    def test_post_needs_the_key(self):
        self.assertEqual(self.call("POST", "/ai/message", {"message": "cơm"}, key=None)[0], 401)
        self.assertEqual(self.call("POST", "/ai/message", {"message": "cơm"}, key="wrong")[0], 401)

    def test_invalid_bodies_are_400_not_500(self):
        self.assertEqual(self.call("POST", "/ai/message", raw=b"not json")[0], 400)
        self.assertEqual(self.call("POST", "/ai/message", raw=b"[1,2]")[0], 400)
        self.assertEqual(self.call("POST", "/filter", {"constraints": 1, "candidates": []})[0], 400)
        self.assertEqual(self.call("POST", "/filter", {"constraints": {"avoid": [], "kinds": {}}, "candidates": [{"name": "no id"}]})[0], 400)
        self.assertEqual(self.call("POST", "/nope", {})[0], 404)

    # ---- /ai/message
    def test_food_request_hands_a_search_to_the_backend_and_never_returns_bags(self):
        code, d = self.call("POST", "/ai/message", {"message": "Tôi muốn ăn cơm dưới 50k", "context": None})
        self.assertEqual(code, 200)
        self.assertEqual((d["response_type"], d["needs_backend"]), ("FOOD_MATCH", True))
        self.assertEqual(d["search_query"]["price"], 50000)
        self.assertIsNone(d["response_text"])                 # the backend writes the FOOD_MATCH text
        self.assertNotIn("trace", d)
        self.assertFalse({"bags", "restaurants", "recommendations"} & set(d))
        self.assertIsInstance(d["hard_constraints"], dict)
        self.assertTrue(d["no_match_text"])
        self.assertIn("context", d)

    def test_availability_is_not_decided_by_the_labs_mock_catalog(self):
        """With the Lab's `auto` catalog 'sushi' is NO_MATCH; the service must leave that decision to the backend."""
        _, d = self.call("POST", "/ai/message", {"message": "Tôi muốn ăn sushi", "context": None})
        self.assertEqual((d["response_type"], d["needs_backend"]), ("FOOD_MATCH", True))

    def test_out_of_scope_does_not_search(self):
        _, d = self.call("POST", "/ai/message", {"message": "Hôm nay thời tiết thế nào?", "context": None})
        self.assertFalse(d["needs_backend"])
        self.assertIsNone(d["hard_constraints"])
        self.assertTrue(d["response_text"])

    def test_context_round_trip_keeps_an_allergy(self):
        _, a = self.call("POST", "/ai/message", {"message": "Mình bị dị ứng đậu phộng", "context": None})
        _, b = self.call("POST", "/ai/message", {"message": "Tìm cơm dưới 60k", "context": a["context"]})
        self.assertIn("PEANUT", b["hard_constraints"]["avoid"])
        self.assertEqual(b["hard_constraints"]["kinds"]["PEANUT"], "allergy")

    def test_allergy_without_an_allergen_blocks_everything(self):
        _, a = self.call("POST", "/ai/message", {"message": "Mình bị dị ứng, tìm túi đồ ăn dưới 60k", "context": None})
        self.assertFalse(a["needs_backend"])                 # asks "which food?" first
        self.assertEqual(a["response_key"], "ALLERGY_ASK")

    def test_bad_input_gives_the_safe_error_not_a_crash(self):
        code, d = self.call("POST", "/ai/message", {"message": 123, "context": None})
        self.assertEqual((code, d["response_type"], d["needs_backend"], d["error"]["code"]), (200, "ERROR", False, "INVALID_MESSAGE"))
        _, d = self.call("POST", "/ai/message", {"message": "cơm", "context": "oops"})
        self.assertEqual((d["response_type"], d["error"]["code"]), ("ERROR", "INVALID_CONTEXT"))

    # ---- /filter
    BAGS = [
        {"id": "ok", "name": "Cơm gà", "contents": ["cơm", "gà"], "allergens": {"peanut": False, "seafood": False, "gluten": False, "dairy": False, "egg": False, "spicy": False}},
        {"id": "peanut", "name": "Chè đậu phộng", "contents": ["đậu phộng"], "allergens": {"peanut": True}},
        {"id": "maybe", "name": "Bún", "contents": ["bún"], "allergens": {"peanut": "maybe", "seafood": False}},
        {"id": "unknown", "name": "Túi bất ngờ", "contents": ["bất ngờ"]},
    ]

    def test_filter_removes_every_bag_that_is_not_verified_for_an_allergy(self):
        cons = {"avoid": ["PEANUT"], "kinds": {"PEANUT": "allergy"}, "diet": [], "block_all": False}
        code, d = self.call("POST", "/filter", {"constraints": cons, "candidates": self.BAGS})
        self.assertEqual(code, 200)
        self.assertEqual(d["kept"], ["ok"])
        self.assertEqual({r["id"] for r in d["removed"]}, {"peanut", "maybe", "unknown"})   # "maybe" and unknown are never shown as safe

    def test_taste_avoidance_keeps_unknown_bags_but_flags_them(self):
        cons = {"avoid": ["PEANUT"], "kinds": {"PEANUT": "avoid"}, "diet": [], "block_all": False}
        _, d = self.call("POST", "/filter", {"constraints": cons, "candidates": self.BAGS})
        self.assertNotIn("peanut", d["kept"])
        self.assertIn("unknown", d["unverified"])

    def test_block_all_shows_nothing(self):
        cons = {"avoid": [], "kinds": {}, "diet": [], "block_all": True}
        _, d = self.call("POST", "/filter", {"constraints": cons, "candidates": self.BAGS})
        self.assertEqual(d["kept"], [])

    def test_filter_reads_the_constraints_the_message_endpoint_produced(self):
        _, m = self.call("POST", "/ai/message", {"message": "Mình dị ứng đậu phộng, tìm cơm dưới 60k", "context": None})
        self.assertTrue(m["needs_backend"])
        _, d = self.call("POST", "/filter", {"constraints": m["hard_constraints"], "candidates": self.BAGS})
        self.assertEqual(d["kept"], ["ok"])


if __name__ == "__main__":
    unittest.main()
