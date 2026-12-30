#!/usr/bin/env bash
# Builds both apps. Usage: build-all.sh [simulator-udid]
set -euo pipefail
source "$(dirname "$0")/common.sh"
for app in AppA AppB; do
  [ -f "$IOS_DIR/$app/build.sh" ] || die "missing $IOS_DIR/$app/build.sh"
  echo "==> Building $app"
  bash "$IOS_DIR/$app/build.sh" "$UDID"
done
[ -d "$APP_A" ] || die "App A build did not produce $APP_A"
[ -d "$APP_B" ] || die "App B build did not produce $APP_B"
echo "Built: $APP_A"
echo "Built: $APP_B"
