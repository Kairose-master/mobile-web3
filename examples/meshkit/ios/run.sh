#!/usr/bin/env bash
# Runs the Swift agent against the Python adapter and the simulated partner on free
# loopback ports, then stops everything it started. Uses macOS only, no simulator.
set -euo pipefail
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
example="$(dirname "$here")"
cd "$here/../../.."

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
  for _ in $(seq 300); do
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

bash "$example/setup.sh"
python="$example/.venv/bin/python"
bash "$here/fetch-meshkit.sh"
swift build --package-path "$here" --product mw3-meshkit-agent
agent="$(swift build --package-path "$here" --show-bin-path)/mw3-meshkit-agent"

PORT=0 node --import tsx examples/partner-server/cli.ts >"$logs/partner" 2>&1 &
pids+=($!)
partner_url="$(read_value "$!" "$logs/partner" "Partner server")"
echo "Partner server:  $partner_url"

# The agent's key is new on every run. The adapter only receives the public half.
caller_seed="$(openssl rand -base64 32)"
caller_public_key="$(MESHKIT_CALLER_SEED="$caller_seed" "$agent" --print-public-key)"

"$python" "$example/partner_mesh_server.py" --port 0 --partner-url "$partner_url" \
  --caller-public-key "$caller_public_key" >"$logs/mesh" 2>&1 &
pids+=($!)
mesh_url="$(read_value "$!" "$logs/mesh" "MeshKit adapter")"
receipt_public_key="$(read_value "$!" "$logs/mesh" "Receipt public key")"
echo "MeshKit adapter: $mesh_url"
echo "Receipt key:     $receipt_public_key (public)"

run_agent() {
  MESHKIT_CALLER_SEED="$caller_seed" "$agent" "$@" --mesh-url "$mesh_url" --receipt-public-key "$receipt_public_key"
}
# json_field <expression>: reads a field of the JSON on stdin.
json_field() { node -p "JSON.parse(require('fs').readFileSync(0, 'utf8')).$1"; }

printf '\nFlow\n'
run_agent flow

printf '\nSeparate commands\n'
run_agent discover >/dev/null
echo "discover: ok"
run_agent quote --amount-in 2000 >"$logs/quote.json"
echo "quote:    $(json_field status <"$logs/quote.json")"
json_field result.quote_json <"$logs/quote.json" | node --import tsx examples/meshkit/owner_sign.ts >"$logs/request.json"
run_agent convert "$logs/request.json" --idempotency-key demo-retry >"$logs/first.json"
echo "convert:  $(json_field result.state <"$logs/first.json")"
# Retrying with the same key, now from stdin, must return the original conversion.
run_agent convert - --idempotency-key demo-retry <"$logs/request.json" >"$logs/second.json"
[ "$(json_field result.receipt_id <"$logs/first.json")" = "$(json_field result.receipt_id <"$logs/second.json")" ]
echo "retry:    same partner receipt"
run_agent status "$(json_field result.conversion_id <"$logs/first.json")" >"$logs/status.json"
echo "status:   $(json_field result.state <"$logs/status.json")"
if run_agent quote --amount-in 0 >"$logs/refused.json"; then
  echo "expected a refused quote to exit non-zero" >&2
  exit 1
fi
echo "bad quote: $(json_field status <"$logs/refused.json") ($(json_field result.error_code <"$logs/refused.json"))"
echo "All commands behaved as expected."
