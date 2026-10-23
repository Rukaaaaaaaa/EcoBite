"""Authenticated, Torch-free deployment of the verified v0.4 ONNX artifact."""
import argparse
import json
import os
from pathlib import Path
from http.server import ThreadingHTTPServer

import server as S

ARTIFACT = S.ROOT / 'artifacts' / 'ecobite-intent-v0.4-onnx'
MANIFEST = S.ROOT / 'reports' / 'model-v0.4-onnx.json'


def validate_artifact(directory=ARTIFACT, manifest_path=MANIFEST):
    manifest = json.loads(manifest_path.read_text(encoding='utf8'))
    if manifest.get('version') != 'v0.4' or manifest.get('format') != 'onnx-fp16-storage-fp32-compute':
        raise ValueError('Unsupported deployment model version or format')
    files = manifest.get('files', {})
    if 'model.onnx' not in files or not any(name.startswith('tokenizer/') for name in files):
        raise ValueError('Incomplete artifact manifest')
    for name, expected in files.items():
        path = (directory / name).resolve()
        if not path.is_relative_to(directory.resolve()):
            raise ValueError('Invalid artifact path')
        if not path.is_file() or S.sha256_file(path) != expected:
            raise ValueError(f'Model artifact missing or checksum mismatch: {name}')
    return manifest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    # Reuse the HTTP service's network/key/timeout validation, never its baseline.
    env = dict(os.environ)
    env['AI_SERVICE_HOST'] = env.get('AI_SERVICE_HOST', '0.0.0.0')
    env['AI_SERVICE_PORT'] = env.get('PORT', env.get('AI_SERVICE_PORT', '10000'))
    cfg = S.validate_config(env, no_model=True)
    if len(cfg.key) < 32:
        cfg.errors.append('AI_SERVICE_KEY must contain at least 32 characters')
    if cfg.errors:
        raise SystemExit('; '.join(cfg.errors))
    validate_artifact()
    if args.check:
        print('Verified v0.4 ONNX artifact; authenticated HTTP configuration valid.')
        return
    from onnx_understander import OnnxUnderstander
    understander = S.LockedUnderstander(OnnxUnderstander(ARTIFACT), 'phobert-onnx-fp16-storage')
    # Exercise the inference allocation peak before announcing readiness.
    understander.predict('Tôi muốn ăn cơm dưới 50k')
    print('Model inference warm-up passed.', flush=True)
    info = {'understander': understander.name, 'model_dir': ARTIFACT.name, 'model_version': 'v0.4'}
    pipeline = S.Pipeline(understander, catalog='has_results')
    http = ThreadingHTTPServer((cfg.host, cfg.port), S.make_handler(pipeline, info, cfg.key, cfg.timeout_s))
    print(f'EcoBite AI ready: v0.4 ONNX; auth on; port {cfg.port}', flush=True)
    http.serve_forever()


if __name__ == '__main__':
    main()
