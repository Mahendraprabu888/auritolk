import type { AppTab, PlatformKind } from '../core/types';

export interface PlatformCapabilities {
  platform: PlatformKind;
  isTauriNative: boolean;
  isStandalonePwa: boolean;
  osLabel: string;
  supportsSystemLoopback: boolean;
  supportsNativeAntiCapture: boolean;
  supportsNativeHomeWidget: boolean;
  supportsFloatingOverlay: boolean;
  updateChannel: 'tauri-ed25519' | 'android-apk-sha256' | 'pwa-service-worker';
  installerExtension: string;
}

export function detectPlatform(userAgent?: string): PlatformCapabilities {
  const ua = userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const isTauriNative =
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__);

  const isStandalonePwa =
    typeof window !== 'undefined' &&
    (window.matchMedia?.('(display-mode: standalone)').matches ||
      Boolean((navigator as unknown as Record<string, unknown>).standalone));

  const lower = ua.toLowerCase();

  let platform: PlatformKind = 'web-pwa';
  let osLabel = 'Desktop Browser / PWA';
  if (/iphone|ipad|ipod/.test(lower) || (/macintosh/.test(lower) && typeof navigator !== 'undefined' && navigator.maxTouchPoints > 1)) {
    platform = 'ios-pwa';
    osLabel = 'iPhone / iPad (Offline PWA)';
  } else if (/android/.test(lower)) {
    platform = 'android';
    osLabel = isTauriNative ? 'Android (.apk)' : 'Android (PWA)';
  } else if (/windows/.test(lower)) {
    platform = 'windows';
    osLabel = isTauriNative ? 'Windows (.msi / .exe)' : 'Windows (Web / PWA)';
  } else if (/mac os x|macintosh/.test(lower)) {
    platform = 'macos';
    osLabel = isTauriNative ? 'macOS (.dmg)' : 'macOS (Web / PWA)';
  }

  const isDesktop = platform === 'macos' || platform === 'windows';

  return {
    platform,
    isTauriNative,
    isStandalonePwa,
    osLabel,
    supportsSystemLoopback: isDesktop,
    supportsNativeAntiCapture: isTauriNative,
    supportsNativeHomeWidget: platform === 'android',
    supportsFloatingOverlay: isDesktop,
    updateChannel:
      isTauriNative && platform === 'android'
        ? 'android-apk-sha256'
        : isTauriNative
          ? 'tauri-ed25519'
          : 'pwa-service-worker',
    installerExtension:
      platform === 'macos'
        ? '.dmg'
        : platform === 'windows'
          ? '.msi / .exe'
          : platform === 'android'
            ? '.apk'
            : 'Add to Home Screen (PWA)',
  };
}

export interface QuickActionRoute {
  tab: AppTab;
  autoStart?: boolean;
  openLatest?: boolean;
  openScanner?: boolean;
}

/**
 * Resolves Android Home Screen Widget intents, Desktop tray quick actions,
 * and iPhone PWA / iOS Shortcut deep links (`/?quick=...`).
 */
export function parseQuickActionRoute(search: string): QuickActionRoute | null {
  const params = new URLSearchParams(search);
  const quick = params.get('quick');
  switch (quick) {
    case 'meeting':
    case 'record':
      return { tab: 'meeting', autoStart: true };
    case 'interpreter':
    case 'voice':
      return { tab: 'interpreter', autoStart: true };
    case 'bridge':
    case 'scan':
      return { tab: 'bridge', openScanner: true };
    case 'latest':
    case 'history':
      return { tab: 'history', openLatest: true };
    default:
      return null;
  }
}
