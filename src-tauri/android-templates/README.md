# AuriTolk Android Native Overlay (`com.auritolk.app`)

These Kotlin, XML, and Manifest files provide AuriTolk's native Android capabilities on top of Tauri v2's generated Android project (`src-tauri/gen/android/`):

1. **`MainActivitySecurity.kt`** — Enforces `FLAG_SECURE` (anti-screenshot, anti-screen-record, blanked Recent Apps card), concealed clipboard (`ClipDescription.EXTRA_IS_SENSITIVE`), and widget deep-link routing (`/?quick=...`).
2. **`AuriTolkAudioService.kt`** — Android Foreground Service (`FOREGROUND_SERVICE_TYPE_MICROPHONE` + optional `MEDIA_PROJECTION`) keeping capture alive when the screen locks, with **neutral lock-screen controls** (*"AuriTolk — Active"*, zero confidential meeting titles exposed to `NotificationListenerService`).
3. **`AuriTolkWidgetProvider.kt` + `res/layout/widget_auritolk.xml` + `res/xml/auritolk_widget_info.xml`** — Native `4x1` / `2x2` Android Home Screen Widget with 1-tap *Meeting*, *Voice*, *QR Bridge*, and *Latest* shortcuts.
4. **`ApkSelfUpdater.kt`** — 1-tap `$0` in-app `.apk` self-updater verifying SHA-256 checksum + persistent signing certificate match before opening Android's native in-place installer and purging the temp `.apk` immediately afterward.
5. **`AndroidManifest.overlay.xml`** — Enforces `android:allowBackup="false"`, declares private internal storage + FileProvider, Foreground Service permissions, and Widget receiver.

## Applying After `npm run tauri android init` (Automated in Phase 4 CI)
Copy `kotlin/*` into `src-tauri/gen/android/app/src/main/java/com/auritolk/app/` and `res/*` into `src-tauri/gen/android/app/src/main/res/`, then merge `AndroidManifest.overlay.xml` entries into `AndroidManifest.xml`.
