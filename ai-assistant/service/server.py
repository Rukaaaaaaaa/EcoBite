"""EcoBite AI service - the production-facing HTTP wrapper around the AI Lab pipeline (contract `docs/model-contract.md`, section 6).

    .venv\\Scripts\\python service\\server.py                       # model from ECOBITE_MODEL_DIR (default: models/ecobite-intent-v0)
    set ECOBITE_MODEL_DIR=models\\ecobite-intent-v0.4 & ...         # the model the contract says to integrate
    python service\\server.py --no-model                            # keyword baseline + rules (NO PhoBERT) - explicit opt-in, reported by /health

It is called by the NestJS backend ONLY (never by the mobile app) and is a pure function of (message, context): no database, no user data, no stored
state, nothing is logged from the request (no message text, no allergens). The backend is the source of truth for bags, prices and stock.

Endpoints (JSON, UTF-8):
    GET  /health      -> {status, understander, model_dir, contract_version}
    POST /ai/message  {message, context}          -> contract response (+ `hard_constraints`, `no_match_text`); the AI never searches, never returns bags
    POST /filter      {constraints, candidates}   -> {kept: [ids], removed: [{id, reasons}], unverified: {id: [items]}}   (the final safety filter)

Configuration (environment only; nothing secret is stored in the repository, and no .env file is read by this service):
    ECOBITE_MODEL_DIR               REQUIRED (unless --no-model): the PhoBERT directory (encoder/, heads.pt, meta.json). Relative paths are
                                    resolved against ai-assistant/. There is deliberately NO default here: the Lab's default is the old v0 model.
    ECOBITE_EXPECTED_MODEL_VERSION  recommended: `version` the directory's meta.json must carry (e.g. v0.4); a mismatch stops the start.
                                    An unversioned directory (the old v0) is reported as `unknown` and warned about.
    ECOBITE_VERIFY_MODEL_HASH       1/true: compare the model files with reports/model-<version>-freeze.json (sha256) before starting.
    AI_SERVICE_KEY                  shared secret; when set, every request except /health must carry `X-AI-Key: <value>`.
                                    REQUIRED when AI_SERVICE_HOST is not a loopback address.
    AI_SERVICE_HOST                 bind address, default 127.0.0.1 (the backend runs on the same host; never expose this service publicly)
    AI_SERVICE_PORT                 default 8770
    AI_TIMEOUT_S                    per-message time limit passed to run_stateless_safe, default 5 (PhoBERT on CPU), allowed 0.5 to 60

`python service/server.py --check` validates all of the above (files, version, hashes, key/host rules) and exits 0/2 WITHOUT loading
torch, binding a port or starting anything. Any configuration error stops the start with exit code 2 and says what to fix.
"""

from __future__ import annotations

import argparse
import hashlib
import hmac
import ipaddress
import json
import os
import sys
import threading
from collections.abc import Mapping
from dataclasses import dataclass, field
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
for p in (ROOT, ROOT / "inference", ROOT / "training"):
    sys.path.insert(0, str(p))

from common import safety_filter as SF  # noqa: E402
from pipeline import CONTRACT_VERSION, Pipeline, run_stateless_safe  # noqa: E402
from response_policy import NO_MATCH_TEXT  # noqa: E402

MAX_BODY = 64 * 1024            # a message is at most 500 chars and a context is small; 64 KB leaves room for 100 candidate bags
MAX_CANDIDATES = 100
MODEL_LOCK = threading.Lock()   # one model call at a time (torch is not re-entrant friendly on CPU)


class LockedUnderstander:
    """Serialises predictions of the wrapped understander. `name` is what /health and the trace report."""

    def __init__(self, inner, name: str):
        self.inner, self.name = inner, name

    def predict(self, text: str) -> dict:
        with MODEL_LOCK:
            return self.inner.predict(text)


LOOPBACK_NAMES = {"localhost", "127.0.0.1", "::1"}
MODEL_FILES = ("heads.pt", "meta.json")
TRUE_VALUES = {"1", "true", "yes", "on"}
MIN_KEY_LENGTH = 16


@dataclass
class ServiceConfig:
    host: str = "127.0.0.1"
    port: int = 8770
    key: str = ""
    timeout_s: float = 5.0
    model_dir: Path | None = None
    model_version: str | None = None
    errors: list[str] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def is_loopback(host: str) -> bool:
    """`localhost`, 127.0.0.0/8 and ::1. A wildcard bind (`0.0.0.0`, `::`, empty) is NOT loopback: it listens on every interface."""
    h = host.strip().strip("[]").lower()
    if h in LOOPBACK_NAMES:
        return True
    try:
        return ipaddress.ip_address(h).is_loopback
    except ValueError:
        return False


def sha256_file(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(1024 * 1024), b""):
            digest.update(chunk)
    return digest.hexdigest()


def read_model_version(model_dir: Path) -> str:
    """`version` of the directory's meta.json, or `unknown` (the old v0 model has no such field)."""
    try:
        meta = json.loads((model_dir / "meta.json").read_text(encoding="utf8"))
    except (OSError, ValueError):
        return "unknown"
    version = meta.get("version") if isinstance(meta, dict) else None
    return version if isinstance(version, str) and version else "unknown"


def check_model_hashes(model_dir: Path, version: str, root: Path) -> list[str]:
    """Compares the model files with the sha256 frozen in reports/model-<version>-freeze.json. Returns error messages (empty = verified)."""
    manifest = root / "reports" / f"model-{version}-freeze.json"
    if not manifest.is_file():
        return [f"ECOBITE_VERIFY_MODEL_HASH is set but there is no frozen manifest for version '{version}' ({manifest.name} not found)."]
    try:
        frozen = json.loads(manifest.read_text(encoding="utf8")).get("files", {})
    except (OSError, ValueError):
        return [f"{manifest.name} is not readable JSON."]
    prefix = f"models/{model_dir.name}/"
    entries = {k[len(prefix):]: v for k, v in frozen.items() if isinstance(k, str) and k.startswith(prefix)}
    if not entries:
        return [f"{manifest.name} has no entry for models/{model_dir.name}/."]
    errors = []
    for rel, expected in sorted(entries.items()):
        target = model_dir / rel
        if not target.is_file():
            errors.append(f"model file missing: {rel}")
        elif sha256_file(target) != expected:
            errors.append(f"model file differs from the frozen hash: {rel}")
    return errors


def validate_config(env: Mapping[str, str], no_model: bool = False, root: Path = ROOT) -> ServiceConfig:
    """Every configuration problem, found before anything is loaded or bound. Pure (reads files only). Secrets are never put in messages."""
    cfg = ServiceConfig()
    cfg.host = env.get("AI_SERVICE_HOST", "127.0.0.1").strip()
    cfg.key = env.get("AI_SERVICE_KEY", "")

    try:
        cfg.port = int(env.get("AI_SERVICE_PORT", "8770"))
        if not 1 <= cfg.port <= 65535:
            raise ValueError
    except ValueError:
        cfg.errors.append("AI_SERVICE_PORT must be an integer from 1 to 65535.")
    try:
        cfg.timeout_s = float(env.get("AI_TIMEOUT_S", "5"))
        if not 0.5 <= cfg.timeout_s <= 60:
            raise ValueError
    except ValueError:
        cfg.errors.append("AI_TIMEOUT_S must be a number from 0.5 to 60 (seconds).")

    # --- who may reach the service: the key is mandatory off loopback, advised on it
    if not cfg.host:
        cfg.errors.append("AI_SERVICE_HOST is empty (a wildcard bind needs an explicit address and a key).")
    elif not is_loopback(cfg.host):
        if not cfg.key:
            cfg.errors.append(f"AI_SERVICE_HOST '{cfg.host}' is not a loopback address: AI_SERVICE_KEY is required, otherwise anyone who can reach the port can use the assistant.")
    elif not cfg.key:
        cfg.warnings.append("AI_SERVICE_KEY is not set: the service is unauthenticated (acceptable only because it listens on loopback).")
    if cfg.key and len(cfg.key) < MIN_KEY_LENGTH:
        cfg.warnings.append(f"AI_SERVICE_KEY is shorter than {MIN_KEY_LENGTH} characters; use a long random value outside local development.")

    # --- which model: always explicit
    if no_model:
        if env.get("ECOBITE_MODEL_DIR"):
            cfg.warnings.append("--no-model was given: ECOBITE_MODEL_DIR is ignored and the keyword baseline + rules answer (no PhoBERT).")
        return cfg

    raw = env.get("ECOBITE_MODEL_DIR", "").strip()
    if not raw:
        cfg.errors.append("ECOBITE_MODEL_DIR is required (e.g. models/ecobite-intent-v0.4). There is no default on purpose: the Lab default is the OLD v0 model. Use --no-model to run the keyword baseline deliberately.")
        return cfg
    model_dir = Path(raw)
    model_dir = (model_dir if model_dir.is_absolute() else root / model_dir).resolve()
    if not model_dir.is_dir():
        cfg.errors.append(f"ECOBITE_MODEL_DIR does not exist: {model_dir.name} (resolved against {root.name}/ when relative).")
        return cfg
    cfg.model_dir = model_dir
    missing = [n for n in MODEL_FILES if not (model_dir / n).is_file()] + ([] if (model_dir / "encoder").is_dir() else ["encoder/"])
    if missing:
        cfg.errors.append(f"model directory {model_dir.name} is incomplete, missing: {', '.join(missing)}.")
        return cfg

    cfg.model_version = read_model_version(model_dir)
    expected = env.get("ECOBITE_EXPECTED_MODEL_VERSION", "").strip()
    if expected and cfg.model_version != expected:
        cfg.errors.append(f"model version mismatch: {model_dir.name} reports '{cfg.model_version}' but ECOBITE_EXPECTED_MODEL_VERSION is '{expected}'.")
    elif not expected:
        cfg.warnings.append(f"ECOBITE_EXPECTED_MODEL_VERSION is not set, so nothing proves this is the intended model (found '{cfg.model_version}'). Set it to v0.4.")
    if cfg.model_version == "unknown":
        cfg.warnings.append(f"{model_dir.name} has no version in meta.json: it is the old unversioned v0 model, not the v0.4 the integration contract targets.")
    if env.get("ECOBITE_VERIFY_MODEL_HASH", "").strip().lower() in TRUE_VALUES and not cfg.errors:
        cfg.errors.extend(check_model_hashes(model_dir, cfg.model_version, root))
    return cfg


def load_understander(cfg: ServiceConfig):
    """Returns (understander, info) for a VALID config. A model that fails to load raises: never a silent downgrade to the baseline."""
    if cfg.model_dir is None:                        # only possible with --no-model
        from baseline import KeywordBaseline
        return LockedUnderstander(KeywordBaseline(), "keyword-baseline"), {"understander": "keyword-baseline", "model_dir": None, "model_version": None}
    from predict import EcoBiteAssistant
    bot = EcoBiteAssistant.load(cfg.model_dir)
    return LockedUnderstander(bot, "phobert"), {"understander": "phobert", "model_dir": cfg.model_dir.name, "model_version": cfg.model_version}


def build_message_response(pipeline: Pipeline, body: dict, timeout_s: float) -> dict:
    """The AI answer for one turn. Never raises: failures become the contract's non-searching ERROR response."""
    out = run_stateless_safe(pipeline, body.get("message"), body.get("context"), catalog="has_results", timeout_s=timeout_s)
    out.pop("trace", None)                                  # debug only, never leaves the service
    out["hard_constraints"] = SF.hard_constraints(out) if out.get("needs_backend") else None
    out["no_match_text"] = NO_MATCH_TEXT
    return out


def build_filter_response(body: dict) -> tuple[int, dict]:
    constraints, candidates = body.get("constraints"), body.get("candidates")
    if not isinstance(constraints, dict) or not isinstance(constraints.get("avoid"), list) or not isinstance(constraints.get("kinds"), dict):
        return 400, {"error": "invalid_constraints"}
    if not isinstance(candidates, list) or len(candidates) > MAX_CANDIDATES or not all(isinstance(c, dict) and isinstance(c.get("id"), str) for c in candidates):
        return 400, {"error": "invalid_candidates"}
    cons = {"avoid": [str(a) for a in constraints["avoid"]], "kinds": {str(k): str(v) for k, v in constraints["kinds"].items()},
            "diet": [str(d) for d in constraints.get("diet") or []], "block_all": bool(constraints.get("block_all"))}
    kept, removed = SF.apply(candidates, cons)
    return 200, {"kept": [k["id"] for k in kept], "removed": [{"id": r[0]["id"], "reasons": r[1]} for r in removed],
                 "unverified": {k["id"]: k["unverified_for"] for k in kept if k.get("unverified_for")}}


def make_handler(pipeline: Pipeline, info: dict, key: str, timeout_s: float):
    class Handler(BaseHTTPRequestHandler):
        server_version = "EcoBiteAI/1.0"

        def log_message(self, *args):                # no request logging at all: bodies hold user text and health statements
            return

        def _send(self, code: int, obj: dict) -> None:
            body = json.dumps(obj, ensure_ascii=False, default=list).encode("utf8")
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def _authorised(self) -> bool:
            return not key or hmac.compare_digest(self.headers.get("X-AI-Key", ""), key)

        def _body(self):
            n = int(self.headers.get("Content-Length") or 0)
            if n <= 0 or n > MAX_BODY:
                return None
            try:
                data = json.loads(self.rfile.read(n).decode("utf8"))
            except (ValueError, UnicodeDecodeError):
                return None
            return data if isinstance(data, dict) else None

        def do_GET(self):  # noqa: N802
            if self.path == "/health":
                # Public on purpose and free of secrets: it is how an operator confirms WHICH model is loaded and whether auth is on.
                return self._send(200, {"status": "ok", "contract_version": CONTRACT_VERSION, "auth": bool(key), **info})
            self._send(404, {"error": "not_found"})

        def do_POST(self):  # noqa: N802
            if not self._authorised():
                return self._send(401, {"error": "unauthorised"})
            body = self._body()
            if body is None:
                return self._send(400, {"error": "invalid_body"})
            try:
                if self.path == "/ai/message":
                    return self._send(200, build_message_response(pipeline, body, timeout_s))
                if self.path == "/filter":
                    code, obj = build_filter_response(body)
                    return self._send(code, obj)
            except Exception:                        # noqa: BLE001 - never leak a traceback or user text
                return self._send(500, {"error": "internal_error"})
            self._send(404, {"error": "not_found"})

    return Handler


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--no-model", action="store_true", help="keyword baseline + rules, no PhoBERT (explicit opt-in)")
    ap.add_argument("--check", action="store_true", help="validate the configuration and exit (0 = ok, 2 = errors); starts nothing")
    args = ap.parse_args()

    cfg = validate_config(os.environ, args.no_model)
    for w in cfg.warnings:
        sys.stderr.write(f"WARNING: {w}\n")
    if cfg.errors:
        for e in cfg.errors:
            sys.stderr.write(f"CONFIG ERROR: {e}\n")
        sys.stderr.write("AI service NOT started.\n")
        raise SystemExit(2)
    if args.check:
        what = "keyword baseline + rules (no PhoBERT)" if cfg.model_dir is None else f"model {cfg.model_dir.name} (version {cfg.model_version})"
        print(f"Configuration OK: {what}; listen {cfg.host}:{cfg.port}; auth {'on' if cfg.key else 'OFF'}; timeout {cfg.timeout_s:g}s. Nothing was started.")
        return

    try:
        und, info = load_understander(cfg)
    except Exception as e:                           # noqa: BLE001
        sys.stderr.write(f"AI service NOT started: the model failed to load ({type(e).__name__}). Check the model directory and the torch/transformers install.\n")
        raise SystemExit(2)
    pipeline = Pipeline(und, catalog="has_results")
    try:
        srv = ThreadingHTTPServer((cfg.host, cfg.port), make_handler(pipeline, info, cfg.key, cfg.timeout_s))
    except OSError as e:
        sys.stderr.write(f"AI service NOT started: cannot listen on {cfg.host}:{cfg.port} ({e.strerror or type(e).__name__}). Is another instance already running?\n")
        raise SystemExit(2)
    print(f"EcoBite AI service on http://{cfg.host}:{cfg.port}  understander={info['understander']} model={info['model_dir']} version={info['model_version']} auth={'on' if cfg.key else 'OFF'}", flush=True)
    srv.serve_forever()


if __name__ == "__main__":
    main()
