import type { PlatformKind } from '../../core/types';

export interface OfflineGuideArticle {
  id: string;
  title: string;
  category: 'audio' | 'interpreter' | 'widgets' | 'bridge' | 'privacy' | 'install';
  platforms: PlatformKind[];
  summary: string;
  steps: string[];
}

export const OFFLINE_GUIDES: readonly OfflineGuideArticle[] = [
  {
    id: 'earbuds-desktop',
    title: 'Earbuds & Wired Earphones on MacBook & Windows',
    category: 'audio',
    platforms: ['macos', 'windows', 'web-pwa'],
    summary: 'Capture both your voice and remote meeting participants cleanly while wearing earbuds — zero virtual cables needed.',
    steps: [
      'Plug in wired earphones or connect your Bluetooth earbuds before starting the session.',
      'In Live Meeting Studio, select Audio Mode -> Earbuds / System Loopback.',
      'On macOS 14.2+, grant Screen & System Audio Recording + Microphone once in System Settings.',
      'On Windows, WASAPI Loopback captures your active earbud output automatically alongside your Mic.',
      'Switching to laptop speakers? Switch Audio Mode -> Device Speaker so echo duplicates are prevented.',
    ],
  },
  {
    id: 'earbuds-mobile',
    title: 'Using Earbuds vs. Speaker on Android & iPhone',
    category: 'audio',
    platforms: ['android', 'ios-pwa'],
    summary: 'Best practices around mobile OS VoIP sandboxing for Zoom, Teams, phone calls, and in-person meetings.',
    steps: [
      'For in-person or speakerphone meetings, use Device Speaker mode — your phone mic captures everyone cleanly.',
      'On Android (.apk), enable the Foreground Service notification so recording keeps running if the screen locks.',
      'Because iOS and many Android VoIP apps block third-party apps from tapping internal earbud call audio, pair your phone to your MacBook/Windows AuriTolk app via the zero-internet LAN QR Bridge when taking laptop calls.',
      'On iPhone, install AuriTolk via Safari -> Share -> Add to Home Screen so cached offline models stay permanent.',
    ],
  },
  {
    id: 'voice-interpreter',
    title: 'Public Voice-to-Voice Interpreter Mode (Face-to-Face)',
    category: 'interpreter',
    platforms: ['macos', 'windows', 'android', 'ios-pwa', 'web-pwa'],
    summary: 'Real-time two-way spoken audio translation in public conversations with automatic language detection.',
    steps: [
      'Open the Voice Interpreter tab and pick Your Language (leave Partner on Auto-Detect for 50+ languages).',
      'Tap Flip Top Panel 180° when sitting across a counter or table so both people read effortlessly.',
      'Speak naturally — AuriTolk translates and speaks aloud using offline OS or Piper ONNX voices.',
      'The Anti-Echo Mic Gate automatically pauses your mic (+200 ms tail guard) while AuriTolk speaks aloud so it never hears itself.',
      'Expect ~1.0–2.5s phrase latency on laptops and ~1.5–3.5s on phones since 100% of AI runs privately offline.',
    ],
  },
  {
    id: 'widgets-all-platforms',
    title: 'Setting Up Handy Home Screen, Menu Bar & iPhone Shortcut Widgets',
    category: 'widgets',
    platforms: ['macos', 'windows', 'android', 'ios-pwa', 'web-pwa'],
    summary: 'Launch live translation, voice interpreting, or laptop pairing in 1 tap on every device at $0.',
    steps: [
      'Android (.apk): Long-press your Home Screen -> Widgets -> AuriTolk -> add the 4x1 bar or 2x2 card. While active, neutral Pause/Pin/Stop controls also appear on your Lock Screen.',
      'MacBook & Windows: Click the AuriTolk Menu Bar / System Tray icon, press Cmd+Shift+M (Ctrl+Shift+M), or pop out the Anti-Capture Floating Subtitles Bar right below your webcam.',
      'iPhone ($0 Offline PWA): Open Apple Shortcuts -> tap + -> Add Action -> "Open URLs" -> paste your AuriTolk deep link (/?quick=meeting or /?quick=interpreter) -> add the Apple Shortcuts 2x2 widget to your Home Screen, Lock Screen, or iPhone Action Button.',
    ],
  },
  {
    id: 'lan-wifi-bridge',
    title: 'Zero-Internet Local Wi-Fi / Hotspot QR Bridge',
    category: 'bridge',
    platforms: ['macos', 'windows', 'android', 'ios-pwa', 'web-pwa'],
    summary: 'Connect phone <-> laptop securely over local Wi-Fi or a phone hotspot with end-to-end encryption.',
    steps: [
      'Connect both your laptop and phone to the same Wi-Fi network or your phone personal hotspot (no internet required).',
      'On your laptop, open LAN Bridge and toggle Enable Encrypted Bridge (OFF by default).',
      'Choose Companion Viewer (read laptop captions on phone) or Mobile Mic Offload (send phone audio to laptop AI).',
      'Scan the 60-second ephemeral QR code from your phone, confirm the 6-digit verification code matches, and click Approve Device on the laptop.',
    ],
  },
  {
    id: 'clean-delete-and-uninstall',
    title: 'Zero-Leftover Clean Deletion & Uninstall Guide',
    category: 'privacy',
    platforms: ['macos', 'windows', 'android', 'ios-pwa', 'web-pwa'],
    summary: 'Remove individual meetings, heavy AI models, or 100% of app data with verified 0 B remaining.',
    steps: [
      'Per-Meeting Delete: Open History -> select any session -> click Clean Delete. That exact encrypted .vault record is immediately purged with zero database journal remnants.',
      'Reclaim Model Space: Open Models & Privacy -> remove any downloaded STT, LLM, or TTS pack individually.',
      'Before Uninstalling on macOS: Open Models & Privacy -> click "Wipe Everything (Verified 0 B)" so Keychain keys and Application Support models are completely gone, then drag AuriTolk.app to Trash.',
      'Uninstalling on Windows: Use Add/Remove Programs and check "Remove all downloaded AI models and saved vault data", or run Wipe Everything inside the app first.',
    ],
  },
  {
    id: 'unsigned-installer-trust',
    title: '$0 Unsigned Installer Trust Steps (macOS & Windows)',
    category: 'install',
    platforms: ['macos', 'windows'],
    summary: 'How to approve the one-time OS security prompt safely when using $0 community-built installers.',
    steps: [
      'To keep AuriTolk 100% free ($0), installers do not purchase paid Apple/Microsoft EV signing certificates — however, in-app updates ARE cryptographically signed with Ed25519 keys.',
      'macOS (.dmg): Drag AuriTolk to Applications -> Right-click AuriTolk -> Open (or open System Settings -> Privacy & Security -> scroll down -> click "Open Anyway").',
      'Windows (.msi / .exe): When Microsoft Defender SmartScreen appears, click "More info" -> click "Run anyway".',
      'Verify the SHA-256 checksum listed on the GitHub Release page before installing.',
    ],
  },
];
