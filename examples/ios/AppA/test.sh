#!/bin/bash
# Runs the protocol and state-machine tests natively on macOS with a stub transport.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
xcrun --sdk macosx swiftc -swift-version 5 -module-name PartnerTests \
  "$here/Sources/Protocol.swift" "$here/Sources/PartnerModel.swift" "$here/Tests/main.swift" -o "$out/tests"
"$out/tests"
