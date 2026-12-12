# 02 — Packaging & `$0` Releases Across All 4 Platforms

AuriTolk uses a **single repository** to build and distribute all 4 platforms at `$0`:
- **macOS:** `AuriTolk-x86_64.dmg` (Intel MacBook) & `AuriTolk-aarch64.dmg` (Apple Silicon)
- **Windows:** `AuriTolk-setup.exe` / `AuriTolk.msi`
- **Android:** `AuriTolk-release.apk`
- **iPhone:** Offline-Capable PWA hosted on **GitHub Pages** (public repo, `$0`) or **Cloudflare Pages** (private repo, `$0`)

## 1. One-Time Cryptographic Signing Setup (Free & Required for Secure Updates)

### A. Tauri Ed25519 Update Signing Key (Desktop Auto-Updater)
Generate once on your machine (NEVER commit the private key to Git):
```bash
npx @tauri-apps/cli signer generate -w ~/.auritolk/auritolk-updater.key
```
1. In `src-tauri/tauri.conf.json`, set `"createUpdaterArtifacts": true` under `"bundle"` and add:
   ```json
   "plugins": {
     "updater": {
       "endpoints": [
         "https://github.com/Mahendraprabu888/auritolk/releases/latest/download/latest.json"
       ],
       "pubkey": "<PASTE_YOUR_GENERATED_ED25519_PUBLIC_KEY>"
     }
   }
   ```
2. Add the **private key** content and password to your GitHub Repository Secrets (`https://github.com/Mahendraprabu888/auritolk/settings/secrets/actions`):
   - `TAURI_SIGNING_PRIVATE_KEY`
   - `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`
3. Your live iPhone `$0` Offline PWA deploys automatically via GitHub Pages to `https://mahendraprabu888.github.io/auritolk/`.

### B. Android Persistent Release Keystore (Enables In-Place `.apk` Updates)
Android only lets a new `.apk` upgrade an existing installation without wiping user data if it is signed with the **same keystore**:
```bash
keytool -genkeypair -v -keystore ~/.auritolk/auritolk-android.keystore \
  -alias auritolk -keyalg RSA -keysize 2048 -validity 10000
```
Encode to base64 and store in GitHub Secrets (`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`).

## 2. Automated `$0` Release Flow (Phase 4 GitHub Actions)
1. Bump version in `package.json` and `src-tauri/tauri.conf.json`.
2. Commit cleanly and push a version tag:
   ```bash
   git tag v1.0.0
   git push origin v1.0.0
   ```
3. `.github/workflows/release.yml` builds all 4 targets in parallel, signs `latest.json` with Ed25519, publishes installers + SHA-256 checksums to **GitHub Releases**, and deploys `dist/` to your `$0` PWA host.
