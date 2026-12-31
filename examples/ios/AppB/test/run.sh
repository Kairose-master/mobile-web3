#!/bin/bash
# Usage: test/run.sh <booted simulator UDID>   (run build.sh first; needs packages/protocol/dist)
#        test/run.sh --macos                   (no simulator or app build; needs packages/protocol/dist)
# MW3_WALLET_NETWORK selects the network to test, as in build.sh.
set -euo pipefail
cd "$(dirname "$0")/.."
source ./network.sh
TARGET="${1:?simulator UDID or --macos required}"
if [[ "$TARGET" = --macos ]]; then
  OUT="$(mktemp -d)"
  trap 'rm -rf "$OUT"' EXIT
  SCRIPT="$OUT/signer.js"
  node signer/bundle.mjs "$SCRIPT" "$OUT/licenses.txt"
  SDK=macosx TRIPLE="$(uname -m)-apple-macos14.0"
else
  OUT="${MW3_BUILD_ROOT:-${TMPDIR:-/tmp}/mobile-web3-ios-build}/AppB"
  SCRIPT="$OUT/MW3Wallet.app/signer.js"
  SDK=iphonesimulator TRIPLE=arm64-apple-ios17.0-simulator
fi
xcrun --sdk "$SDK" swiftc Sources/Protocol.swift Sources/Signer.swift test/main.swift \
  -swift-version 5 -enable-bare-slash-regex "$NETWORK_FLAG" -target "$TRIPLE" -o "$OUT/signer-test"
../../../node_modules/.bin/tsx test/verify.ts "$TARGET" "$OUT/signer-test" "$SCRIPT" "$NETWORK"
