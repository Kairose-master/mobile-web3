#!/usr/bin/env bash
# Runs the whole demo on free loopback ports, then stops everything it started.
#   --maroo  settle on the Maroo testnet. Needs ~/.mobile-web3/maroo-testnet.env and spends testnet tOKRW.
set -euo pipefail
maroo=false
case "$*" in
  "") ;;
  --maroo) maroo=true ;;
  *) echo "Usage: $0 [--maroo]" >&2; exit 2 ;;
esac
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

# read_value <pid> <log> <prefix> [<value pattern>]: waits for a line with a value from a server.
read_value() {
  local value
  for _ in $(seq 600); do
    value="$(sed -n "s/^$3 *\(${4:-.*}\).*/\1/p" "$2")"
    if [ -n "$value" ]; then echo "$value"; return; fi
    kill -0 "$1" 2>/dev/null || break
    sleep 0.1
  done
  echo "Server did not start:" >&2
  cat "$2" >&2
  return 1
}

[ -d node_modules ] || pnpm install --frozen-lockfile
packages=(protocol conformance)
if $maroo; then packages+=(web3-settlement); fi
for package in "${packages[@]}"; do
  dist="packages/$package/dist/index.js"
  if [ ! -f "$dist" ] || [ -n "$(find "packages/$package/src" -newer "$dist" -print -quit)" ]; then
    pnpm build
    break
  fi
done

bash "$here/setup.sh"
python="$here/.venv/bin/python"

if $maroo; then
  # Port 0 picks a free port. The script's default, 8788, may belong to another partner.
  # The pool is the one that owner_sign.ts pins; approvals for any other are refused.
  MAROO_CONVERSION_POOL_ADDRESS=0x9139Cb912951d7884Cd35c24ddFbeE37EF54C6BF \
    node --import tsx scripts/maroo-testnet/partner-testnet.ts --port 0 >"$logs/partner" 2>&1 &
  partner_pid=$!
  pids+=("$partner_pid")
  partner_url="$(read_value "$partner_pid" "$logs/partner" "Partner server" "http[^ ]*")"
else
  PORT=0 node --import tsx examples/partner-server/cli.ts >"$logs/partner" 2>&1 &
  pids+=($!)
  partner_url="$(read_value "$!" "$logs/partner" "Partner server:")"
fi
echo "Partner server:  $partner_url"

# The agent's key is new on every run. The adapter only receives the public half.
caller_seed="$("$python" -c 'import base64, secrets; print(base64.b64encode(secrets.token_bytes(32)).decode())')"
caller_public_key="$(MESHKIT_CALLER_SEED="$caller_seed" "$python" "$here/agent_caller.py" --print-public-key)"

"$python" "$here/partner_mesh_server.py" --port 0 --partner-url "$partner_url" \
  --caller-public-key "$caller_public_key" --nonce-db "$logs/nonces.sqlite3" >"$logs/mesh" 2>&1 &
pids+=($!)
mesh_url="$(read_value "$!" "$logs/mesh" "MeshKit adapter:")"
receipt_public_key="$(read_value "$!" "$logs/mesh" "Receipt public key:")"
echo "MeshKit adapter: $mesh_url"
echo "Receipt key:     $receipt_public_key (public)"
echo

agent=("$python" -u "$here/agent_caller.py" --mesh-url "$mesh_url" --receipt-public-key "$receipt_public_key")
if ! $maroo; then
  MESHKIT_CALLER_SEED="$caller_seed" "${agent[@]}"
  exit
fi

result=0
MESHKIT_CALLER_SEED="$caller_seed" "${agent[@]}" --maroo || result=$?
# On SIGTERM the partner waits for running settlements, so its log is complete after this.
kill "$partner_pid" 2>/dev/null || true
wait "$partner_pid" 2>/dev/null || true
echo
echo "Partner log:"
cat "$logs/partner"
settlements="$(grep -c '^settled ' "$logs/partner" || true)"
if [ "$result" -eq 0 ] && [ "$settlements" -ne 1 ]; then
  echo "FAILED: expected exactly 1 settlement transaction, got $settlements" >&2
  result=1
fi
exit "$result"
