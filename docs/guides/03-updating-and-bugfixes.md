# 03 — Shipping Updates & Bugfixes Across All Devices

Because ~90% of **AuriTolk** lives inside `src/` behind the unified Platform Adapter layer, fixing a bug or adding a UI/workflow feature once updates **Windows, MacBook, Android, and iPhone** together.

## Developer Workflow
1. Make your fix or feature edit inside `src/` (or `src-tauri/` for native desktop/Android changes).
2. If you add or rename fields on `MeetingSession` or `PrivacySettings`:
   - Increment `CURRENT_SCHEMA_VERSION` in `src/core/types.ts`.
   - Add the deterministic forward upgrade step inside `src/core/migrations.ts` and add a unit test so existing users' encrypted `.vault` files migrate cleanly without ever breaking.
3. Run all verification checks before tagging:
   ```bash
   npm run typecheck
   npm run test
   npm run build
   npm audit
   ```
   *(And `cargo test && cargo audit` inside `src-tauri/` once Phase 2 is enabled.)*
4. Tag and push (`v1.0.1`, `v1.1.0`, etc.).

## How Each Installed Device Receives Your Update
- **macOS & Windows:** Idle-only check against GitHub Releases `latest.json` -> verifies Ed25519 signature -> 1-click **Update & Restart** (~5 s). Downloaded AI models and `.vault` sessions stay completely untouched.
- **Android (`.apk`):** In-app updater fetches signed `.apk`, verifies SHA-256 + persistent signing certificate, triggers Android's 1-tap in-place update sheet, and purges the temp `.apk` immediately afterward.
- **iPhone (`$0` Offline PWA):** Next time the app opens with connectivity, the Service Worker downloads only modified JS/CSS assets silently and shows **"New AuriTolk update ready — Tap to Reload"**. Cached OPFS AI models and IndexedDB vault entries remain intact.
- **Air-Gapped Offline Devices:** Copy the new `.dmg`, `.msi`, or `.apk` via USB and install in place — vault and models stay preserved.
