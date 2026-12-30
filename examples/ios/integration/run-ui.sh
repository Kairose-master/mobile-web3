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
xcodebuild test-without-building \
  -xctestrun "$(find_xctestrun)" \
  -destination "platform=iOS Simulator,id=$UDID" \
  -parallel-testing-enabled NO \
  -resultBundlePath "$RESULT"
