# AuriTolk — Phased Implementation Plan

- **App Name:** **AuriTolk** (`com.auritolk.app`)
- **Design Spec:** `docs/superpowers/specs/2026-12-12-auritolk-design.md`
- **Codebase Root:** `/Users/mahendraprabu/Documents/App_Dev/APPS/AuriTolk/`
- **Date:** 2026-12-12

---

## Local Environment Readiness Check

Detected on your development machine:
- **OS & Architecture:** macOS `15.8.3` (Sequoia), `x86_64` (`Intel Core i5-8279U`) -> CI will build **both `x86_64` (Intel) and `aarch64` (Apple Silicon)** `.dmg` installers so AuriTolk runs natively on every MacBook.
- **Installed & Ready:** `Node.js v20.20.2`, `npm`, `git`, `Xcode Command Line Tools`.
- **Optional Local Installs Needed Only for Local Native Compiles:**
  - **Rust (`rustup` / `cargo`):** Needed to compile `src-tauri/` locally on Mac (`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh`).
  - **Android SDK/NDK:** Optional locally — `.github/workflows/release.yml` compiles signed Android `.apk`, Windows `.msi`/`.exe`, and macOS `.dmg` automatically at `$0`.

---

## Phase 1: Shared App Core, Encrypted Zero-Leftover Vault, Universal Exporters, Onboarding & Guides

**Goal:** Deliver a fully runnable, tested, offline-capable **AuriTolk** web/PWA + Tauri-ready foundation with clean adapter boundaries, encrypted per-session vault, verified `0 B` wipe, non-breaking multilingual exporters, interactive First-Run Wizard, Offline Help Center, and full `docs/guides/`.

### Tasks
1. **Project Scaffold & Strict Tooling (`package.json`, `tsconfig.json`, `vite.config.ts`, `vitest.config.ts`)**
   - Initialize React 19 + TypeScript + Vite + PWA plugin (`vite-plugin-pwa`) + Vitest + strict CSP headers in `index.html`.
   - Configure PWA `manifest.json` (`AuriTolk`, standalone display, icons, and Quick-Action Shortcuts: `/?quick=meeting`, `/?quick=interpreter`, `/?quick=bridge`, `/?quick=latest`).
   - Add Service Worker with offline app-shell caching and non-intrusive *"Update ready — Tap to Reload"* lifecycle banner.
2. **Unified Platform Adapter Layer (`src/adapters/`)**
   - Define strongly typed contracts in `src/adapters/types.ts`:
     - `AudioAdapter` (dual-channel `you` / `meeting` PCM frames, input device selection, live audio levels, earbuds vs. speaker mode)
     - `InferenceAdapter` (multilingual STT with auto-detect, translation, rolling & structured summarization, hardware tier detection)
     - `TtsAdapter` (offline OS voices + Piper/Kokoro ONNX voices, anti-echo mute callback)
     - `VaultAdapter` (per-meeting AES-256-GCM storage, search index, storage inspector bytes breakdown, verified `0 B` wipe)
     - `ShareAdapter` (non-breaking `.pdf`, `.docx`, `.md`, `.txt`, `.csv` UTF-8 BOM, `.srt`/`.vtt`, clipboard copy with concealed-flag bridge)
     - `PrivacyAdapter` (anti-capture shield, concealed clipboard, App Lock PIN/Biometric, visibility blur shield)
     - `BridgeAdapter` (LAN QR pairing, 6-digit SAS approval, E2E encrypted frames)
     - `UpdaterAdapter` (idle-only `latest.json` check, Tauri updater / Android APK updater / PWA Service Worker reload)
   - Implement runtime platform detector (`desktop-tauri` | `android-tauri` | `ios-pwa` | `web-pwa`) so the right adapter loads automatically.
3. **Encrypted Zero-Leftover Vault (`src/adapters/web-pwa/vault.ts` + `src/features/privacy/`)**
   - Implement WebCrypto `AES-256-GCM` per-session encryption (`meetings/<uuid>.vault` in OPFS with IndexedDB fallback) using non-extractable master keys + `schemaVersion: 1` forward migration runner.
   - Implement **Incognito Mode** (strictly RAM-only session store cleared on close).
   - Build **Storage & Privacy Inspector UI**:
     - Exact byte breakdown (*Meetings*, *AI Models*, *Voice Packs*, *App Cache*).
     - Per-session clean delete, per-model delete, and **1-Click "Wipe Everything (Verified 0 B)"** confirmation flow.
     - App Lock (PIN with PBKDF2/WebAuthn), Privacy Blur Curtain on `visibilitychange`, and optional 60-second clipboard auto-clear.
4. **Universal Non-Breaking Exporters (`src/features/history/exporters.ts`)**
   - Build pure-TypeScript RAM-only serializers tested across English, Mandarin, Tamil, Japanese, Arabic, and Bahasa:
     - `.md` (Markdown), `.txt` (UTF-8), `.csv` (with `\uFEFF` UTF-8 BOM for Windows Excel), `.srt` & `.vtt` subtitles, `.docx` (valid OOXML with UTF-8), `.pdf` (clean Unicode-safe layout), and 1-Click Copy Rich Summary.
   - Wire Web Share API Level 2 (`navigator.share({ files })`) with instant blob URL revocation / fallback download so zero temp files linger.
5. **Core 6-Screen Adaptive UI + First-Run Wizard + 100% Offline Help Center (`src/features/`)**
   - Responsive Desktop Sidebar / Mobile Bottom-Tab shell with deep-link router (`/?quick=...`).
   - **Live Meeting Studio UI** (dual-channel `You`/`Meeting` captions, language auto-detect badges, live Pin Highlights, Rolling Summary drawer, template selector).
   - **Live Voice-to-Voice Interpreter UI** (180° flippable top panel, Auto-Detect -> Target selector, Anti-Echo mic gate status, Speaker/Earbuds toggle).
   - **History & Share UI** (offline full-text search, detail tabs, universal export menu, clean delete).
   - **Model Manager UI** (hardware-tier recommendations, SHA-256 verified catalog manifest, download/remove controls).
   - **Interactive 4-Step First-Run Wizard** (Language & Privacy -> OS-specific permission & iPhone *Add to Home Screen* guide -> Model setup -> 10-second live Mic + Earbud meter test).
   - **100% Offline Help & Tutorials Center (`?`)** auto-detecting Windows / MacBook / Android / iPhone (including iOS Shortcut Widget guide and `$0` unsigned installer trust steps).
6. **Codebase Maintainer Guides (`docs/guides/01` through `05`)**
   - Write complete local dev, packaging, cross-device bugfix/update, model addition, and user install trust guides.

### Phase 1 Verification
- `npm run typecheck` (`tsc --noEmit`) — zero errors.
- `npm run test` (Vitest unit suite covering AES-256-GCM encryption/decryption, verified `0 B` wipe, `schemaVersion` migration, UTF-8 BOM CSV/MD/SRT/DOCX/PDF exporters across 6+ scripts, anti-echo gate state machine, and deep-link routing).
- `npm run build` — verifies production bundle + PWA Service Worker & `manifest.json` generation.
- `npm audit` — zero high/critical vulnerabilities.

---

## Phase 2: Desktop Native Rust Core (Tauri v2), Dual Earbud Audio, Offline AI & Anti-Snooping

**Goal:** Add `src-tauri/` Rust native backend for Windows (`.msi`/`.exe`) and macOS (`.dmg`) with simultaneous Earbuds Loopback + Mic capture, hardware-accelerated offline STT/Translation/Summarization/TTS, Menu Bar/Tray & Floating Caption Widgets, and OS-level anti-snooping isolation.

### Tasks
1. **Tauri v2 Native Scaffold (`src-tauri/`)**
   - Configure `tauri.conf.json` (`productName: "AuriTolk"`, `identifier: "com.auritolk.app"`, strict CSP, minimal Tauri v2 capability ACLs, Windows NSIS/MSI uninstaller data-cleanup hook, dual main + `floating-captions` overlay windows).
2. **Rust Dual-Channel Audio Engine (`src-tauri/src/audio/`)**
   - Mic capture via `cpal` + resampling to 16 kHz mono `f32` via `rubato` in a `zeroize`-cleared RAM ring buffer.
   - Windows `WASAPI Loopback` capture (Channel B = `Meeting`) for Bluetooth earbuds & wired earphones.
   - macOS 14.2+ `CoreAudio Process Tap` / `ScreenCaptureKit` audio-only bridge (Channel B = `Meeting`) with zero virtual cables.
   - Echo-safe Device Speaker Mode toggle + live Mic/System RMS level events for UI meters & onboarding test.
3. **Native Offline AI & TTS Engine (`src-tauri/src/ai/`, `src-tauri/src/tts/`)**
   - `Silero VAD v5` ONNX speech segmentation (1.5–5 s dynamic chunks).
   - `whisper-rs` (`whisper.cpp`) with Metal (Apple Silicon) and AVX2/Vulkan (Intel Mac & Windows) + English fast-path (`task=translate`).
   - `llama.cpp` runner (`Qwen2.5-3B/1.5B` GGUF) + optional `NLLB-200` ONNX pack for real-time translation, rolling summaries (~60–90 s), and final structured notes.
   - Native OS offline TTS + optional Piper/Kokoro ONNX neural TTS + **Anti-Echo Mic Mute Gate** (200 ms tail guard).
   - HTTPS model downloader with strict **hardcoded SHA-256 checksum verification** (GGUF/ONNX/Safetensors only).
4. **Native Zero-Leftover Vault, Anti-Snooping & Atomic Exporters (`src-tauri/src/vault/`, `src-tauri/src/privacy/`, `src-tauri/src/export/`)**
   - OS Keychain (macOS) / Credential Locker DPAPI (Windows) master key wrapping per-meeting `AES-256-GCM` `.vault` files.
   - Strict OS file isolation: macOS `0700`/`0600` + `.metadata_never_index` + `NSURLIsExcludedFromBackupKey`; Windows owner-only NTFS ACLs + `FILE_ATTRIBUTE_NOT_CONTENT_INDEXED`.
   - Anti-capture & anti-snooping APIs: Windows `SetWindowDisplayAffinity(WDA_EXCLUDEFROMCAPTURE)`, macOS `NSWindow.sharingType = .none`, concealed clipboard markers, neutral window titles.
   - Atomic write + `fsync` native "Save As" exporters & verified `0 B` Wipe Everything command.
5. **Desktop Widgets (`src-tauri/src/tray.rs`, `src/widgets/`)**
   - macOS Menu Bar / Windows System Tray pop-out widget.
   - Transparent Always-on-Top **Floating Live Subtitles Bar** (anti-capture enabled so screen-sharers never see it) + Global Hotkey (`Cmd/Ctrl+Shift+M`).

### Phase 2 Verification
- `cargo check` & `cargo test` (Rust unit tests for AES-256-GCM vault + `zeroize`, SHA-256 verifier, atomic export, VAD chunking, and audio mixer).
- `cargo audit` — zero known Rust crate vulnerabilities.
- `npm run tauri dev` & `npm run tauri build` smoke test on macOS.

---

## Phase 3: Encrypted Local Wi-Fi Bridge, Mobile/PWA Offline AI & Android/iPhone Widgets

**Goal:** Enable standalone offline AI on Android `.apk` and iPhone Offline PWA, build the zero-internet end-to-end encrypted Phone <-> Laptop QR Bridge, and deliver native Android widgets + iPhone Shortcut widget setup.

### Tasks
1. **Encrypted Local Wi-Fi Bridge (`src-tauri/src/bridge/`, `src/features/bridge/`)**
   - Rust `axum` / `tokio-tungstenite` LAN server (OFF by default) generating 60-second ephemeral `X25519` QR codes + 6-digit SAS verification code + manual "Approve Device" gate.
   - `AES-256-GCM` encrypted bidirectional channels for *Companion Viewer* (live captions/summaries from laptop to phone) and *Mobile Mic Offload* (phone mic PCM to laptop).
2. **Mobile & iPhone PWA Web Worker AI Engine (`src/workers/`)**
   - Dedicated Web Workers running `Silero VAD` + `Transformers.js v3` (ONNX WebGPU/WASM) with permanent **OPFS** model caching (`whisper-tiny`/`base` + `Qwen2.5-0.5B` q4).
   - **Smart Worker Swap:** Unloads STT worker briefly during deep post-meeting summary generation so iOS Safari stays strictly within mobile RAM budgets.
   - `AudioWorklet` 16 kHz capture + Screen Wake Lock + Web Speech API offline TTS + Anti-Echo Gate for mobile public Voice-to-Voice Interpreter.
3. **Android Native Capabilities (`src-tauri/gen/android/`)**
   - Kotlin Foreground Audio Service (`FOREGROUND_SERVICE_TYPE_MICROPHONE` + optional `MEDIA_PROJECTION` `AudioPlaybackCapture`) with neutral Lock-Screen Notification Controls (*Pause / Pin / Stop*).
   - `WindowManager.LayoutParams.FLAG_SECURE`, `android:allowBackup="false"`, Android Keystore wrapping, and `ClipDescription.EXTRA_IS_SENSITIVE`.
   - Native Kotlin **`4x1` / `2x2` Home Screen Widget (`AppWidgetProvider`)** launching deep links directly into Live Meeting, Voice Interpreter, QR Bridge, or Latest Summary.
   - **1-Tap In-App `.apk` Self-Updater** checking `latest.json`, verifying SHA-256 + persistent signing certificate, installing in place, and purging the temp `.apk` immediately.
4. **iPhone `$0` PWA Enhancements**
   - Pre-configured iOS Shortcut Widget blueprint + step-by-step illustrated setup card inside AuriTolk for `2x2`/`4x2` Home Screen, Lock Screen, and iPhone Action Button triggers.

### Phase 3 Verification
- Automated integration tests for `X25519` + `AES-256-GCM` LAN handshake (valid token, expired 60s token rejection, tampered ciphertext rejection, manual deny).
- Mobile Web Worker memory/lifecycle tests (Smart Worker Swap, OPFS cache cleanup to `0 B`).
- Android Kotlin Gradle build check + iOS Safari PWA offline/Add-to-Home-Screen checklist verification.

---

## Phase 4: `$0` CI/CD Packaging, Ed25519 Signed Auto-Updater & Release Verification

**Goal:** Automate single-tag builds, cryptographic update signing, and `$0` distribution across all 4 platforms so future bugfixes and features ship effortlessly.

### Tasks
1. **GitHub Actions Release Pipeline (`.github/workflows/ci.yml` & `.github/workflows/release.yml`)**
   - `ci.yml` (runs on every PR/push): Typecheck, Vitest, Rust `cargo test`, `npm audit`, `cargo audit`.
   - `release.yml` (runs on `git tag vX.Y.Z`):
     - Builds macOS **Intel (`x86_64`) + Apple Silicon (`aarch64`)** `.dmg` & signed updater bundles.
     - Builds Windows **`.msi` / `.exe`** & signed updater bundles.
     - Builds Android signed **`.apk`** using repository keystore secrets.
     - Signs unified `latest.json` with **Ed25519 (`minisign`)** and publishes everything to **GitHub Releases**.
     - Deploys the iPhone **Offline PWA** to **GitHub Pages** (public repo, `$0`) or **Cloudflare Pages** (private repo, `$0`).
2. **In-App Updater Wiring (`src/adapters/*/updater.ts`)**
   - Idle-only update check UI (*"Check for Updates"* button + optional quiet startup check when not in a meeting).
   - Release notes modal + 1-click update flows per platform.
3. **End-to-End Release Smoke Checklist**
   - Verify clean install -> onboarding wizard -> 10-second audio test -> live translate & voice interpreter -> universal export (`.pdf`/`.docx`/`.csv`/`.md`/`.srt`) -> update check -> verified `0 B` Wipe Everything.

---

## Next Action Required Before Coding

Per the approval gate: no application code or scaffolding has been written yet. Please confirm:
1. **Approve this Implementation Plan** to start **Phase 1** immediately inside `/Users/mahendraprabu/Documents/App_Dev/APPS/AuriTolk/` (runs and tests cleanly today with your installed `Node v20.20.2`).
2. Local Git is already initialized in `/Users/mahendraprabu/Documents/App_Dev/APPS/AuriTolk/.git` (no commits or remote operations will be run without your explicit approval).
