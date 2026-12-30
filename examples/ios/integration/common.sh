# Shared settings, sourced by the other scripts.
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
IOS_DIR="$(dirname "$HERE")"
SIM_NAME="${MW3_SIM_NAME:-mobile-web3 Demo}"
UDID="${1:-${MW3_UDID:-}}"
BUILD_ROOT="${MW3_BUILD_ROOT:-${TMPDIR:-/tmp}/mobile-web3-ios-build}"
APP_A="$BUILD_ROOT/AppA/MW3Partner.app"
APP_B="$BUILD_ROOT/AppB/MW3Wallet.app"
UI_BUILD="$BUILD_ROOT/integration"
SERVER="${MW3_SERVER:-http://127.0.0.1:8788}"

die() { echo "error: $*" >&2; exit 1; }

if [ -z "$UDID" ]; then
  UDID="$(xcrun simctl list devices available | grep -F "$SIM_NAME (" | grep -oE '[0-9A-F]{8}(-[0-9A-F]{4}){3}-[0-9A-F]{12}' | head -1 || true)"
  [ -n "$UDID" ] || die "no simulator named '$SIM_NAME'; pass a UDID as the first argument"
fi

find_xctestrun() {
  find "$UI_BUILD/DerivedData/Build/Products" -maxdepth 1 -name '*.xctestrun' 2>/dev/null | head -1
}

preflight() {
  [ -d "$APP_A" ] || die "missing $APP_A; run build-all.sh"
  [ -d "$APP_B" ] || die "missing $APP_B; run build-all.sh"
  [ -n "$(find_xctestrun)" ] || die "UI test runner is not built; run build-ui-tests.sh"
  xcrun simctl list devices | grep -F "$UDID" | grep -q Booted || die "simulator $UDID is not booted"
  curl -fsS --max-time 5 "$SERVER/demo/state" >/dev/null || die "demo server is not responding at $SERVER"
}
