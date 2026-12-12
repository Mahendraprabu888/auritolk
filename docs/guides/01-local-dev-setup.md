# 01 — Local Development Setup

## 1. Prerequisites

### Required Today (Phase 1 — Shared React + TypeScript + Offline PWA Core)
- **Node.js `>= 20.0.0`** (verified on `v20.20.2`) and **`npm`**
- **Git**

### Required Later for Local Native Desktop/Mobile Builds (Phase 2 & 3)
*(Note: Even without installing Rust or Android Studio locally, GitHub Actions builds macOS `.dmg`, Windows `.msi`/`.exe`, and Android `.apk` remotely at `$0`.)*
- **Rust (`rustup` / `cargo`):**
  ```bash
  curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
  source "$HOME/.cargo/env"
  ```
- **macOS:** Xcode Command Line Tools (`xcode-select --install`). Works on both **Intel (`x86_64`)** and **Apple Silicon (`aarch64`)** MacBooks.
- **Windows:** Visual Studio C++ Build Tools + WebView2 Runtime (pre-installed on Windows 11).
- **Android (optional local builds):** Android SDK + NDK + Java 17 (`JAVA_HOME` and `ANDROID_HOME`).

## 2. Running AuriTolk Locally

```bash
cd /Users/mahendraprabu/Documents/App_Dev/APPS/AuriTolk
npm install
npm run dev
```
Open `http://localhost:1420` in your browser to interact with all 6 screens, the First-Run Setup Wizard, Live Audio Meter Check, Encrypted Vault, Universal Exporters, and Offline Guides.

## 3. Running Verification Checks

```bash
npm run typecheck   # tsc --noEmit (strict mode)
npm run test        # Vitest unit & integration test suite
npm run build       # Production PWA bundle + Service Worker check
npm audit           # Dependency security check
```

## 4. Testing Mobile / iPhone PWA Locally Over LAN
To test on an iPhone or Android on the same Wi-Fi network:
```bash
npm run dev -- --host
```
Note: Mobile browsers require HTTPS (or `localhost`) for Microphone (`getUserMedia`) and WebCrypto APIs — deploy the static `dist/` folder to GitHub Pages or Cloudflare Pages (`$0` HTTPS) to test iPhone Safari "Add to Home Screen" and microphone capture directly on a physical iPhone.
