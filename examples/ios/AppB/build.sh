#!/bin/bash
# Builds MW3Wallet.app for the iOS Simulator.
# With a simulator UDID as the first argument, also installs it there.
set -euo pipefail
export PATH="$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")"

OUT=/tmp/mobile-web3-ios-build/AppB
APP="$OUT/MW3Wallet.app"
rm -rf "$APP"
mkdir -p "$APP"

node signer/bundle.mjs "$APP/signer.js" THIRD_PARTY_LICENSES.txt
cp Info.plist THIRD_PARTY_LICENSES.txt "$APP/"
printf 'APPL????' > "$APP/PkgInfo"

# The Simulator reads entitlements from this section; Keychain access needs them.
xcrun --sdk iphonesimulator swiftc Sources/*.swift \
  -parse-as-library -swift-version 5 -enable-bare-slash-regex -O \
  -target arm64-apple-ios17.0-simulator \
  -module-name MW3Wallet -o "$APP/MW3Wallet" \
  -Xlinker -sectcreate -Xlinker __TEXT -Xlinker __entitlements -Xlinker Simulator.entitlements

codesign --force --sign - --timestamp=none "$APP"
codesign --verify --strict "$APP"
echo "Built $APP"

if [[ -n "${1:-}" ]]; then
  xcrun simctl install "$1" "$APP"
  echo "Installed on $1"
fi
