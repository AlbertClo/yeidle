#!/usr/bin/env bash
#
# Builds the signed Yeidle Android release APK and installs it on your
# connected phone via ADB.
#
#   npm run install:mobile
#
# Set YEIDLE_ANDROID_DEVICE=<host:port|serial> to target a specific device.

set -euo pipefail

root=$(cd "$(dirname "$0")/.." && pwd)
cd "$root"

say() { printf '\033[1m%s\033[0m\n' "$*"; }

if [ "${SKIP_VERSION_BUMP:-0}" != "1" ]; then
    node "$root/scripts/bump-version.mjs"
fi

say "Syncing Android web bundle…"
npm run android:sync -w @yeidle/mobile

say "Building Android release APK…"
nix develop "$root#android" -c bash -c "cd '$root/apps/mobile/android' && ./gradlew assembleRelease"

apk="$root/apps/mobile/android/app/build/outputs/apk/release/app-release.apk"
default_device="${YEIDLE_ANDROID_DEFAULT:-192.168.0.144:33801}"

say "Installing APK on phone…"
nix develop "$root#android" -c bash -euo pipefail -c '
    apk="$1"
    requested="${YEIDLE_ANDROID_DEVICE:-}"
    default_device="$2"

    pick_device() {
        adb devices | awk '\''NR > 1 && $2 == "device" && $1 !~ /^emulator-/ { print $1; exit }'\''
    }

    device="$requested"
    if [ -n "$device" ]; then
        if [[ "$device" == *:* ]]; then
            adb connect "$device" || true
        fi
    else
        device=$(pick_device || true)
        if [ -z "$device" ]; then
            adb connect "$default_device" || true
            device=$(pick_device || true)
        fi
    fi

    if [ -z "$device" ]; then
        echo "No Android phone connected. Connect via USB or run: adb connect <ip:port>" >&2
        exit 1
    fi

    echo "Target device: $device"
    adb -s "$device" install -r "$apk"
    adb -s "$device" shell am start -n com.yeidle.app/.MainActivity
' _ "$apk" "$default_device"
