#!/usr/bin/env bash
# Entry point of `pnpm demo:ios`. Checks Node.js, then runs demo.mjs.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
if ! command -v node >/dev/null 2>&1; then
  echo "error: Node.js was not found. Install Node.js 22.13 or later from https://nodejs.org/ and try again." >&2
  exit 1
fi
exec node "$here/demo.mjs" "$@"
