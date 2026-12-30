#!/usr/bin/env bash
# Installs both apps and runs the prebuilt UI test. Usage: run-ui.sh [simulator-udid]
set -euo pipefail
source "$(dirname "$0")/common.sh"
preflight
xcrun simctl install "$UDID" "$APP_B"
xcrun simctl install "$UDID" "$APP_A"
RESULT="$UI_BUILD/results/$(date +%Y%m%d-%H%M%S).xcresult"
mkdir -p "$(dirname "$RESULT")"
export TEST_RUNNER_MW3_SERVER="$SERVER"
export TEST_RUNNER_MW3_PAUSE="${MW3_PAUSE:-2.5}"
echo "Result bundle: $RESULT"
status=0
xcodebuild test-without-building \
  -xctestrun "$(find_xctestrun)" \
  -destination "platform=iOS Simulator,id=$UDID" \
  -parallel-testing-enabled NO \
  -resultBundlePath "$RESULT" || status=$?

if [[ -n "${MW3_UI_EVIDENCE:-}" && -d "$RESULT" ]]; then
  screenshots="$MW3_UI_EVIDENCE/screenshots"
  mkdir -p "$screenshots"
  xcrun xcresulttool export attachments --path "$RESULT" --output-path "$screenshots" --filter '*.png' || exit 1
  if [[ "$status" -eq 0 ]] && ! compgen -G "$screenshots/*.png" >/dev/null; then
    die "UI test passed but no screenshots were exported"
  fi
fi
exit "$status"
