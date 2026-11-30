#!/usr/bin/env bash
#
# Bumps the patch version once and updates both the installed desktop app
# (Nix profile) and the Android phone (release APK over ADB).
#
#   npm run install:all
#   npm run install:all -- minor   # optional: bump minor instead of patch

set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

node "$root/scripts/bump-version.mjs" "${1:-patch}"

SKIP_VERSION_BUMP=1 "$root/scripts/install-desktop.sh"
SKIP_VERSION_BUMP=1 "$root/scripts/install-mobile.sh"
