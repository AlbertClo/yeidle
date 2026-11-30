# Yeidle Multi-Platform Release Checklist

Step-by-step plan to ship Yeidle across Linux, Windows, Android (and later Web/PWA, macOS, and iOS), with automated tag-driven releases via GitHub Actions.

---

## Target Release Workflow (End State)

Once set up, cutting a new release should be a single command:

1. Run a release script (e.g. `npm run release -- 0.3.0`) to bump versions across all packages, commit, and push tag `v0.3.0`.
2. GitHub Actions (`.github/workflows/release.yml`) automatically builds, signs, and publishes all targets in parallel and creates a GitHub Release with release notes.
3. Distribution channels update automatically:
   - **Desktop (Linux AppImage / Windows):** Auto-updates via `electron-updater` from GitHub Releases.
   - **Linux packages:** `.deb`, `.rpm`, `AppImage` attached to GitHub Release; AUR `PKGBUILD` auto-pushed; Nix flake updated.
   - **Android:** Signed `.apk` attached to GitHub Release (Obtainium-compatible) and `.aab` uploaded to Google Play.

---

## Phase 0: Release Foundation & CI

- [ ] **Unify versioning** across the monorepo (`apps/electron/package.json` is currently `0.2.0`, `apps/mobile/package.json` is `0.1.0`, and `apps/mobile/android/app/build.gradle` has `versionCode` / `versionName`).
- [ ] **Add a version-bump script** (`scripts/bump-version.mjs` or similar) that updates all `package.json` files + Android `versionName` and increments `versionCode` in one step.
- [ ] **Verify app metadata** (`productName: Yeidle`, `appId: com.yeidle.app`, description, homepage, license, and privacy policy URL for store listings).
- [ ] **Add `.github/workflows/ci.yml`** to run on every push/PR:
  - [ ] `npm test` (`@yeidle/core`, `@yeidle/electron`, `@yeidle/mobile`)
  - [ ] `npm run types:check -w @yeidle/electron`
  - [ ] `npm run build -w @yeidle/mobile`
  - [ ] `npm run test:e2e -w @yeidle/electron` (on Linux and Windows runners)

---

## Phase 1: Desktop Packaging & Auto-Updates (`electron-builder`)

- [ ] **Install `electron-builder` and `electron-updater`** in `apps/electron`.
- [ ] **Generate desktop app icons** from `apps/electron/build/icon.svg`:
  - [ ] Linux PNG set (`16`, `32`, `48`, `64`, `128`, `256`, `512`)
  - [ ] Windows `.ico`
  - [ ] macOS `.icns` (ready for later)
- [ ] **Create `apps/electron/electron-builder.yml`**:
  - [ ] Set `appId: com.yeidle.app`, `productName: Yeidle`, and output directories.
  - [ ] Register the `yeidle://` custom URL protocol for cloud sign-in callbacks.
  - [ ] Configure `publish` provider to GitHub Releases.
  - [ ] Verify native/WASM assets (`loro-crdt`, SQLite, fonts) are bundled properly (check `asarUnpack` if needed).
- [ ] **Wire `electron-updater`** in the Electron main process:
  - [ ] Check for updates on startup (disabled in dev builds and NixOS/distro-packaged builds).
  - [ ] Add a non-intrusive "Update available — Restart to update" toast/button in the renderer.

---

## Phase 2: Linux Releases (NixOS, Ubuntu, Fedora, Arch)

- [ ] **Configure Linux targets in `electron-builder.yml`:**
  - [ ] `AppImage` (x64, arm64) — universal portable build with auto-update support
  - [ ] `deb` (x64, arm64) — Ubuntu / Debian
  - [ ] `rpm` (x64, arm64) — Fedora / RHEL
- [ ] **Add Linux build job to `.github/workflows/release.yml`** (`ubuntu-latest`) uploading `.AppImage`, `.deb`, `.rpm`, and `latest-linux.yml` to the GitHub Release.
- [ ] **NixOS (`flake.nix`):**
  - [ ] Verify `nix build` produces a clean release package with desktop entry and icons.
  - [ ] Document installation via flake (`nix profile install` / NixOS `inputs.yeidle`).
  - [ ] (Optional) Automate `flake.nix` version/hash check in CI.
- [ ] **Arch Linux (AUR):**
  - [ ] Create an AUR package (`yeidle-bin`) using the GitHub Release artifact.
  - [ ] Add a GitHub Actions step to update `PKGBUILD` + `.SRCINFO` and push to AUR on each `v*` tag.
- [ ] **Flatpak / Flathub (optional):**
  - [ ] Create Flatpak manifest (`com.yeidle.app.yml`) for immutable distros (Silverblue, Bazzite, SteamOS) and software-center discovery.
  - [ ] Submit to Flathub.
- [ ] **Verify on each target:**
  - [ ] NixOS (local)
  - [ ] Ubuntu (`.deb` install, launcher icon, `yeidle://` protocol)
  - [ ] Fedora (`.rpm` install, launcher icon, `yeidle://` protocol)
  - [ ] Arch (AUR `yeidle-bin` install)
  - [ ] AppImage (launch + auto-update from older version)

---

## Phase 3: Windows Release

- [ ] **Configure Windows target in `electron-builder.yml`:**
  - [ ] NSIS `.exe` installer (x64; optionally arm64)
  - [ ] Register `yeidle://` protocol handler in installer
- [ ] **Add Windows build job to `.github/workflows/release.yml`** (`windows-latest`) uploading the `.exe` installer and `latest.yml` to the GitHub Release.
- [ ] **Set up a local Windows 11 KVM VM** (`quickemu` or `virt-manager` with snapshots) and verify:
  - [ ] Fresh install via `.exe` wizard
  - [ ] Start Menu / taskbar icon & frameless window controls (minimize/maximize/close)
  - [ ] Native file picker & media open/save
  - [ ] Cloud sign-in (`yeidle://` browser return)
  - [ ] Auto-update from an older release + clean uninstall
- [ ] **Code signing (recommended before public launch to avoid SmartScreen warnings):**
  - [ ] Set up Azure Trusted Signing (or EV Authenticode certificate) and add credentials to GitHub Actions secrets.
- [ ] **Winget (optional):**
  - [ ] Submit initial manifest to `microsoft/winget-pkgs`.
  - [ ] Add `winget-releaser` step to `release.yml` to auto-open PRs on new tags.

---

## Phase 4: Android Release

- [ ] **Store release signing credentials in GitHub Actions secrets:**
  - [ ] Base64-encoded `yeidle-release.jks` (`ANDROID_KEYSTORE_BASE64`)
  - [ ] `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`
  - [ ] Keep a secure offline backup of `~/.local/share/yeidle-android/yeidle-release.jks` (losing it prevents updating the app).
- [ ] **Add Android build job to `.github/workflows/release.yml`:**
  - [ ] Build signed `app-release.apk` (`./gradlew assembleRelease`) and attach to GitHub Release (enables direct install & Obtainium auto-updates).
  - [ ] Build signed `app-release.aab` (`./gradlew bundleRelease`) for Google Play.
- [ ] **Google Play Store (when ready):**
  - [ ] Register Google Play Console account ($25 one-time).
  - [ ] Create app listing (screenshots, feature graphic, short/full description, privacy policy URL, Data Safety form).
  - [ ] Enable Play App Signing and manually upload the first `.aab` to Internal Testing.
  - [ ] Add Google Play service account JSON to GitHub Actions to auto-upload `.aab` on every `v*` tag.
  - [ ] Complete closed testing requirement (if personal account) and promote to Production.

---

## Phase 5: Web / PWA (Optional — Covers macOS & iOS Without Apple Hardware)

- [ ] **Add PWA manifest + service worker** to `apps/mobile` (reusing the existing SQLite WASM + OPFS + Loro worker stack).
- [ ] **Configure hosting headers** (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`, required for SQLite WASM OPFS).
- [ ] **Add deploy job to `release.yml`** (Cloudflare Pages / Netlify / Vercel).
- [ ] **Verify** in Chrome, Firefox, and Safari (desktop & mobile).

---

## Phase 6: macOS & iOS (Deferred — Apple Ecosystem)

- [ ] **Enroll in Apple Developer Program** ($99/yr) and obtain a test Mac (Apple Silicon) + iPhone (or cloud Mac + BrowserStack).
- [ ] **macOS:**
  - [ ] Configure `dmg` + `zip` (for `electron-updater`) for `arm64` and `x64` (or `universal`) in `electron-builder.yml`.
  - [ ] Add Developer ID Application certificate + App Store Connect API key secrets to GitHub Actions for code signing and notarization (`notarytool`).
  - [ ] Add `macos-latest` job to `release.yml`.
  - [ ] (Optional) Publish a Homebrew Cask (`brew install --cask yeidle`).
- [ ] **iOS & iPadOS:**
  - [ ] Add `@capacitor/ios` to `apps/mobile`.
  - [ ] Implement iOS Swift equivalent of `FileOpenerPlugin` (QuickLook / `UIDocumentInteractionController`).
  - [ ] Register `yeidle://` URL scheme in `Info.plist` for cloud auth return.
  - [ ] Verify SQLite WASM + OPFS persistence, safe-area insets, keyboard behavior, and realtime sync in `WKWebView` on a physical iPhone/iPad.
  - [ ] Automate `.ipa` archive & upload to TestFlight / App Store Connect in `release.yml` (Xcode CLI or Fastlane).
