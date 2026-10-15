"""Startup configuration of service/server.py: what must stop the service from starting, and what only warns.

No server is started, no model is loaded and torch is not needed: `validate_config` only reads files, and the `--check` runs below start nothing.
Run from ai-assistant/:  python -m unittest discover -s tests -p test_service_config.py -v
"""

import hashlib
import json
import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "service"))

import server as S  # noqa: E402

SECRET = "s3cr3t-value-that-must-never-be-echoed-1234"


def make_model(root: Path, name: str = "ecobite-intent-v0.4", version: str | None = "v0.4") -> Path:
    d = root / "models" / name
    (d / "encoder").mkdir(parents=True)
    (d / "heads.pt").write_bytes(b"heads")
    (d / "meta.json").write_text(json.dumps({"version": version} if version else {"base_model": "x"}), encoding="utf8")
    return d


def env(**kw) -> dict:
    base = {"AI_SERVICE_KEY": SECRET, "ECOBITE_MODEL_DIR": "models/ecobite-intent-v0.4", "ECOBITE_EXPECTED_MODEL_VERSION": "v0.4"}
    base.update({k: v for k, v in kw.items() if v is not None})
    return {k: v for k, v in base.items() if not (k in kw and kw[k] is None)}


class Config(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.root = Path(self._tmp.name)
        self.addCleanup(self._tmp.cleanup)

    def check(self, e: dict, no_model: bool = False):
        return S.validate_config(e, no_model, self.root)

    # ---- the model is always chosen explicitly
    def test_a_good_v04_configuration_has_no_errors_and_reports_the_version(self):
        make_model(self.root)
        cfg = self.check(env())
        self.assertEqual(cfg.errors, [])
        self.assertEqual((cfg.model_dir.name, cfg.model_version), ("ecobite-intent-v0.4", "v0.4"))

    def test_no_model_dir_is_an_error_not_a_silent_default_to_the_old_v0(self):
        cfg = self.check(env(ECOBITE_MODEL_DIR=None))
        self.assertTrue(any("ECOBITE_MODEL_DIR is required" in e and "OLD v0" in e for e in cfg.errors), cfg.errors)

    def test_missing_directory_and_incomplete_directory_are_errors(self):
        self.assertTrue(any("does not exist" in e for e in self.check(env()).errors))
        d = make_model(self.root)
        (d / "heads.pt").unlink()
        (d / "encoder").rmdir()
        errors = self.check(env()).errors
        self.assertTrue(any("heads.pt" in e and "encoder/" in e for e in errors), errors)

    def test_version_mismatch_stops_the_start(self):
        make_model(self.root, version="v0.3")
        cfg = self.check(env())
        self.assertTrue(any("version mismatch" in e and "v0.3" in e and "v0.4" in e for e in cfg.errors), cfg.errors)

    def test_the_old_unversioned_v0_is_reported_and_cannot_pass_as_v04(self):
        make_model(self.root, name="ecobite-intent-v0", version=None)
        cfg = self.check(env(ECOBITE_MODEL_DIR="models/ecobite-intent-v0"))
        self.assertEqual(cfg.model_version, "unknown")
        self.assertTrue(any("version mismatch" in e for e in cfg.errors))
        loose = self.check(env(ECOBITE_MODEL_DIR="models/ecobite-intent-v0", ECOBITE_EXPECTED_MODEL_VERSION=None))
        self.assertEqual(loose.errors, [])
        self.assertTrue(any("old unversioned v0" in w for w in loose.warnings), loose.warnings)

    def test_without_an_expected_version_nothing_proves_the_model_so_it_warns(self):
        make_model(self.root)
        cfg = self.check(env(ECOBITE_EXPECTED_MODEL_VERSION=None))
        self.assertEqual(cfg.errors, [])
        self.assertTrue(any("ECOBITE_EXPECTED_MODEL_VERSION is not set" in w for w in cfg.warnings))

    def test_relative_paths_resolve_against_the_ai_assistant_root_not_the_cwd(self):
        make_model(self.root)
        old = os.getcwd()
        os.chdir(tempfile.gettempdir())
        try:
            self.assertEqual(self.check(env()).errors, [])
        finally:
            os.chdir(old)

    def test_no_model_needs_no_directory_and_warns_when_one_is_set(self):
        self.assertEqual(self.check(env(ECOBITE_MODEL_DIR=None), no_model=True).errors, [])
        cfg = self.check(env(), no_model=True)
        self.assertEqual((cfg.errors, cfg.model_dir), ([], None))
        self.assertTrue(any("--no-model" in w for w in cfg.warnings))

    # ---- frozen hashes
    def freeze(self, model: Path, tamper: bool = False):
        files = {f"models/{model.name}/{p.relative_to(model).as_posix()}": hashlib.sha256(p.read_bytes()).hexdigest() for p in model.rglob("*") if p.is_file()}
        if tamper:
            files[f"models/{model.name}/heads.pt"] = "0" * 64
        (self.root / "reports").mkdir(exist_ok=True)
        (self.root / "reports" / "model-v0.4-freeze.json").write_text(json.dumps({"files": files}), encoding="utf8")

    def test_hash_verification_passes_for_the_frozen_files_and_fails_for_a_changed_one(self):
        model = make_model(self.root)
        self.freeze(model)
        self.assertEqual(self.check(env(ECOBITE_VERIFY_MODEL_HASH="1")).errors, [])
        self.freeze(model, tamper=True)
        errors = self.check(env(ECOBITE_VERIFY_MODEL_HASH="1")).errors
        self.assertTrue(any("differs from the frozen hash: heads.pt" in e for e in errors), errors)

    def test_hash_verification_without_a_manifest_is_an_error_not_a_pass(self):
        make_model(self.root)
        self.assertTrue(any("no frozen manifest" in e for e in self.check(env(ECOBITE_VERIFY_MODEL_HASH="true")).errors))

    # ---- who may reach the service
    def test_loopback_detection(self):
        for h in ("127.0.0.1", "localhost", "::1", "[::1]", "127.1.2.3"):
            self.assertTrue(S.is_loopback(h), h)
        for h in ("0.0.0.0", "::", "", "192.168.1.5", "example.com", "10.0.0.2"):
            self.assertFalse(S.is_loopback(h), h)

    def test_off_loopback_without_a_key_is_refused(self):
        make_model(self.root)
        for host in ("0.0.0.0", "192.168.1.5"):
            errors = self.check(env(AI_SERVICE_HOST=host, AI_SERVICE_KEY=None)).errors
            self.assertTrue(any("AI_SERVICE_KEY is required" in e for e in errors), (host, errors))
        self.assertEqual(self.check(env(AI_SERVICE_HOST="0.0.0.0")).errors, [])    # with a key it may listen

    def test_loopback_without_a_key_only_warns(self):
        make_model(self.root)
        cfg = self.check(env(AI_SERVICE_KEY=None))
        self.assertEqual(cfg.errors, [])
        self.assertTrue(any("unauthenticated" in w for w in cfg.warnings))

    def test_a_short_key_warns_and_the_key_is_never_echoed(self):
        make_model(self.root)
        cfg = self.check(env(AI_SERVICE_KEY="short"))
        self.assertTrue(any("shorter than" in w for w in cfg.warnings))
        for e in (env(), env(AI_SERVICE_HOST="0.0.0.0", AI_SERVICE_KEY=None), env(AI_SERVICE_PORT="x")):
            cfg = self.check(e)
            for message in cfg.errors + cfg.warnings:
                self.assertNotIn(SECRET, message)

    def test_port_and_timeout_are_validated(self):
        make_model(self.root)
        for port in ("abc", "0", "70000"):
            self.assertTrue(any("AI_SERVICE_PORT" in e for e in self.check(env(AI_SERVICE_PORT=port)).errors), port)
        for timeout in ("abc", "0", "0.1", "61"):
            self.assertTrue(any("AI_TIMEOUT_S" in e for e in self.check(env(AI_TIMEOUT_S=timeout)).errors), timeout)
        self.assertEqual(self.check(env(AI_SERVICE_PORT="8771", AI_TIMEOUT_S="8")).errors, [])


REAL_V04 = ROOT / "models" / "ecobite-intent-v0.4"


class CheckFlag(unittest.TestCase):
    """`server.py --check` as an operator runs it: a separate process that validates and exits; it starts no server and loads no model."""

    def run_check(self, **extra_env):
        e = {k: v for k, v in os.environ.items() if not k.startswith(("AI_", "ECOBITE_"))}
        e.update(extra_env)
        return subprocess.run([sys.executable, str(ROOT / "service" / "server.py"), "--check"], capture_output=True, text=True, env=e, cwd=tempfile.gettempdir(), timeout=60)

    def test_missing_model_configuration_exits_2_with_a_readable_message(self):
        r = self.run_check(AI_SERVICE_KEY=SECRET)
        self.assertEqual(r.returncode, 2)
        self.assertIn("CONFIG ERROR: ECOBITE_MODEL_DIR is required", r.stderr)
        self.assertIn("AI service NOT started", r.stderr)
        self.assertNotIn(SECRET, r.stdout + r.stderr)

    def test_off_loopback_without_a_key_exits_2(self):
        r = self.run_check(AI_SERVICE_HOST="0.0.0.0", ECOBITE_MODEL_DIR="models/ecobite-intent-v0.4")
        self.assertEqual(r.returncode, 2)
        self.assertIn("AI_SERVICE_KEY is required", r.stderr)

    @unittest.skipUnless((REAL_V04 / "heads.pt").exists(), "the v0.4 weights are not on this machine")
    def test_the_real_v04_directory_passes_and_says_so(self):
        r = self.run_check(AI_SERVICE_KEY=SECRET, ECOBITE_MODEL_DIR="models/ecobite-intent-v0.4", ECOBITE_EXPECTED_MODEL_VERSION="v0.4")
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn("Configuration OK: model ecobite-intent-v0.4 (version v0.4)", r.stdout)
        self.assertIn("Nothing was started", r.stdout)

    @unittest.skipUnless((ROOT / "models" / "ecobite-intent-v0" / "heads.pt").exists(), "the v0 weights are not on this machine")
    def test_the_old_v0_cannot_pass_when_v04_is_expected(self):
        r = self.run_check(AI_SERVICE_KEY=SECRET, ECOBITE_MODEL_DIR="models/ecobite-intent-v0", ECOBITE_EXPECTED_MODEL_VERSION="v0.4")
        self.assertEqual(r.returncode, 2)
        self.assertIn("version mismatch", r.stderr)


if __name__ == "__main__":
    unittest.main()
