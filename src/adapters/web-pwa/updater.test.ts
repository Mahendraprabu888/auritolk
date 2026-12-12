import { cpSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import {
  compareSemver,
  isTrustedReleaseManifestUrl,
  OfflineFirstUpdaterAdapter,
} from './updater';

describe('Phase 4: Signed Updater & Release Automation Scripts', () => {
  it('compares SemVer strings accurately including leading v prefixes', () => {
    expect(compareSemver('0.1.0', '0.1.1')).toBe(1);
    expect(compareSemver('0.1.0', 'v1.0.0')).toBe(1);
    expect(compareSemver('1.2.3', '1.2.3')).toBe(0);
    expect(compareSemver('2.0.0', '1.9.9')).toBe(-1);
  });

  it('strictly restricts update checks to HTTPS GitHub Releases / Pages origins', () => {
    expect(
      isTrustedReleaseManifestUrl(
        'https://github.com/myuser/auritolk/releases/latest/download/latest.json',
      ),
    ).toBe(true);
    expect(isTrustedReleaseManifestUrl('https://myuser.github.io/auritolk/latest.json')).toBe(true);
    expect(isTrustedReleaseManifestUrl('http://github.com/myuser/auritolk/latest.json')).toBe(false);
    expect(isTrustedReleaseManifestUrl('https://evil.example/latest.json')).toBe(false);
  });

  it('detects signed updates cleanly and degrades gracefully when offline', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        version: 'v0.2.0',
        notes: 'Faster Intel AVX2 Whisper & new Tamil Piper voice.',
        platforms: {
          'darwin-x86_64': {
            url: 'https://github.com/myuser/auritolk/releases/download/v0.2.0/AuriTolk.app.tar.gz',
            signature: 'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWdu...',
          },
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const updater = new OfflineFirstUpdaterAdapter(
      'https://github.com/myuser/auritolk/releases/latest/download/latest.json',
    );
    const result = await updater.checkForUpdates('0.1.0');
    expect(result.updateAvailable).toBe(true);
    expect(result.latestVersion).toBe('0.2.0');
    expect(result.signatureVerified).toBe(true);

    // Offline failure degrades cleanly without throwing
    fetchMock.mockRejectedValueOnce(new Error('Network offline'));
    const offlineResult = await updater.checkForUpdates('0.1.0');
    expect(offlineResult.updateAvailable).toBe(false);
    expect(offlineResult.releaseNotes).toContain('100% locally');

    vi.unstubAllGlobals();
  });

  it('apply-android-overlay.mjs overlays Kotlin/XML and enforces allowBackup=false idempotently', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'auritolk-android-test-'));
    try {
      const repoRoot = resolve(process.cwd());
      cpSync(
        join(repoRoot, 'src-tauri/android-templates'),
        join(sandbox, 'src-tauri/android-templates'),
        { recursive: true },
      );
      const manifestDir = join(sandbox, 'src-tauri/gen/android/app/src/main');
      mkdirSync(manifestDir, { recursive: true });
      writeFileSync(
        join(manifestDir, 'AndroidManifest.xml'),
        `<manifest xmlns:android="http://schemas.android.com/apk/res/android">\n    <application android:allowBackup="true">\n    </application>\n</manifest>\n`,
        'utf8',
      );

      const overlayMod = (await import(
        pathToFileURL(join(repoRoot, 'scripts/apply-android-overlay.mjs')).href
      )) as { applyAndroidOverlay: (root: string) => { manifestUpdated: boolean } };
      overlayMod.applyAndroidOverlay(sandbox);
      // Run twice to guarantee idempotency
      overlayMod.applyAndroidOverlay(sandbox);

      const merged = readFileSync(join(manifestDir, 'AndroidManifest.xml'), 'utf8');
      expect(merged).toContain('android:allowBackup="false"');
      expect(merged).not.toContain('android:allowBackup="true"');
      expect(merged.match(/AuriTolkWidgetProvider/g)?.length).toBe(1);
      expect(merged).toContain('AuriTolkAudioService');
      expect(merged).toContain('android.permission.FOREGROUND_SERVICE_MICROPHONE');
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('bump-version.mjs synchronizes all 4 version files atomically and rejects invalid SemVer', async () => {
    const sandbox = mkdtempSync(join(tmpdir(), 'auritolk-bump-test-'));
    try {
      mkdirSync(join(sandbox, 'src-tauri'), { recursive: true });
      mkdirSync(join(sandbox, 'src'), { recursive: true });
      writeFileSync(join(sandbox, 'package.json'), JSON.stringify({ name: 'auritolk', version: '0.1.0' }));
      writeFileSync(join(sandbox, 'src-tauri/tauri.conf.json'), JSON.stringify({ version: '0.1.0' }));
      writeFileSync(join(sandbox, 'src-tauri/Cargo.toml'), '[package]\nname = "auritolk"\nversion = "0.1.0"\n');
      writeFileSync(join(sandbox, 'src/App.tsx'), "const APP_VERSION = '0.1.0';\n");

      const bumpMod = (await import(
        pathToFileURL(join(resolve(process.cwd()), 'scripts/bump-version.mjs')).href
      )) as { syncVersionFiles: (v: string, root: string) => { version: string } };
      expect(() => bumpMod.syncVersionFiles('v1.2', sandbox)).toThrow(/Invalid SemVer/i);

      bumpMod.syncVersionFiles('1.2.3', sandbox);
      expect(JSON.parse(readFileSync(join(sandbox, 'package.json'), 'utf8')).version).toBe('1.2.3');
      expect(JSON.parse(readFileSync(join(sandbox, 'src-tauri/tauri.conf.json'), 'utf8')).version).toBe('1.2.3');
      expect(readFileSync(join(sandbox, 'src-tauri/Cargo.toml'), 'utf8')).toContain('version = "1.2.3"');
      expect(readFileSync(join(sandbox, 'src/App.tsx'), 'utf8')).toContain("const APP_VERSION = '1.2.3';");
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });
});
