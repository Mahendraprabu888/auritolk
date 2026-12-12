# 05 — End-User Install Trust, Widgets & Zero-Leftover Uninstall Guide

## 1. Approving `$0` Unsigned Installers Safely
To keep AuriTolk `$0` forever, community releases do not purchase paid Apple (`$99/yr`) or Microsoft EV certificates. Instead, verify the release SHA-256 hash on GitHub Releases and use the one-time OS trust step:
- **macOS (`.dmg`):**
  1. Drag `AuriTolk.app` into `Applications`.
  2. Right-click `AuriTolk.app` -> **Open** (or go to **System Settings -> Privacy & Security -> scroll down -> Open Anyway**).
- **Windows (`.msi` / `.exe`):**
  1. When Microsoft Defender SmartScreen displays *"Windows protected your PC"*, click **More info**.
  2. Click **Run anyway**.
- **Android (`.apk`):**
  1. Open the downloaded `AuriTolk.apk`.
  2. If prompted, enable **Install unknown apps** for your browser/Files app once, then tap **Install**.
- **iPhone (`$0` Offline PWA):**
  1. Open your AuriTolk HTTPS URL in **Safari**.
  2. Tap **Share** -> **Add to Home Screen** -> **Add**. Never expires and works 100% offline once models are cached.

## 2. Setting Up Handy Widgets
- **Android:** Long-press Home Screen -> **Widgets -> AuriTolk** (`4x1` or `2x2`).
- **MacBook / Windows:** Use the Menu Bar / System Tray icon, press `Cmd+Shift+M` (`Ctrl+Shift+M`), or toggle **Floating Bar** inside Live Meeting Studio.
- **iPhone (`$0`):** Open Apple **Shortcuts** -> `+` -> **Open URLs** -> paste `https://<your-host>/?quick=meeting` (or `interpreter`, `bridge`, `latest`) -> place Apple's Shortcuts widget on your Home Screen, Lock Screen, or Action Button.

## 3. Zero-Leftover Clean Uninstall
1. Open **AuriTolk -> Models & Privacy -> Wipe Everything (Pre-Uninstall Clean)** and confirm **`Verified: 0 B remaining`**.
2. **macOS:** Drag `AuriTolk.app` from `Applications` to Trash.
3. **Windows:** Uninstall via **Settings -> Apps** (and check *"Remove downloaded AI models and saved vault data"*).
4. **Android / iPhone PWA:** Uninstall the app or remove the Home Screen icon — the OS sandbox deletes all remaining app data cleanly.
