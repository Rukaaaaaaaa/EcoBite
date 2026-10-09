"""EcoBite AI Model Lab - local test server (standard library only, no Flask).

    .venv\\Scripts\\python lab\\backend\\server.py            # PhoBERT v0.1 + rules, http://127.0.0.1:8765
    python lab\\backend\\server.py --no-model                  # keyword baseline only (no torch needed)

This is an INTERNAL testing tool. It is not part of the EcoBite app or backend, binds to 127.0.0.1 only, has no authentication on purpose,
and stores nothing except the cases a tester adds (evaluation/test-cases/user_added.txt). Conversation state lives in memory.
"""

import argparse
import json
import sys
import threading
import uuid
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlparse

ROOT = Path(__file__).resolve().parent.parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "evaluation", ROOT / "training"):
    sys.path.insert(0, str(p))

import cases as CS  # noqa: E402
from baseline import KeywordBaseline  # noqa: E402
from pipeline import Pipeline, Session  # noqa: E402

FRONTEND = ROOT / "lab" / "frontend"
LOCK = threading.Lock()                     # one model call at a time
SESSIONS: dict[str, Session] = {}
STATE: dict = {"understanders": {}, "model_error": None}


class Cached:
    def __init__(self, inner):
        self.inner, self.cache, self.name = inner, {}, getattr(inner, "name", "phobert-v0.1")

    def predict(self, text):
        if text not in self.cache:
            self.cache[text] = self.inner.predict(text)
        return self.cache[text]


def setup(no_model: bool) -> None:
    STATE["understanders"]["baseline"] = Cached(KeywordBaseline())
    if no_model:
        STATE["model_error"] = "started with --no-model"
        return
    try:
        from predict import EcoBiteAssistant
        STATE["understanders"]["phobert"] = Cached(EcoBiteAssistant.load())
    except Exception as e:  # noqa: BLE001 - say why, keep the Lab usable
        STATE["model_error"] = f"{type(e).__name__}: {e}"


def pipeline_for(name: str, rules: bool) -> Pipeline:
    und = STATE["understanders"].get(name) or STATE["understanders"].get("phobert") or STATE["understanders"]["baseline"]
    return Pipeline(und, use_rules=rules)


def status() -> dict:
    cs = CS.load_all()
    return {"models": sorted(STATE["understanders"]), "model_error": STATE["model_error"], "groups": {"health": [k for k in cs if k.startswith("health_")], "food": [k for k in cs if k.startswith("food_") or k in ("context_v3", "response_actions")]},
            "categories": [{"key": k, "title": CS.CATEGORIES.get(k, k), "cases": len(v), "turns": sum(len(c["turns"]) for c in v)} for k, v in cs.items()]}


def session_of(sid: str | None) -> tuple[str, Session]:
    if not sid or sid not in SESSIONS:
        sid = uuid.uuid4().hex[:10]
        SESSIONS[sid] = Session()
    return sid, SESSIONS[sid]


def run_case_dict(case: dict, pipe: Pipeline) -> dict:
    r = CS.run_case(pipe, case, Session)
    return {"id": r["id"], "category": r["category"], "kind": r["kind"], "title": r["title"], "passed": r["passed"],
            "turns": [{"text": t["text"], "expect": t["expect"], "failures": t["failures"], "out": slim(t["out"])} for t in r["turns"]]}


def slim(out: dict) -> dict:
    return {k: out[k] for k in ("request_class", "subtype", "intent", "confidence", "constraints", "context_operation", "context_ops", "reference", "response_type",
                                "response_key", "response_text", "clarification", "safety_flags", "notices", "needs_backend", "search_query", "health", "warning_text", "response_action", "state", "state_spec", "trace")}


def find_case(cid: str) -> dict | None:
    for cs in CS.load_all().values():
        for c in cs:
            if c["id"] == cid:
                return c
    return None


class Handler(BaseHTTPRequestHandler):
    def log_message(self, fmt, *args):  # quiet
        pass

    def _send(self, code: int, body: bytes, ctype: str = "application/json; charset=utf-8") -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, obj, code: int = 200) -> None:
        self._send(code, json.dumps(obj, ensure_ascii=False, default=list).encode("utf8"))

    def _body(self) -> dict:
        n = int(self.headers.get("Content-Length") or 0)
        return json.loads(self.rfile.read(n).decode("utf8")) if n else {}

    def do_GET(self):  # noqa: N802
        u = urlparse(self.path)
        if u.path in ("/", "/index.html"):
            return self._send(200, (FRONTEND / "index.html").read_bytes(), "text/html; charset=utf-8")
        if u.path == "/api/status":
            return self._json(status())
        if u.path == "/api/cases":
            cat = parse_qs(u.query).get("category", [""])[0]
            cs = CS.load_all().get(cat, [])
            return self._json([{"id": c["id"], "kind": c["kind"], "title": c["title"], "turns": [{"text": t["text"], "expect": t["expect"]} for t in c["turns"]]} for c in cs])
        self._json({"error": "not found"}, 404)

    def do_POST(self):  # noqa: N802
        try:
            b, path = self._body(), urlparse(self.path).path
            if path == "/api/analyze":
                sid, s = session_of(b.get("session_id"))
                if b.get("fresh"):
                    s = SESSIONS[sid] = Session()
                with LOCK:
                    out = pipeline_for(b.get("model", "phobert"), bool(b.get("rules", True))).process(b.get("message", ""), s, b.get("catalog") or "auto")
                return self._json({"session_id": sid, **slim(out), "message": out["message"], "turn": out["turn"]})
            if path == "/api/reset":
                SESSIONS.pop(b.get("session_id"), None)
                return self._json({"ok": True})
            if path == "/api/run-case":
                c = find_case(b.get("id", ""))
                if not c:
                    return self._json({"error": "unknown case"}, 404)
                with LOCK:
                    return self._json(run_case_dict(c, pipeline_for(b.get("model", "phobert"), bool(b.get("rules", True)))))
            if path == "/api/run-category":
                cs = CS.load_all().get(b.get("category", ""), [])
                with LOCK:
                    pipe = pipeline_for(b.get("model", "phobert"), bool(b.get("rules", True)))
                    results = [run_case_dict(c, pipe) for c in cs]
                return self._json({"category": b.get("category"), "total": len(results), "passed": sum(r["passed"] for r in results), "results": results})
            if path == "/api/run-group":          # several categories at once: RUN HEALTH TESTS, RUN NONE, RUN WARNING ...
                allc = CS.load_all()
                cats = [c for c in b.get("categories", []) if c in allc]
                summary, failed = [], []
                with LOCK:
                    pipe = pipeline_for(b.get("model", "phobert"), bool(b.get("rules", True)))
                    for cat in cats:
                        rs = [run_case_dict(c, pipe) for c in allc[cat]]
                        summary.append({"category": cat, "title": CS.CATEGORIES.get(cat, cat), "total": len(rs), "passed": sum(r["passed"] for r in rs)})
                        failed += [r for r in rs if not r["passed"]]
                return self._json({"summary": summary, "results": failed})
            if path == "/api/run-all":
                summary = []
                with LOCK:
                    pipe = pipeline_for(b.get("model", "phobert"), bool(b.get("rules", True)))
                    for cat, cs in CS.load_all().items():
                        rs = [CS.run_case(pipe, c, Session) for c in cs]
                        summary.append({"category": cat, "title": CS.CATEGORIES.get(cat, cat), "total": len(rs), "passed": sum(r["passed"] for r in rs)})
                return self._json({"summary": summary})
            if path == "/api/add-case":
                text, expect = (b.get("text") or "").strip(), (b.get("expect") or "").strip()
                if not text or "=>" in text or "\n" in text or not expect:
                    return self._json({"error": "need a one-line text without '=>' and an expectation like resp=OUT_OF_SCOPE"}, 400)
                CS.parse_text(f"{text} => {expect}", "user_added")        # validates the format
                with open(CS.CASE_DIR / "user_added.txt", "a", encoding="utf8", newline="\n") as f:
                    f.write(f"{text} => {expect}\n")
                return self._json({"ok": True})
            self._json({"error": "not found"}, 404)
        except Exception as e:  # noqa: BLE001 - a bad request must not kill the lab
            self._json({"error": f"{type(e).__name__}: {e}"}, 400)


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--port", type=int, default=8765)
    ap.add_argument("--no-model", action="store_true")
    a = ap.parse_args()
    setup(a.no_model)
    print(f"EcoBite AI Model Lab: http://127.0.0.1:{a.port}   models: {sorted(STATE['understanders'])}   {('NOTE: ' + STATE['model_error']) if STATE['model_error'] else ''}")
    ThreadingHTTPServer(("127.0.0.1", a.port), Handler).serve_forever()


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
