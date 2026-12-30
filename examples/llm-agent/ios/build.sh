#!/bin/bash
# Usage: build.sh [simulator-udid]   Builds MW3AgentPartner.app (and installs if UDID is given).
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="/tmp/mobile-web3-llm-agent-build/AppA/MW3AgentPartner.app"
rm -rf "$app"
mkdir -p "$app"
xcrun --sdk iphonesimulator swiftc -swift-version 5 -O -parse-as-library \
  -module-name MW3AgentPartner -target arm64-apple-ios17.0-simulator \
  "$here"/Sources/*.swift -o "$app/MW3AgentPartner"
cp "$here/Info.plist" "$app/Info.plist"
plutil -lint -s "$app/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
if [[ -n "${1:-}" ]]; then xcrun simctl install "$1" "$app"; fi
echo "$app"
