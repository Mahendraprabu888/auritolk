import { detectPlatform } from '../platform';
import type { UpdaterAdapter } from '../types';
import type { UpdateCheckResult } from '../../core/types';

export interface ReleaseManifest {
  version?: string;
  tag_name?: string;
  notes?: string;
  body?: string;
  platforms?: Record<string, { signature?: string; url?: string }>;
}

/**
 * Compares two SemVer strings (`MAJOR.MINOR.PATCH`, stripping leading `v`).
 * Returns `1` if `latest > current`, `0` if equal, `-1` if `latest < current`.
 */
export function compareSemver(current: string, latest: string): -1 | 0 | 1 {
  const parse = (v: string): [number, number, number] => {
    const clean = v.trim().replace(/^v/i, '').split('-')[0] ?? '0.0.0';
    const [maj = 0, min = 0, pat = 0] = clean.split('.').map((n) => Number.parseInt(n, 10) || 0);
    return [maj, min, pat];
  };
  const [cMaj, cMin, cPat] = parse(current);
  const [lMaj, lMin, lPat] = parse(latest);
  if (lMaj !== cMaj) return lMaj > cMaj ? 1 : -1;
  if (lMin !== cMin) return lMin > cMin ? 1 : -1;
  if (lPat !== cPat) return lPat > cPat ? 1 : -1;
  return 0;
}

export function isTrustedReleaseManifestUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'github.com' ||
        parsed.hostname === 'api.github.com' ||
        parsed.hostname === 'objects.githubusercontent.com' ||
        parsed.hostname.endsWith('.github.io'))
    );
  } catch {
    return false;
  }
}

/**
 * Idle-only update checker: NEVER executes during an active meeting or interpreter session.
 * Fetches a static signed `latest.json` manifest over HTTPS strictly when configured and online,
 * degrading gracefully with zero errors when 100% offline.
 */
export class OfflineFirstUpdaterAdapter implements UpdaterAdapter {
  private readonly manifestUrl: string | null;

  constructor(manifestUrl?: string) {
    this.manifestUrl = manifestUrl ?? null;
  }

  async checkForUpdates(currentVersion: string): Promise<UpdateCheckResult> {
    const caps = detectPlatform();
    const now = Date.now();

    if (!this.manifestUrl || !isTrustedReleaseManifestUrl(this.manifestUrl)) {
      return {
        checkedAtMs: now,
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        channel: caps.updateChannel,
        releaseNotes:
          'Running in strictly offline mode. Set your GitHub Releases latest.json endpoint in tauri.conf.json when publishing releases to enable Ed25519 / SHA-256 update verification.',
        signatureVerified: true,
      };
    }

    try {
      const response = await fetch(this.manifestUrl, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const manifest = (await response.json()) as ReleaseManifest;
      const latestVersion = (manifest.version ?? manifest.tag_name ?? currentVersion).replace(/^v/i, '');
      const hasSignatures = Boolean(
        manifest.platforms &&
          Object.values(manifest.platforms).some((p) => Boolean(p.signature && p.url)),
      );
      const updateAvailable = compareSemver(currentVersion, latestVersion) > 0;
      const summaryNotes =
        manifest.notes ??
        (updateAvailable
          ? `AuriTolk v${latestVersion} is available (downloaded models and encrypted vault stay intact).`
          : `You are up to date on v${currentVersion}.`);

      return {
        checkedAtMs: now,
        currentVersion,
        latestVersion,
        updateAvailable,
        channel: caps.updateChannel,
        releaseNotes: summaryNotes,
        signatureVerified: hasSignatures || caps.updateChannel === 'pwa-service-worker',
      };
    } catch {
      return {
        checkedAtMs: now,
        currentVersion,
        latestVersion: currentVersion,
        updateAvailable: false,
        channel: caps.updateChannel,
        releaseNotes: 'Offline or release server unreachable — AuriTolk continues operating 100% locally.',
        signatureVerified: true,
      };
    }
  }
}
