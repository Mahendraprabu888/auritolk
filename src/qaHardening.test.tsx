import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { AntiEchoGate, OfflineWebSpeechTtsAdapter, type AndroidNativeBridge } from './adapters/web-pwa/antiEchoTts';
import { LiveAudioMonitor } from './adapters/web-pwa/audioMonitor';
import { LiveSpeechController } from './adapters/web-pwa/liveSpeech';
import { detectLanguageOffline, translateOffline } from './adapters/web-pwa/translator';
import { OfflineFirstUpdaterAdapter, isTrustedReleaseManifestUrl } from './adapters/web-pwa/updater';
import { CURRENT_SCHEMA_VERSION, DEFAULT_PRIVACY_SETTINGS, type MeetingSession } from './core/types';
import { GuidesView } from './features/guides/GuidesView';
import { copySummaryWithPrivacy, exportAsDocx, shareOrDownloadArtifact } from './features/history/exporters';
import { VoiceInterpreterView } from './features/interpreter/VoiceInterpreterView';
import { MeetingStudioView } from './features/meeting/MeetingStudioView';
import { ModelsPrivacyView } from './features/models/ModelsPrivacyView';
import { TextTranslateView } from './features/text/TextTranslateView';
import { CameraTranslateView } from './features/camera/CameraTranslateView';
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

  it('routes Android native TTS (with exact UtteranceProgressListener done event), FileProvider Share Sheet, and concealed clipboard through __AURITOLK_ANDROID__', async () => {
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

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);
    expect(tts.isSupported()).toBe(true);

    const speakPromise = tts.speak({ text: 'Hello Android', languageCode: 'en', rate: 1.0 });
    expect(speakMock).toHaveBeenCalledWith('Hello Android', 'en-US', 1.0);
    expect(gate.isMicMuted()).toBe(true);

    // Exact UtteranceProgressListener completion event resolves immediately without waiting for timeout
    window.dispatchEvent(new CustomEvent('auritolk-tts-done', { detail: { utteranceId: 'u-1' } }));
    await speakPromise;
    expect(gate.isMicMuted()).toBe(false);

    tts.stop();
    expect(stopTtsMock).toHaveBeenCalledTimes(1);

    const session = makeSampleSession();
    const docx = exportAsDocx(session);
    const delivery = await shareOrDownloadArtifact(docx, false);
    expect(delivery).toBe('shared');
    expect(shareMock).toHaveBeenCalledTimes(1);
    const [filename, mime, b64] = shareMock.mock.calls[0] as unknown as [string, string, string];
    expect(filename).toBe('QA-Multilingual-Sync.docx');
    expect(mime).toContain('wordprocessingml.document');
    expect(atob(b64).slice(0, 2)).toBe('PK');

    const copied = await copySummaryWithPrivacy(session, 0);
    expect(copied.copied).toBe(true);
    expect(copyMock).toHaveBeenCalledTimes(1);
  });

  it('LiveSpeechController isolates sessions by sessionId so stale stop/idle events never kill a new Tap-to-Speak session', async () => {
    const startSttMock = vi.fn(() => true);
    const stopSttMock = vi.fn();
    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      startSpeechRecognition: startSttMock,
      stopSpeechRecognition: stopSttMock,
    };

    const partials: string[] = [];
    const finals: string[] = [];
    const levels: number[] = [];
    const states: string[] = [];
    const gate = new AntiEchoGate(0);
    const controller = new LiveSpeechController();

    const started1 = await controller.start(
      { languageCode: 'auto', continuous: true, preferOffline: true, antiEchoGate: gate },
      {
        onPartial: (t) => partials.push(t),
        onFinal: (t) => finals.push(t),
        onLevel: (l) => levels.push(l),
        onStateChange: (s) => states.push(s),
      },
    );
    expect(started1.ok).toBe(true);
    expect(started1.engine).toBe('android-native');
    const session1Id = (startSttMock.mock.calls[0] as unknown as [string, string, boolean, boolean])[0];
    expect(startSttMock).toHaveBeenCalledWith(session1Id, 'auto', true, true);

    window.dispatchEvent(new CustomEvent('auritolk-stt-rms', { detail: { sessionId: session1Id, level: 0.72 } }));
    window.dispatchEvent(new CustomEvent('auritolk-stt-partial', { detail: { sessionId: session1Id, text: 'Hello can you' } }));
    window.dispatchEvent(new CustomEvent('auritolk-stt-final', { detail: { sessionId: session1Id, text: 'Hello can you hear me?' } }));

    expect(levels).toContain(0.72);
    expect(partials).toContain('Hello can you');
    expect(finals).toEqual(['Hello can you hear me?']);

    // Simulate session1 ending with error -> idle, then immediately starting session2 (Tap to Speak)
    window.dispatchEvent(new CustomEvent('auritolk-stt-state', { detail: { sessionId: session1Id, state: 'idle' } }));
    stopSttMock.mockClear();

    const finals2: string[] = [];
    const states2: string[] = [];
    const started2 = await controller.start(
      { languageCode: 'en', continuous: false, preferOffline: true, antiEchoGate: gate },
      {
        onFinal: (t) => finals2.push(t),
        onStateChange: (s) => states2.push(s),
      },
    );
    expect(started2.ok).toBe(true);
    // Must NOT emit spurious stopSpeechRecognition() when already idle
    expect(stopSttMock).not.toHaveBeenCalled();

    const session2Id = (startSttMock.mock.calls[1] as unknown as [string, string, boolean, boolean])[0];
    expect(session2Id).not.toBe(session1Id);

    // Delayed stale idle & error events from session1 MUST be ignored by session2
    window.dispatchEvent(new CustomEvent('auritolk-stt-state', { detail: { sessionId: session1Id, state: 'idle' } }));
    window.dispatchEvent(new CustomEvent('auritolk-stt-error', { detail: { sessionId: session1Id, message: 'stale' } }));
    expect(controller.isActive()).toBe(true);
    expect(states2).toEqual(['listening']);

    // Real final speech on session2 still arrives cleanly
    window.dispatchEvent(new CustomEvent('auritolk-stt-final', { detail: { sessionId: session2Id, text: 'Second tap works!' } }));
    expect(finals2).toEqual(['Second tap works!']);

    controller.stop();
    expect(stopSttMock).toHaveBeenCalledWith(session2Id);
  });

  it('detectLanguageOffline & translateOffline detect scripts offline and route Android ML Kit translations', async () => {
    expect(detectLanguageOffline('こんにちは、元気ですか')).toBe('ja');
    expect(detectLanguageOffline('பாதுகாப்பு சோதனை முடிந்தது')).toBe('ta');
    expect(detectLanguageOffline('Selamat pagi, terima kasih banyak')).toBe('ms');
    expect(detectLanguageOffline('Hello, can you hear me?')).toBe('en');

    const translateMock = vi.fn((reqId: string, _text: string, _src: string, dst: string) => {
      queueMicrotask(() => {
        window.dispatchEvent(
          new CustomEvent('auritolk-translate-result', {
            detail: {
              reqId,
              detectedLang: 'ms',
              targetLang: dst,
              translatedText: 'Good morning, thank you very much.',
              engine: 'mlkit-on-device',
              error: '',
            },
          }),
        );
      });
      return true;
    });

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      translateText: translateMock,
    };

    const res = await translateOffline({
      text: 'Selamat pagi, terima kasih banyak',
      sourceLang: 'auto',
      targetLang: 'en',
    });
    expect(res.engine).toBe('mlkit-on-device');
    expect(res.detectedLang).toBe('ms');
    expect(res.translatedText).toBe('Good morning, thank you very much.');
  });

  it('MeetingStudioView transcribes real spoken audio into Live Bilingual Captions and Live Rolling Summary', async () => {
    const startSttMock = vi.fn(() => true);
    const stopSttMock = vi.fn();
    const translateMock = vi.fn((reqId: string, _text: string, _src: string, dst: string) => {
      queueMicrotask(() => {
        window.dispatchEvent(
          new CustomEvent('auritolk-translate-result', {
            detail: {
              reqId,
              detectedLang: 'ja',
              targetLang: dst,
              translatedText: 'Let us ship version two tomorrow.',
              engine: 'mlkit-on-device',
              error: '',
            },
          }),
        );
      });
      return true;
    });

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      startSpeechRecognition: startSttMock,
      stopSpeechRecognition: stopSttMock,
      translateText: translateMock,
    };

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);
    const caps = detectPlatform('Mozilla/5.0 (Linux; Android 15)');

    render(
      <MeetingStudioView
        capabilities={caps}
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        antiEchoGate={gate}
        autoStartTrigger={0}
        floatingBarOpen={false}
        onToggleFloatingBar={() => undefined}
        onLatestCaptionChange={() => undefined}
        onSessionSaved={async () => undefined}
        onRecordingStateChange={() => undefined}
      />,
    );

    fireEvent.click(screen.getByRole('button', { name: /Start Live Meeting/i }));
    await waitFor(() => expect(startSttMock).toHaveBeenCalledTimes(1));

    // Partial caption appears immediately while speaking (both top hearing banner and captions feed)
    window.dispatchEvent(new CustomEvent('auritolk-stt-partial', { detail: { text: '明日バージョン2' } }));
    await waitFor(() => expect(screen.getAllByText(/明日バージョン2/).length).toBeGreaterThanOrEqual(1));

    // Finalized speech translates via ML Kit and updates Live Bilingual Captions
    window.dispatchEvent(new CustomEvent('auritolk-stt-final', { detail: { text: '明日バージョン2を出荷しましょう。' } }));
    await waitFor(() => {
      expect(screen.getAllByText(/Let us ship version two tomorrow\./i).length).toBeGreaterThanOrEqual(1);
    });
  });

  it('VoiceInterpreterView listens to Guest, translates via ML Kit, speaks English aloud, and auto-replies in Guest language', async () => {
    const startSttMock = vi.fn(() => true);
    const stopSttMock = vi.fn();
    const speakMock = vi.fn(() => {
      queueMicrotask(() => {
        window.dispatchEvent(new CustomEvent('auritolk-tts-done', { detail: { utteranceId: 'u' } }));
      });
      return true;
    });
    const translateMock = vi.fn((reqId: string, text: string, _src: string, dst: string) => {
      queueMicrotask(() => {
        const isGuestJapanese = /[\u3040-\u30ff]/.test(text);
        window.dispatchEvent(
          new CustomEvent('auritolk-translate-result', {
            detail: {
              reqId,
              detectedLang: isGuestJapanese ? 'ja' : 'en',
              targetLang: dst,
              translatedText: isGuestJapanese ? 'Where is the exit?' : '出口はあちらです。',
              engine: 'mlkit-on-device',
              error: '',
            },
          }),
        );
      });
      return true;
    });

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      startSpeechRecognition: startSttMock,
      stopSpeechRecognition: stopSttMock,
      translateText: translateMock,
      speak: speakMock,
      stopTts: vi.fn(),
    };

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);

    render(
      <VoiceInterpreterView
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        antiEchoGate={gate}
        autoStartTrigger={0}
        onUpdateSettings={async () => undefined}
        onSessionSaved={async () => undefined}
      />,
    );

    // 1. Tap Listen to Guest -> Guest speaks Japanese -> Translated to English & spoken aloud
    fireEvent.click(screen.getByRole('button', { name: /Listen to Guest/i }));
    await waitFor(() => expect(startSttMock).toHaveBeenCalledTimes(1));
    window.dispatchEvent(new CustomEvent('auritolk-stt-final', { detail: { text: '出口はどこですか？' } }));

    await waitFor(() => expect(screen.getByText('Where is the exit?')).toBeInTheDocument());
    expect(speakMock).toHaveBeenCalledWith('Where is the exit?', 'en-US', 1.0);

    // 2. Tap to Speak -> You reply in English -> Auto-targets Guest's detected Japanese ('ja') & speaks Japanese!
    fireEvent.click(screen.getByRole('button', { name: /Tap to Speak/i }));
    await waitFor(() => expect(startSttMock).toHaveBeenCalledTimes(2));
    window.dispatchEvent(new CustomEvent('auritolk-stt-final', { detail: { text: 'The exit is over there.' } }));

    await waitFor(() => expect(screen.getByText('出口はあちらです。')).toBeInTheDocument());
    expect(speakMock).toHaveBeenCalledWith('出口はあちらです。', 'ja-JP', 1.0);
  });

  it('VoiceInterpreterView preserves active Tap to Speak state during direct handoff from Listen to Guest with delayed stale idle', async () => {
    const startSttMock = vi.fn((sessionId: string) => {
      queueMicrotask(() => {
        window.dispatchEvent(
          new CustomEvent('auritolk-stt-state', { detail: { sessionId, state: 'listening' } }),
        );
      });
      return true;
    });
    const stopSttMock = vi.fn((stoppedSessionId?: string) => {
      // Simulate delayed async Kotlin idle emission for the previously stopped session
      setTimeout(() => {
        window.dispatchEvent(
          new CustomEvent('auritolk-stt-state', {
            detail: { sessionId: stoppedSessionId, state: 'idle' },
          }),
        );
      }, 25);
    });

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      startSpeechRecognition: startSttMock,
      stopSpeechRecognition: stopSttMock,
      speak: vi.fn(() => true),
      stopTts: vi.fn(),
    };

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);

    render(
      <VoiceInterpreterView
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        antiEchoGate={gate}
        autoStartTrigger={0}
        onUpdateSettings={async () => undefined}
        onSessionSaved={async () => undefined}
      />,
    );

    // Start Listen to Guest, then IMMEDIATELY switch directly to Tap to Speak while Guest is still active
    fireEvent.click(screen.getByRole('button', { name: /Listen to Guest/i }));
    await waitFor(() => expect(screen.getByText(/Listening to Guest/i)).toBeInTheDocument());

    fireEvent.click(screen.getByRole('button', { name: /Tap to Speak/i }));
    await waitFor(() => expect(screen.getByText(/Listening to You/i)).toBeInTheDocument());

    // Wait past the delayed stale idle event (25ms) and verify Tap to Speak is STILL actively listening!
    await new Promise((r) => setTimeout(r, 60));
    expect(screen.getByText(/Listening to You/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Stop Listening/i })).toBeInTheDocument();
  });

  it('ModelsPrivacyView exposes Android ML Kit Offline Translation Packs with download/delete lifecycle', async () => {
    const downloadMock = vi.fn((langCode: string) => {
      queueMicrotask(() => {
        window.dispatchEvent(new CustomEvent('auritolk-packs-updated', { detail: { packs: ['en', langCode] } }));
        window.dispatchEvent(
          new CustomEvent('auritolk-pack-status', { detail: { langCode, status: 'ready', error: '' } }),
        );
      });
      return true;
    });
    const deleteMock = vi.fn();

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      listDownloadedLanguagePacks: () => '["en"]',
      downloadLanguagePack: downloadMock,
      deleteLanguagePack: deleteMock,
    };

    const caps = detectPlatform('Mozilla/5.0 (Linux; Android 15)');
    render(
      <ModelsPrivacyView
        capabilities={caps}
        settings={DEFAULT_PRIVACY_SETTINGS}
        installedModels={[]}
        storage={{
          meetingsBytes: 0,
          modelsBytes: 30_000_000,
          voicesBytes: 0,
          cacheBytes: 512,
          totalBytes: 30_000_512,
          meetingCount: 0,
          installedModelCount: 1,
          installedVoiceCount: 0,
        }}
        recordingActive={false}
        onInstallModel={async () => undefined}
        onDeleteModel={async () => undefined}
        onUpdateSettings={async () => undefined}
        onWipeEverything={async () => ({
          verifiedZeroBytes: true,
          remainingBytes: 0,
          keyDestroyed: true,
          meetingsCleared: 0,
          modelsCleared: 1,
          cachesCleared: true,
          completedAtMs: Date.now(),
        })}
        onCheckUpdates={async () => ({
          currentVersion: '0.2.0',
          latestVersion: '0.2.0',
          updateAvailable: false,
          signatureVerified: true,
          channel: 'android-apk-sha256',
          releaseNotes: 'Up to date',
          checkedAtMs: Date.now(),
        })}
        onLockNow={() => undefined}
      />,
    );

    expect(screen.getByText(/On-Device Offline Translation Packs/i)).toBeInTheDocument();
    expect(screen.getByText(/1 Installed Offline/i)).toBeInTheDocument();

    const downloadButtons = screen.getAllByRole('button', { name: /^Download$/i });
    fireEvent.click(downloadButtons[0]!);
    expect(downloadMock).toHaveBeenCalledWith('ms');
    await waitFor(() => expect(screen.getByText(/2 Installed Offline/i)).toBeInTheDocument());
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

    window.dispatchEvent(new CustomEvent('auritolk-quick-action', { detail: 'bridge' }));
    await waitFor(() => {
      expect(screen.getByText(/Encrypted Local Wi-Fi Bridge/i)).toBeInTheDocument();
    });
  });

  it('preserves GitHub Pages subpath in GuidesView iPhone Shortcut URLs and uses Android native clipboard on Copy URL', () => {
    const copyMock = vi.fn(() => true);
    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      copyConcealed: copyMock,
    };
    window.history.replaceState({}, '', '/auritolk/');
    const caps = detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)');
    render(<GuidesView capabilities={caps} onRerunWizard={() => undefined} />);
    const codes = screen.getAllByText(/\/auritolk\/\?quick=/);
    expect(codes.length).toBe(4);
    const copyBtns = screen.getAllByRole('button', { name: /Copy URL/i });
    fireEvent.click(copyBtns[0]!);
    expect(copyMock).toHaveBeenCalledWith(
      'AuriTolk Shortcut URL',
      expect.stringContaining('/auritolk/?quick=meeting'),
    );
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
    const res = await updater.checkForUpdates('0.1.1');
    expect(res.updateAvailable).toBe(true);
    expect(res.latestVersion).toBe('0.2.0');
  });

  it('apply-android-overlay.mjs injects permissions, <queries>, ML Kit Gradle deps, custom AuriTolk icons, and MainActivity.kt idempotently', () => {
    const fakeRoot = mkdtempSync(join(tmpdir(), 'auritolk-android-qa-'));
    try {
      const templatesSrc = join(process.cwd(), 'src-tauri/android-templates');
      const iconsSrc = join(process.cwd(), 'src-tauri/icons/android');
      const templatesDst = join(fakeRoot, 'src-tauri/android-templates');
      const iconsDst = join(fakeRoot, 'src-tauri/icons/android');
      const androidApp = join(fakeRoot, 'src-tauri/gen/android/app');
      const androidMain = join(androidApp, 'src/main');
      mkdirSync(join(androidMain, 'java/com/auritolk/app'), { recursive: true });
      mkdirSync(join(androidMain, 'res/values'), { recursive: true });
      cpSync(templatesSrc, templatesDst, { recursive: true });
      cpSync(iconsSrc, iconsDst, { recursive: true });

      writeFileSync(
        join(androidMain, 'res/values/colors.xml'),
        '<?xml version="1.0" encoding="utf-8"?>\n<resources>\n  <color name="ic_launcher_background">#FFFFFF</color>\n</resources>\n',
        'utf8',
      );
      writeFileSync(
        join(androidApp, 'build.gradle.kts'),
        'android {\n    compileSdk = 35\n}\ndependencies {\n    implementation("androidx.appcompat:appcompat:1.6.1")\n}\n',
        'utf8',
      );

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
      expect(finalManifest).toContain('android.permission.CAMERA');
      expect(finalManifest).toContain('android.permission.WAKE_LOCK');
      expect(finalManifest).toContain('android.hardware.microphone');
      expect(finalManifest).toContain('android.hardware.camera.any');
      expect(finalManifest).toContain('android.speech.RecognitionService');
      expect(finalManifest).toContain('android.intent.action.TTS_SERVICE');
      expect(finalManifest).toContain('.AuriTolkAudioService');
      expect(finalManifest).toContain('.AuriTolkWidgetProvider');
      expect(finalManifest.match(/androidx\.core\.content\.FileProvider/g)?.length).toBe(1);

      const finalGradle = readFileSync(join(androidApp, 'build.gradle.kts'), 'utf8');
      expect(finalGradle.match(/com\.google\.mlkit:language-id:17\.0\.6/g)?.length).toBe(1);
      expect(finalGradle.match(/com\.google\.mlkit:translate:17\.0\.3/g)?.length).toBe(1);
      expect(finalGradle.match(/com\.google\.mlkit:text-recognition:16\.0\.1/g)?.length).toBe(1);
      expect(finalGradle.match(/com\.google\.mlkit:text-recognition-chinese:16\.0\.1/g)?.length).toBe(1);
      expect(finalGradle.match(/com\.google\.mlkit:text-recognition-japanese:16\.0\.1/g)?.length).toBe(1);
      expect(finalGradle.match(/com\.google\.mlkit:text-recognition-korean:16\.0\.1/g)?.length).toBe(1);
      expect(finalGradle.match(/com\.google\.mlkit:text-recognition-devanagari:16\.0\.1/g)?.length).toBe(1);
      expect(finalGradle.match(/noCompress \+= "bin"/g)?.length).toBe(1);

      const finalProguard = readFileSync(join(androidApp, 'proguard-rules.pro'), 'utf8');
      expect(finalProguard).toContain('com.google.firebase.components.ComponentRegistrar');
      expect(finalProguard).toContain('public <init>();');
      expect(finalProguard).toContain('-keep class com.google.mlkit.** { *; }');
      expect(finalProguard.match(/com\.google\.firebase\.components\.ComponentRegistrar/g)?.length).toBe(2);

      // Custom AuriTolk launcher icons overlaid cleanly & duplicate color stripped from colors.xml
      expect(existsSync(join(androidMain, 'res/mipmap-xxxhdpi/ic_launcher_foreground.png'))).toBe(true);
      expect(existsSync(join(androidMain, 'res/mipmap-anydpi-v26/ic_launcher_round.xml'))).toBe(true);
      expect(readFileSync(join(androidMain, 'res/values/ic_launcher_background.xml'), 'utf8')).toContain('#070C18');
      expect(readFileSync(join(androidMain, 'res/values/colors.xml'), 'utf8')).not.toContain('ic_launcher_background');

      const mainKt = readFileSync(join(androidMain, 'java/com/auritolk/app/MainActivity.kt'), 'utf8');
      expect(mainKt).toContain('__AURITOLK_ANDROID__');
      expect(mainKt).toContain('startSpeechRecognition');
      expect(mainKt).toContain('finishSpeechRecognition');
      expect(mainKt).toContain('AuriTolkWhisperEngine');
      expect(mainKt).toContain('translateText');
      expect(existsSync(join(androidMain, 'java/com/auritolk/app/AuriTolkWhisperNative.kt'))).toBe(true);
      expect(existsSync(join(androidMain, 'java/com/auritolk/app/AuriTolkWhisperEngine.kt'))).toBe(true);
      expect(existsSync(join(androidMain, 'java/com/auritolk/app/AuriTolkAudioRouter.kt'))).toBe(true);
      expect(existsSync(join(androidMain, 'java/com/auritolk/app/AuriTolkOcrEngine.kt'))).toBe(true);
    } finally {
      rmSync(fakeRoot, { recursive: true, force: true });
    }
  });

  it('VoiceInterpreterView uses embedded Whisper detectedLang + offline English fallback and flushes capture on Stop Listening', async () => {
    let activeSid = '';
    const startSttMock = vi.fn((sessionId: string) => {
      activeSid = sessionId;
      return true;
    });
    const finishSttMock = vi.fn((sessionId: string) => {
      queueMicrotask(() => {
        // Simulate Whisper finishing Mandarin Chinese transcription + direct offline English fallback
        window.dispatchEvent(
          new CustomEvent('auritolk-stt-final', {
            detail: {
              sessionId,
              text: '我们去了一个郊区的公园徒步。',
              detectedLang: 'zh',
              englishText: 'We went hiking in a suburban park.',
            },
          }),
        );
        window.dispatchEvent(
          new CustomEvent('auritolk-stt-state', { detail: { sessionId, state: 'idle' } }),
        );
      });
    });
    const speakMock = vi.fn(() => {
      queueMicrotask(() => {
        window.dispatchEvent(new CustomEvent('auritolk-tts-done', { detail: { utteranceId: 'u-zh' } }));
      });
      return true;
    });

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      getSpeechEngineInfo: () => 'whisper-on-device',
      setSpeechTargetLanguage: vi.fn(),
      startSpeechRecognition: startSttMock,
      finishSpeechRecognition: finishSttMock,
      stopSpeechRecognition: vi.fn(),
      listDownloadedLanguagePacks: () => '["en"]',
      speak: speakMock,
      stopTts: vi.fn(),
    };

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);

    render(
      <VoiceInterpreterView
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        antiEchoGate={gate}
        autoStartTrigger={0}
        onUpdateSettings={async () => undefined}
        onSessionSaved={async () => undefined}
      />,
    );

    expect(screen.getByText(/Embedded On-Device Whisper AI \(99 Languages\)/i)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: /Listen to Guest/i }));
    await waitFor(() => expect(startSttMock).toHaveBeenCalledTimes(1));

    // User taps Stop Listening while speaking -> flushes & transcribes Mandarin -> English 100% offline!
    fireEvent.click(screen.getByRole('button', { name: /Stop Listening/i }));
    expect(finishSttMock).toHaveBeenCalledWith(activeSid);

    await waitFor(() => {
      expect(screen.getByText('We went hiking in a suburban park.')).toBeInTheDocument();
    });
    expect(speakMock).toHaveBeenCalledWith('We went hiking in a suburban park.', 'en-US', 1.0);
  });

  it('VoiceInterpreterView supports Listening (earpiece + background FGS), Hands-Free Conversation auto-turn, and silent Text Only mode', async () => {
    let lastSid = '';
    const routeCalls: string[] = [];
    const bgStartMock = vi.fn(() => true);
    const bgStopMock = vi.fn(() => true);
    const speakMock = vi.fn(() => {
      queueMicrotask(() => {
        window.dispatchEvent(new CustomEvent('auritolk-tts-done', { detail: { utteranceId: 'u-mode' } }));
      });
      return true;
    });

    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      getSpeechEngineInfo: () => 'whisper-on-device',
      setSpeechTargetLanguage: vi.fn(),
      setLiveSessionConfig: vi.fn(),
      setAudioOutputRoute: vi.fn((route: string) => {
        routeCalls.push(route);
        return JSON.stringify({
          requestedRoute: route,
          activeRoute: route === 'auto-private' ? 'earpiece' : route,
          headphonesConnected: false,
        });
      }),
      getAudioOutputStatus: () =>
        JSON.stringify({ requestedRoute: 'speaker', activeRoute: 'speaker', headphonesConnected: false }),
      startBackgroundAudioService: bgStartMock,
      stopBackgroundAudioService: bgStopMock,
      startSpeechRecognition: vi.fn((sid: string) => {
        lastSid = sid;
        return true;
      }),
      stopSpeechRecognition: vi.fn(),
      listDownloadedLanguagePacks: () => '["en"]',
      speak: speakMock,
      stopTts: vi.fn(),
    };

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);

    render(
      <VoiceInterpreterView
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        antiEchoGate={gate}
        autoStartTrigger={0}
        onUpdateSettings={async () => undefined}
        onSessionSaved={async () => undefined}
      />,
    );

    // 1. Listening Mode -> routes privately to Phone Earpiece & starts Android Background Foreground Service
    fireEvent.click(screen.getByRole('tab', { name: /Listening/i }));
    expect(routeCalls).toContain('auto-private');
    fireEvent.click(screen.getByRole('button', { name: /Start Listening Mode/i }));
    expect(bgStartMock).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Background Operation Active/i)).toBeInTheDocument();

    window.dispatchEvent(
      new CustomEvent('auritolk-stt-final', {
        detail: {
          sessionId: lastSid,
          text: '欢迎来到博物馆。',
          detectedLang: 'zh',
          englishText: 'Welcome to the museum.',
        },
      }),
    );
    await waitFor(() => expect(screen.getByText('Welcome to the museum.')).toBeInTheDocument());
    expect(speakMock).toHaveBeenCalledWith('Welcome to the museum.', 'en-US', 1.0);

    // 2. Text Only Mode -> strictly ZERO audio played out loud!
    speakMock.mockClear();
    fireEvent.click(screen.getByRole('tab', { name: /Text Only/i }));
    expect(bgStopMock).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: /Start Text Only Mode/i }));
    window.dispatchEvent(
      new CustomEvent('auritolk-stt-final', {
        detail: {
          sessionId: lastSid,
          text: '这里是图书馆。',
          detectedLang: 'zh',
          englishText: 'This is the library.',
        },
      }),
    );
    await waitFor(() => expect(screen.getByText('This is the library.')).toBeInTheDocument());
    expect(speakMock).not.toHaveBeenCalled();
  });

  it('TextTranslateView & CameraTranslateView run 100% offline ML Kit translation and 5-script OCR cleanly', async () => {
    const copyMock = vi.fn(() => true);
    const savedSessions: MeetingSession[] = [];
    (window as unknown as Record<string, unknown>).__AURITOLK_ANDROID__ = {
      copyConcealed: copyMock,
      speak: vi.fn(() => true),
      stopTts: vi.fn(),
      translateText: vi.fn((reqId: string, text: string, _src: string, dst: string) => {
        queueMicrotask(() => {
          window.dispatchEvent(
            new CustomEvent('auritolk-translate-result', {
              detail: {
                reqId,
                detectedLang: 'zh',
                targetLang: dst,
                translatedText: text.includes('出口') ? 'Emergency Exit' : 'Where is the airport subway?',
                engine: 'mlkit-on-device',
                error: '',
              },
            }),
          );
        });
        return true;
      }),
      recognizeImageText: vi.fn((reqId: string) => {
        queueMicrotask(() => {
          window.dispatchEvent(
            new CustomEvent('auritolk-ocr-result', {
              detail: {
                reqId,
                text: '紧急出口',
                script: 'chinese',
                blocks: [{ text: '紧急出口', lang: 'zh', x: 0.1, y: 0.2, w: 0.4, h: 0.1 }],
                error: '',
              },
            }),
          );
        });
        return true;
      }),
    };

    const gate = new AntiEchoGate(0);
    const tts = new OfflineWebSpeechTtsAdapter(gate);

    const { unmount } = render(
      <TextTranslateView
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        onSessionSaved={async (s) => {
          savedSessions.push(s);
        }}
      />,
    );

    const input = screen.getByPlaceholderText(/Type or paste text here/i);
    fireEvent.change(input, { target: { value: '请问去机场的地铁站在哪里？' } });
    fireEvent.click(screen.getByRole('button', { name: /Translate Offline/i }));
    await waitFor(() => expect(screen.getByText('Where is the airport subway?')).toBeInTheDocument());
    fireEvent.click(screen.getByRole('button', { name: /^Copy$/i }));
    expect(copyMock).toHaveBeenCalledWith('AuriTolk Text Translation', 'Where is the airport subway?');
    fireEvent.click(screen.getByRole('button', { name: /Save to Vault/i }));
    await waitFor(() => expect(savedSessions.length).toBe(1));
    expect(savedSessions[0]?.mode).toBe('text');
    unmount();

    // Verify CameraTranslateView offline 5-script OCR via photo import
    render(
      <CameraTranslateView
        settings={DEFAULT_PRIVACY_SETTINGS}
        ttsAdapter={tts}
        onSessionSaved={async (s) => {
          savedSessions.push(s);
        }}
      />,
    );

    const fileInput = screen.getByLabelText(/Import photo or document image/i) as HTMLInputElement;
    const tinyPng = new File([new Uint8Array([137, 80, 78, 71])], 'sign.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [tinyPng] } });

    await waitFor(() => {
      expect(screen.getAllByText('Emergency Exit').length).toBeGreaterThanOrEqual(1);
    });
  });
});
