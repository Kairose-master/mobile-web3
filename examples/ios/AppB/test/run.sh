#!/bin/bash
# Usage: test/run.sh <booted simulator UDID>   (run build.sh first; needs packages/protocol/dist)
set -euo pipefail
export PATH="$HOME/.local/bin:$HOME/.local/node/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd "$(dirname "$0")/.."
UDID="${1:?simulator UDID required}"
OUT=/tmp/mobile-web3-ios-build/AppB
xcrun --sdk iphonesimulator swiftc Sources/Protocol.swift Sources/Signer.swift test/main.swift \
  -swift-version 5 -enable-bare-slash-regex -target arm64-apple-ios17.0-simulator -o "$OUT/signer-test"
../../../node_modules/.bin/tsx test/verify.ts "$UDID" "$OUT/signer-test" "$OUT/MW3Wallet.app/signer.js"
