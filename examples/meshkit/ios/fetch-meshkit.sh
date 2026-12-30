#!/usr/bin/env bash
# Checks out MeshKit at its pinned commit into .meshkit-src (gitignored).
# SwiftPM cannot depend on a package in a subdirectory of a Git repository, and MeshKit
# has no tags, so Package.swift uses this checkout by path.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")"

repository="https://github.com/Q00/meshkit.git"
commit="44a364c03c5651d260c5b11fc06ce5747d8ac252"  # Same commit as ../requirements.txt.
src=".meshkit-src"

fail() { echo "fetch-meshkit: $1" >&2; exit 1; }

[ -d "$src/.git" ] || git init --quiet "$src"
if [ "$(git -C "$src" rev-parse --quiet --verify HEAD || true)" != "$commit" ]; then
  git -C "$src" fetch --quiet --depth 1 "$repository" "$commit"
  git -C "$src" -c advice.detachedHead=false checkout --quiet --detach "$commit"
fi

[ "$(git -C "$src" rev-parse HEAD)" = "$commit" ] || fail "$src is not at $commit"
[ -z "$(git -C "$src" status --porcelain)" ] || fail "$src has local changes; delete it and run this again"
[ "$(head -n 1 "$src/LICENSE")" = "MIT License" ] || fail "LICENSE is not the MIT License"
grep -q "Permission is hereby granted, free of charge" "$src/LICENSE" || fail "LICENSE is not the MIT License"
[ -f "$src/meshkit-ios/Package.swift" ] || fail "meshkit-ios/Package.swift is missing"

echo "MeshKit: $commit (MIT License)"
