#!/usr/bin/env bash
set -euo pipefail
artifact=ai-assistant/artifacts/ecobite-intent-v0.4-onnx/model.onnx
if [ "$(wc -c < "$artifact")" -lt 1000000 ]; then
  git lfs pull --include="${artifact}"
fi
python -m pip install --no-cache-dir -r ai-assistant/service/requirements-onnx.txt
python ai-assistant/service/onnx_start.py --check
