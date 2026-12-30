#!/usr/bin/env bash
# Creates examples/meshkit/.venv with MeshKit from its pinned upstream commit.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

command -v uv >/dev/null || { echo "uv is required: https://docs.astral.sh/uv/" >&2; exit 1; }
[ -x .venv/bin/python ] || uv venv --quiet --python 3.13 .venv
uv pip install --quiet --python .venv/bin/python -r requirements.txt
.venv/bin/python -c 'import meshkit; print("MeshKit:", meshkit.__file__)'
