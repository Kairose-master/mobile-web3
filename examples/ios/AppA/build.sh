#!/bin/bash
# Usage: build.sh [simulator-udid]   Builds the app; installs it when a UDID is given.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
app="${MW3_BUILD_ROOT:-${TMPDIR:-/tmp}/mobile-web3-ios-build}/AppA/MW3Partner.app"
rm -rf "$app"
mkdir -p "$app"
swiftc=(xcrun --sdk iphonesimulator swiftc -swift-version 5 -O -parse-as-library
  -target arm64-apple-ios17.0-simulator)
mesh_flags=()
if [[ "${MW3_MESHKIT:-0}" == 1 ]]; then
  mesh="$here/../../meshkit/ios"
  src="$mesh/.meshkit-src/meshkit-ios/Sources/MeshKit"
  if [[ ! -d "$src" ]]; then
    echo 'Run examples/meshkit/ios/fetch-meshkit.sh before building the MeshKit variant.' >&2
    exit 1
  fi
  modules="$(dirname "$app")/meshkit-modules"
  mkdir -p "$modules"
  "${swiftc[@]}" -whole-module-optimization -emit-library -static -emit-module -module-name MeshKit \
    -emit-module-path "$modules/MeshKit.swiftmodule" "$src"/*.swift -o "$modules/libMeshKit.a"
  "${swiftc[@]}" -whole-module-optimization -emit-library -static -emit-module -module-name MW3MeshKitClient -I "$modules" \
    -emit-module-path "$modules/MW3MeshKitClient.swiftmodule" \
    "$mesh"/Sources/MW3MeshKitClient/*.swift -o "$modules/libMW3MeshKitClient.a"
  cp "$mesh/.meshkit-src/LICENSE" "$app/MeshKit-LICENSE.txt"
  mesh_flags=(-D MW3_MESHKIT -I "$modules" -L "$modules" -lMW3MeshKitClient -lMeshKit)
fi
"${swiftc[@]}" -module-name MW3Partner ${mesh_flags[@]+"${mesh_flags[@]}"} \
  "$here"/Sources/*.swift -o "$app/MW3Partner"
cp "$here/Info.plist" "$app/Info.plist"
plutil -lint -s "$app/Info.plist"
codesign --force --sign - "$app"
codesign --verify --strict "$app"
if [[ -n "${1:-}" ]]; then xcrun simctl install "$1" "$app"; fi
echo "$app"
