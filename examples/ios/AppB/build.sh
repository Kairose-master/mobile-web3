#!/bin/bash
# Builds MW3Wallet.app for the iOS Simulator.
# With a simulator UDID as the first argument, also installs it there.
set -euo pipefail
cd "$(dirname "$0")"

OUT="${MW3_BUILD_ROOT:-${TMPDIR:-/tmp}/mobile-web3-ios-build}/AppB"
APP="$OUT/MW3Wallet.app"
rm -rf "$APP"
mkdir -p "$APP"

# With MW3_BUILD_ROOT set, the build does not write to the repository.
LICENSES="$PWD/THIRD_PARTY_LICENSES.txt"
[[ -z "${MW3_BUILD_ROOT:-}" ]] || LICENSES="$APP/THIRD_PARTY_LICENSES.txt"
node signer/bundle.mjs "$APP/signer.js" "$LICENSES"
[[ "$LICENSES" = "$APP/"* ]] || cp "$LICENSES" "$APP/"
cp Info.plist "$APP/"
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
