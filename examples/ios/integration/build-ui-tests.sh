#!/usr/bin/env bash
# Builds the UI test runner without running it. Usage: build-ui-tests.sh [simulator-udid]
set -euo pipefail
source "$(dirname "$0")/common.sh"
mkdir -p "$UI_BUILD"
xcodebuild build-for-testing -quiet \
  -project "$HERE/MW3Demo.xcodeproj" -scheme MW3DemoUITests \
  -destination "platform=iOS Simulator,id=$UDID" \
  -derivedDataPath "$UI_BUILD/DerivedData"
[ -n "$(find_xctestrun)" ] || die "no .xctestrun file was produced"
echo "Built: $(find_xctestrun)"
