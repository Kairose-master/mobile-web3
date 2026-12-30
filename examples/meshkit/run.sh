#!/usr/bin/env bash
# Runs the whole demo on free loopback ports, then stops everything it started.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$here/../.."

pids=()
logs="$(mktemp -d)"
cleanup() {
  for pid in ${pids[@]+"${pids[@]}"}; do kill "$pid" 2>/dev/null || true; done
  for pid in ${pids[@]+"${pids[@]}"}; do wait "$pid" 2>/dev/null || true; done
  rm -rf "$logs"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# read_value <pid> <log> <label>: waits for a "label: value" line from a server.
read_value() {
  local value
  for _ in $(seq 150); do
    value="$(sed -n "s/^$3: *//p" "$2")"
    if [ -n "$value" ]; then echo "$value"; return; fi
    kill -0 "$1" 2>/dev/null || break
    sleep 0.1
  done
  echo "Server did not start:" >&2
  cat "$2" >&2
  return 1
}

[ -d node_modules ] || pnpm install --frozen-lockfile
for package in protocol conformance; do
  dist="packages/$package/dist/index.js"
  if [ ! -f "$dist" ] || [ -n "$(find "packages/$package/src" -newer "$dist" -print -quit)" ]; then
    pnpm build
    break
  fi
done

bash "$here/setup.sh"
python="$here/.venv/bin/python"

PORT=0 node --import tsx examples/partner-server/cli.ts >"$logs/partner" 2>&1 &
pids+=($!)
partner_url="$(read_value "$!" "$logs/partner" "Partner server")"
echo "Partner server:  $partner_url"

# The agent's key is new on every run. The adapter only receives the public half.
caller_seed="$("$python" -c 'import base64, secrets; print(base64.b64encode(secrets.token_bytes(32)).decode())')"
caller_public_key="$(MESHKIT_CALLER_SEED="$caller_seed" "$python" "$here/agent_caller.py" --print-public-key)"

"$python" "$here/partner_mesh_server.py" --port 0 --partner-url "$partner_url" \
  --caller-public-key "$caller_public_key" >"$logs/mesh" 2>&1 &
pids+=($!)
mesh_url="$(read_value "$!" "$logs/mesh" "MeshKit adapter")"
receipt_public_key="$(read_value "$!" "$logs/mesh" "Receipt public key")"
echo "MeshKit adapter: $mesh_url"
echo "Receipt key:     $receipt_public_key (public)"
echo

MESHKIT_CALLER_SEED="$caller_seed" "$python" -u "$here/agent_caller.py" \
  --mesh-url "$mesh_url" --receipt-public-key "$receipt_public_key"
