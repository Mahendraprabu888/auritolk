# AuriTolk (`com.auritolk.app`)

**AuriTolk** is a `$0`, **100% offline** real-time voice-to-voice interpreter, multilingual meeting transcriber/translator (50–99 languages), and private summarizer designed for **Windows (`.msi`/`.exe`)**, **MacBook (`.dmg`)**, **Android (`.apk`)**, and **iPhone (Offline PWA)**.

## Key Capabilities
- **Live Meeting Studio:** Dual-channel Earbuds/Loopback (`You` vs. `Meeting`) & echo-safe Speaker mode, real-time bilingual captions, Pin Highlights, Live Rolling Summary, and structured post-meeting notes.
- **Live Voice-to-Voice Interpreter:** Face-to-face public audio-to-audio translation with Auto-Detect, 180° flippable split-screen panel, offline TTS, and automatic Anti-Echo Mic Gate.
- **Zero-Trust Anti-Snooping Privacy:** Per-meeting `AES-256-GCM` encrypted `.vault` storage, RAM-only live audio, Incognito Mode, Anti-Capture Shield (`WDA_EXCLUDEFROMCAPTURE` / `NSWindow.sharingType` / `FLAG_SECURE` / iOS Blur Curtain), concealed auto-clearing clipboard, neutral titles, and optional PBKDF2 PIN App Lock.
- **Zero-Leftover Clean Deletion:** Delete single sessions, remove individual AI models, or run **1-Click Wipe Everything (Verified `0 B`)**.
- **Universal Non-Breaking Sharing:** Exports clean UTF-8 `.docx`, `.pdf`, `.md`, `.txt`, `.csv` (UTF-8 BOM for Windows Excel), `.srt`, `.vtt`, and 1-Click Copy Rich Summary.
- **Encrypted Local Wi-Fi Bridge:** Zero-internet Phone <-> Laptop pairing via 60-second ephemeral `X25519` QR codes + 6-digit SAS verification + `AES-256-GCM`.
- **Handy Cross-Platform Widgets & Built-In Offline Guides:** Quick-action deep links (`/?quick=meeting|interpreter|bridge|latest`), 4-step First-Run Setup Wizard, and 100% offline Help Center.

## Quickstart (Phase 1 Web / PWA Core)

```bash
npm install
npm run dev        # Launches local dev server at http://localhost:1420
npm run typecheck  # Strict TypeScript check
npm run test       # Run Vitest unit & integration suite
npm run build      # Build production Offline PWA bundle to dist/
```

## Documentation & Guides
- **Design Specification:** [docs/superpowers/specs/2026-12-12-auritolk-design.md](docs/superpowers/specs/2026-12-12-auritolk-design.md)
- **Implementation Plan:** [docs/superpowers/plans/2026-12-12-auritolk-implementation-plan.md](docs/superpowers/plans/2026-12-12-auritolk-implementation-plan.md)
- [01 — Local Development Setup](docs/guides/01-local-dev-setup.md)
- [02 — Packaging & `$0` Releases](docs/guides/02-packaging-and-releases.md)
- [03 — Shipping Updates & Bugfixes Across All 4 Devices](docs/guides/03-updating-and-bugfixes.md)
- [04 — Adding Offline AI Models, Voices & Features](docs/guides/04-adding-models-and-features.md)
- [05 — End-User Install Trust & Zero-Leftover Uninstall Guide](docs/guides/05-user-install-trust-guide.md)
- [06 — End-to-End Release Smoke Checklist](docs/guides/06-release-smoke-checklist.md)
