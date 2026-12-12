# 06 — End-to-End Release Smoke Checklist

Run through this checklist before tagging any public release (`git tag vX.Y.Z`) to guarantee every platform, privacy shield, widget, export, and clean-delete flow works cleanly at `$0`:

## 1. Pre-Tag Automated Checks
- [ ] Run `node scripts/bump-version.mjs X.Y.Z` so `package.json`, `tauri.conf.json`, `Cargo.toml`, and `App.tsx` match.
- [ ] Run `npm run typecheck`, `npm run test`, `npm run build`, and `npm audit` (`0 vulnerabilities`).
- [ ] Run `cargo test --manifest-path src-tauri/Cargo.toml` (locally or verify green in GitHub Actions `ci.yml`).
- [ ] Confirm `TAURI_SIGNING_PRIVATE_KEY` and `ANDROID_KEYSTORE_BASE64` secrets are set in GitHub Repository Settings (never committed to Git).

## 2. Core Feature & UX Verification (All 4 Platforms)
- [ ] **First-Run Setup Wizard:** Launches on fresh install, detects OS accurately, runs 10-second live Mic & Earbud chime check, and resets to Step 1 if re-opened later from Offline Guides.
- [ ] **Live Meeting Studio:** Earbuds/Loopback (`You` vs. `Meeting`) & Speaker mode, Auto-Detect -> Target language across 50+ scripts, Pin Highlights, Live Rolling Summary, persists active session when switching tabs, and cleanly resets workspace after **Stop & Save Vault**.
- [ ] **Voice-to-Voice Interpreter:** Opens upright side-by-side by default; **Tabletop Flip 180° (Phone)** rotates top half cleanly on opt-in; Anti-Echo Mic Gate mutes mic + 200 ms tail during spoken offline TTS; **Save to Vault** stores conversation cleanly.
- [ ] **Universal Non-Breaking Exports:** Export `.docx`, `.pdf`, `.csv` (open in Excel on Windows to confirm UTF-8 BOM preserves Japanese/Tamil/Mandarin/Arabic), `.md`, `.txt`, `.srt`, `.vtt`, and 1-Click Copy Rich Summary.

## 3. Anti-Snooping Privacy, Widgets & Clean Deletion
- [ ] **Anti-Capture Shield:** Verify Zoom/OBS/screenshot shows blank window on Windows (`WDA_EXCLUDEFROMCAPTURE`), macOS (`NSWindow.sharingType = .none`), Android (`FLAG_SECURE` + blank Recent Apps), and iPhone PWA blur curtain on App Switcher.
- [ ] **Encrypted LAN Bridge:** Confirmed **OFF** by default; QR expires in 60 s; manual Approve/Deny works; public non-LAN URLs blocked.
- [ ] **Widgets:** Mac Menu Bar / Windows Tray + `Cmd/Ctrl+Shift+M` + Floating Subtitles Bar; Android `4x1`/`2x2` Home Screen Widget & neutral Lock-Screen controls; iPhone Shortcut deep links (`/?quick=meeting|interpreter|bridge|latest`).
- [ ] **Zero-Leftover Wipe:** Click **Wipe Everything (Pre-Uninstall Clean)** -> confirms **`Verified: 0 B remaining`** and Master Key destroyed.

## 4. `$0` Cross-Device Update Verification
- [ ] **macOS & Windows:** Verify Ed25519 signature check against `latest.json`, 1-click update preserves `.vault` & `models/`.
- [ ] **Android:** Verify `.apk` SHA-256 + persistent signing certificate check upgrades in place and purges temp `.apk`.
- [ ] **iPhone PWA:** Verify silent Service Worker update toast (*"Tap to Reload"*) refreshes UI without erasing OPFS models or IndexedDB vault.
