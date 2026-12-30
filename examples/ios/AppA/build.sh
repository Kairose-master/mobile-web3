#!/bin/bash
# Usage: build.sh [simulator-udid]   Builds the app; installs it when a UDID is given.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="${MW3_BUILD_ROOT:-${TMPDIR:-/tmp}/mobile-web3-ios-build}/AppA/MW3Partner.app"
rm -rf "$app"
mkdir -p "$app"
xcrun --sdk iphonesimulator swiftc -swift-version 5 -O -parse-as-library \
  -module-name MW3Partner -target arm64-apple-ios17.0-simulator \
  "$here"/Sources/*.swift -o "$app/MW3Partner"
cp "$here/Info.plist" "$app/Info.plist"
plutil -lint -s "$app/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
if [[ -n "${1:-}" ]]; then xcrun simctl install "$1" "$app"; fi
echo "$app"
