#!/usr/bin/env bash
#
# Builds the signed Yeidle Android release APK and installs it on your
# connected phone via ADB.
#
#   npm run install:mobile
#
# Device resolution order:
#   1. YEIDLE_ANDROID_DEVICE=<host:port|serial>
#   2. Any already-connected physical ADB device (USB or Wi-Fi)
#   3. Wireless Debugging auto-discovery via `adb mdns services`
#   4. Last successfully used Wi-Fi endpoint (~/.cache/yeidle-android-device)
#      or YEIDLE_ANDROID_DEFAULT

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
cache_file="${XDG_CACHE_HOME:-$HOME/.cache}/yeidle-android-device"
default_device="${YEIDLE_ANDROID_DEFAULT:-192.168.0.144:41809}"

say "Installing APK on phone…"
nix develop "$root#android" -c bash -euo pipefail -c '
    apk="$1"
    cache_file="$2"
    default_device="$3"
    requested="${YEIDLE_ANDROID_DEVICE:-}"

    pick_device() {
        adb devices | awk '\''NR > 1 && $2 == "device" && $1 !~ /^emulator-/ { print $1; exit }'\''
    }

    discover_mdns() {
        adb mdns services 2>/dev/null | awk '\''/_adb-tls-connect\._tcp/ { print $NF; exit }'\''
    }

    try_connect() {
        local addr="$1"
        [ -n "$addr" ] || return 1
        adb connect "$addr" >/dev/null 2>&1 || true
        pick_device
    }

    device="$requested"
    if [ -n "$device" ]; then
        if [[ "$device" == *:* ]]; then
            adb connect "$device" || true
        fi
    else
        device=$(pick_device || true)

        if [ -z "$device" ]; then
            mdns_addr=$(discover_mdns || true)
            if [ -n "$mdns_addr" ]; then
                echo "Discovered phone via mDNS: $mdns_addr"
                device=$(try_connect "$mdns_addr" || true)
            fi
        fi

        if [ -z "$device" ] && [ -f "$cache_file" ]; then
            cached_addr=$(tr -d "[:space:]" < "$cache_file")
            device=$(try_connect "$cached_addr" || true)
        fi

        if [ -z "$device" ]; then
            device=$(try_connect "$default_device" || true)
        fi
    fi

    if [ -z "$device" ]; then
        echo "No Android phone connected. Enable Wireless Debugging (same Wi-Fi), plug in USB, or run:" >&2
        echo "  YEIDLE_ANDROID_DEVICE=<ip:port> npm run install:mobile" >&2
        exit 1
    fi

    if [[ "$device" == *:* ]]; then
        mkdir -p "$(dirname "$cache_file")"
        printf "%s\n" "$device" > "$cache_file"
    fi

    echo "Target device: $device"
    adb -s "$device" install -r "$apk"
    adb -s "$device" shell am start -n com.yeidle.app/.MainActivity
' _ "$apk" "$cache_file" "$default_device"
