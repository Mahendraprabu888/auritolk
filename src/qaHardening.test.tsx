import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { AntiEchoGate, OfflineWebSpeechTtsAdapter, type AndroidNativeBridge } from './adapters/web-pwa/antiEchoTts';
import { LiveAudioMonitor } from './adapters/web-pwa/audioMonitor';
import { OfflineFirstUpdaterAdapter, isTrustedReleaseManifestUrl } from './adapters/web-pwa/updater';
import { CURRENT_SCHEMA_VERSION, type MeetingSession } from './core/types';
import { GuidesView } from './features/guides/GuidesView';
import { copySummaryWithPrivacy, exportAsDocx, shareOrDownloadArtifact } from './features/history/exporters';
import { detectPlatform } from './adapters/platform';
import { App } from './App';
// @ts-expect-error ESM script without .d.ts
import { applyAndroidOverlay } from '../scripts/apply-android-overlay.mjs';

function makeSampleSession(): MeetingSession {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'qa-session-1',
    title: 'QA Multilingual Sync',
    mode: 'meeting',
    audioMode: 'device-speaker',
    sourceLanguage: 'auto',
    targetLanguage: 'en',
    createdAtMs: 1_700_000_000_000,
    endedAtMs: 1_700_000_060_000,
    durationMs: 60_000,
    segments: [
      {
        id: 'seg-1',
        timestampMs: 1_700_000_001_000,
        offsetMs: 1_000,
        speaker: 'meeting',
        detectedLanguage: 'ta',
        originalText: 'பாதுகாப்பு சோதனை முடிந்தது',
        translatedText: 'Security audit completed.',
        targetLanguage: 'en',
        pinned: true,
      },
    ],
    summary: {
      style: 'executive',
      language: 'en',
      overview: 'Security audit completed cleanly.',
      keyPoints: ['Security audit completed.'],
      decisions: ['Ship QA hotfix'],
      actionItems: ['Verify Android mic check'],
      followUps: [],
      generatedAtMs: 1_700_000_060_000,
    },
    incognito: false,
  };
}

describe('Cross-Platform QA Hardening Suite', () => {
  afterEach(() => {
    delete (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__;
    vi.restoreAllMocks();
  });

  it('LiveAudioMonitor falls back to plain {audio:true} on OverconstrainedError and resumes suspended AudioContext', async () => {
    const resumeMock = vi.fn(async () => undefined);
    const closeMock = vi.fn(async () => undefined);
    const stopTrackMock = vi.fn();

    class FakeAudioContext {
      state = 'suspended';
      currentTime = 0;
      resume = resumeMock;
      close = closeMock;
      createMediaStreamSource() {
        return { connect: vi.fn() };
      }
      createAnalyser() {
        return {
          fftSize: 512,
          getFloatTimeDomainData: (arr: Float32Array) => {
            arr.fill(0.1);
          },
        };
      }
      createOscillator() {
        return {
          type: 'sine',
          frequency: { setValueAtTime: vi.fn() },
          connect: vi.fn(),
          start: vi.fn(),
          stop: vi.fn(),
        };
      }
      createGain() {
        return {
          gain: { setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn() },
          connect: vi.fn(),
        };
      }
      destination = {};
    }

    vi.stubGlobal('AudioContext', FakeAudioContext);
    const getUserMediaMock = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('Constraint not satisfied'), { name: 'OverconstrainedError' }))
      .mockResolvedValueOnce({ getTracks: () => [{ stop: stopTrackMock }] });
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: getUserMediaMock },
    });

    const monitor = new LiveAudioMonitor();
    const res = await monitor.startMicMonitor(() => undefined);
    expect(res.ok).toBe(true);
    expect(getUserMediaMock).toHaveBeenCalledTimes(2);
    expect(resumeMock).toHaveBeenCalledTimes(1);

    monitor.stopMicMonitor();
    expect(stopTrackMock).toHaveBeenCalledTimes(1);

    const chimeOk = await monitor.playLocalEarbudTestChime();
    expect(chimeOk).toBe(true);
    expect(resumeMock).toHaveBeenCalledTimes(2);
  });

  it('LiveAudioMonitor maps NotAllowedError to an actionable permission message', async () => {
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: {
        getUserMedia: vi.fn().mockRejectedValue(
          Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' }),
        ),
      },
    });
    const monitor = new LiveAudioMonitor();
    const res = await monitor.startMicMonitor(() => undefined);
    expect(res.ok).toBe(false);
    expect(res.error).toContain('OS App Permissions');
  });

  it('routes Android native TTS, FileProvider Share Sheet, and concealed clipboard through __AURITOLK_ANDROID__', async () => {
    const speakMock = vi.fn(() => true);
    const stopTtsMock = vi.fn();
    const shareMock = vi.fn(() => true);
    const copyMock = vi.fn(() => true);

    const androidBridge: AndroidNativeBridge = {
      speak: speakMock,
      stopTts: stopTtsMock,
      shareOrSaveFile: shareMock,
      copyConcealed: copyMock,
    };
    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = androidBridge;

    vi.useFakeTimers();
    try {
      const gate = new AntiEchoGate(0);
      const tts = new OfflineWebSpeechTtsAdapter(gate);
      expect(tts.isSupported()).toBe(true);

      const speakPromise = tts.speak({ text: 'Hello Android', languageCode: 'en', rate: 1.0 });
      expect(speakMock).toHaveBeenCalledWith('Hello Android', 'en-US', 1.0);
      expect(gate.isMicMuted()).toBe(true);
      await vi.runAllTimersAsync();
      await speakPromise;
      expect(gate.isMicMuted()).toBe(false);

      tts.stop();
      expect(stopTtsMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }

    const session = makeSampleSession();
    const docx = exportAsDocx(session);
    const delivery = await shareOrDownloadArtifact(docx, false);
    expect(delivery).toBe('shared');
    expect(shareMock).toHaveBeenCalledTimes(1);
    const [filename, mime, b64] = shareMock.mock.calls[0] as unknown as [string, string, string];
    expect(filename).toBe('QA-Multilingual-Sync.docx');
    expect(mime).toContain('wordprocessingml.document');
    // Decoded base64 starts with PK ZIP magic bytes
    expect(atob(b64).slice(0, 2)).toBe('PK');

    const copied = await copySummaryWithPrivacy(session, 0);
    expect(copied.copied).toBe(true);
    expect(copyMock).toHaveBeenCalledTimes(1);
  });

  it('consumes Android Home Screen Widget quick actions on launch and live intent dispatch', async () => {
    const consumeMock = vi.fn(() => 'interpreter');
    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      consumePendingQuickAction: consumeMock,
    };

    render(<App />);
    await waitFor(() => {
      expect(screen.getByText(/Live Voice-to-Voice Interpreter/i)).toBeInTheDocument();
    });
    expect(consumeMock).toHaveBeenCalledTimes(1);

    // Live onNewIntent event switches to LAN QR Bridge
    window.dispatchEvent(new CustomEvent('auritolk-quick-action', { detail: 'bridge' }));
    await waitFor(() => {
      expect(screen.getByText(/Encrypted Local Wi-Fi Bridge/i)).toBeInTheDocument();
    });
  });

  it('preserves GitHub Pages subpath in GuidesView iPhone Shortcut URLs', () => {
    window.history.replaceState({}, '', '/auritolk/');
    const caps = detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    render(<GuidesView capabilities={caps} onRerunWizard={() => undefined} />);
    const codes = screen.getAllByText(/\/auritolk\/\?quick=/);
    expect(codes.length).toBe(4);
    window.history.replaceState({}, '', '/');
  });

  it('supports GitHub Releases API tag_name in OfflineFirstUpdaterAdapter', async () => {
    const apiUrl = 'https://api.github.com/repos/Mahendraprabu888/auritolk/releases/latest';
    expect(isTrustedReleaseManifestUrl(apiUrl)).toBe(true);

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ tag_name: 'v0.2.0', body: 'New offline improvements' }),
      }),
    );

    const updater = new OfflineFirstUpdaterAdapter(apiUrl);
    const res = await updater.checkForUpdates('0.1.0');
    expect(res.updateAvailable).toBe(true);
    expect(res.latestVersion).toBe('0.2.0');
  });

  it('apply-android-overlay.mjs injects MODIFY_AUDIO_SETTINGS, RECORD_AUDIO, MainActivity.kt, and avoids duplicate FileProvider', () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), 'auritolk-android-qa-'));
    try {
      const templatesSrc = join(process.cwd(), 'src-tauri/android-templates');
      const templatesDst = join(fakeRoot, 'src-tauri/android-templates');
      const androidMain = join(fakeRoot, 'src-tauri/gen/android/app/src/main');
      mkdirSync(join(androidMain, 'java/com/auritolk/app'), { recursive: true });
      mkdirSync(join(fakeRoot, 'src-tauri'), { recursive: true });
      // Copy real Android templates into temp dir
      cpSync(templatesSrc, templatesDst, { recursive: true });

      const sampleManifest = `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.INTERNET" />
    <application android:allowBackup="true" android:label="AuriTolk">
        <activity android:name=".MainActivity" android:exported="true" />
        <provider android:name="androidx.core.content.FileProvider" android:authorities="\${applicationId}.fileprovider" android:exported="false" android:grantUriPermissions="true">
            <meta-data android:name="android.support.FILE_PROVIDER_PATHS" android:resource="@xml/file_paths" />
        </provider>
    </application>
</manifest>`;
      writeFileSync(join(androidMain, 'AndroidManifest.xml'), sampleManifest, 'utf8');

      // Run twice to verify full idempotency
      applyAndroidOverlay(fakeRoot);
      applyAndroidOverlay(fakeRoot);

      const finalManifest = readFileSync(join(androidMain, 'AndroidManifest.xml'), 'utf8');
      expect(finalManifest).toContain('android:allowBackup="false"');
      expect(finalManifest).toContain('android.permission.RECORD_AUDIO');
      expect(finalManifest).toContain('android.permission.MODIFY_AUDIO_SETTINGS');
      expect(finalManifest).toContain('android.hardware.microphone');
      expect(finalManifest).toContain('.AuriTolkAudioService');
      expect(finalManifest).toContain('.AuriTolkWidgetProvider');
      // Must NOT duplicate Tauri's existing FileProvider
      expect(finalManifest.match(/androidx\.core\.content\.FileProvider/g)?.length).toBe(1);
      expect(existsSync(join(androidMain, 'java/com/auritolk/app/MainActivity.kt'))).toBe(true);
      expect(
        readFileSync(join(androidMain, 'java/com/auritolk/app/MainActivity.kt'), 'utf8'),
      ).toContain('__AURITOLK_ANDROID__');
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }
  });
});
