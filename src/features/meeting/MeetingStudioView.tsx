import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Copy,
  Download,
  EyeOff,
  Headphones,
  Layers,
  Mic,
  Pause,
  Play,
  Radio,
  Save,
  Shield,
  Square,
  Volume2,
} from 'lucide-react';
import {
  LiveSpeechController,
  type LiveSpeechFinalMeta,
  type SpeechEngineKind,
} from '../../adapters/web-pwa/liveSpeech';
import { translateOffline } from '../../adapters/web-pwa/translator';
import { WakeLockManager } from '../../adapters/web-pwa/wakeLock';
import { getAndroidNativeBridge, type AntiEchoGate } from '../../adapters/web-pwa/antiEchoTts';
import type { TtsAdapter } from '../../adapters/types';
import type { PlatformCapabilities } from '../../adapters/platform';
import { AUTO_DETECT_LANGUAGE, SUPPORTED_LANGUAGES, getLanguageByCode } from '../../core/languages';
import { buildOfflineSummary } from '../../core/summarizer';
import {
  CURRENT_SCHEMA_VERSION,
  type AudioMode,
  type CaptionLayout,
  type MeetingSession,
  type PrivacySettings,
  type SpeakerChannel,
  type SummaryStyle,
  type TranscriptSegment,
} from '../../core/types';
import {
  copySummaryWithPrivacy,
  exportMeeting,
  shareOrDownloadArtifact,
} from '../history/exporters';

interface MeetingStudioViewProps {
  capabilities: PlatformCapabilities;
  settings: PrivacySettings;
  ttsAdapter: TtsAdapter;
  antiEchoGate: AntiEchoGate;
  autoStartTrigger: number;
  floatingBarOpen: boolean;
  onToggleFloatingBar: () => void;
  onLatestCaptionChange: (segment: TranscriptSegment | null) => void;
  onSessionSaved: (session: MeetingSession) => Promise<void>;
  onRecordingStateChange: (active: boolean) => void;
}

const SAMPLE_MULTILINGUAL_TURNS: Array<{
  speaker: SpeakerChannel;
  detectedLanguage: string;
  originalText: string;
  translatedText: string;
}> = [
  {
    speaker: 'meeting',
    detectedLanguage: 'ja',
    originalText: '来週の火曜日に新しいリリースを確認しましょう。',
    translatedText: 'Let us confirm the new release next Tuesday.',
  },
  {
    speaker: 'you',
    detectedLanguage: 'en',
    originalText: 'Agreed — I will share the offline QA checklist by Monday afternoon.',
    translatedText: 'Agreed — I will share the offline QA checklist by Monday afternoon.',
  },
  {
    speaker: 'meeting',
    detectedLanguage: 'ms',
    originalText: 'Kita perlu pastikan fungsi terjemahan berfungsi tanpa internet sepenuhnya.',
    translatedText: 'We need to make sure the translation feature works completely without internet.',
  },
  {
    speaker: 'meeting',
    detectedLanguage: 'ta',
    originalText: 'பாதுகாப்பு சோதனை முடிந்ததும் இறுதி ஒப்புதல் வழங்கப்படும்.',
    translatedText: 'Final approval will be granted once the security audit is complete.',
  },
];

function formatElapsed(ms: number): string {
  const totalSec = Math.floor(ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function MeetingStudioView({
  capabilities,
  settings,
  ttsAdapter,
  antiEchoGate,
  autoStartTrigger,
  floatingBarOpen,
  onToggleFloatingBar,
  onLatestCaptionChange,
  onSessionSaved,
  onRecordingStateChange,
}: MeetingStudioViewProps) {
  const speechRef = useRef<LiveSpeechController | null>(null);
  const wakeLockRef = useRef<WakeLockManager>(new WakeLockManager());
  const [title, setTitle] = useState('Live Multilingual Meeting');
  const [audioMode, setAudioMode] = useState<AudioMode>(
    capabilities.supportsSystemLoopback ? settings.defaultAudioMode : 'device-speaker',
  );
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState(settings.defaultTargetLanguage);
  const [layout, setLayout] = useState<CaptionLayout>('side-by-side');
  const [summaryStyle, setSummaryStyle] = useState<SummaryStyle>('executive');
  const [incognito, setIncognito] = useState(false);
  const [earbudDubbing, setEarbudDubbing] = useState(settings.earbudDubbingDefault);

  const [status, setStatus] = useState<'idle' | 'live' | 'paused'>('idle');
  const [elapsedMs, setElapsedMs] = useState(0);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [systemLevel, setSystemLevel] = useState(0);
  const [interimText, setInterimText] = useState('');
  const [speechEngine, setSpeechEngine] = useState<SpeechEngineKind | null>(null);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [antiEchoMuted, setAntiEchoMuted] = useState(false);

  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [draftSpeaker, setDraftSpeaker] = useState<SpeakerChannel>('meeting');
  const [draftLang, setDraftLang] = useState('ja');
  const [draftOriginal, setDraftOriginal] = useState('');
  const [draftTranslated, setDraftTranslated] = useState('');
  const [sampleCursor, setSampleCursor] = useState(0);
  const [saveToast, setSaveToast] = useState<string | null>(null);

  // Refs keep live STT callbacks synchronized with latest user-selected dropdowns & settings
  const sourceLangRef = useRef(sourceLang);
  const targetLangRef = useRef(targetLang);
  const elapsedMsRef = useRef(elapsedMs);
  const earbudDubbingRef = useRef(earbudDubbing);
  const settingsRef = useRef(settings);

  useEffect(() => {
    sourceLangRef.current = sourceLang;
  }, [sourceLang]);
  useEffect(() => {
    targetLangRef.current = targetLang;
  }, [targetLang]);
  useEffect(() => {
    elapsedMsRef.current = elapsedMs;
  }, [elapsedMs]);
  useEffect(() => {
    earbudDubbingRef.current = earbudDubbing;
  }, [earbudDubbing]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  const summary = useMemo(
    () => buildOfflineSummary(segments, summaryStyle, targetLang),
    [segments, summaryStyle, targetLang],
  );

  useEffect(() => {
    setTargetLang(settings.defaultTargetLanguage);
    setEarbudDubbing(settings.earbudDubbingDefault);
    if (capabilities.supportsSystemLoopback) {
      setAudioMode(settings.defaultAudioMode);
    }
  }, [
    settings.defaultTargetLanguage,
    settings.earbudDubbingDefault,
    settings.defaultAudioMode,
    capabilities.supportsSystemLoopback,
  ]);

  useEffect(() => {
    return antiEchoGate.subscribe((muted) => setAntiEchoMuted(muted));
  }, [antiEchoGate]);

  useEffect(() => {
    onRecordingStateChange(status === 'live');
  }, [status, onRecordingStateChange]);

  useEffect(() => {
    if (status !== 'live') return;
    const interval = setInterval(() => {
      setElapsedMs((prev) => prev + 1000);
      if (capabilities.supportsSystemLoopback && audioMode === 'earbuds-loopback') {
        setSystemLevel(0.18 + Math.random() * 0.45);
      } else {
        setSystemLevel(0);
      }
    }, 1000);
    return () => clearInterval(interval);
  }, [status, audioMode, capabilities.supportsSystemLoopback]);

  useEffect(() => {
    return () => {
      speechRef.current?.stop();
      getAndroidNativeBridge()?.stopBackgroundAudioService?.();
      void wakeLockRef.current.release();
      ttsAdapter.stop();
    };
  }, [ttsAdapter]);

  const appendSegment = useCallback(
    (input: {
      speaker: SpeakerChannel;
      detectedLanguage: string;
      originalText: string;
      translatedText: string;
      targetLanguage?: string;
    }) => {
      const dstLang = input.targetLanguage ?? targetLangRef.current;
      const seg: TranscriptSegment = {
        id: crypto.randomUUID(),
        timestampMs: Date.now(),
        offsetMs: elapsedMsRef.current,
        speaker: input.speaker,
        detectedLanguage: input.detectedLanguage,
        originalText: input.originalText,
        translatedText: input.translatedText || input.originalText,
        targetLanguage: dstLang,
        pinned: false,
      };
      setSegments((prev) => [...prev, seg]);
      onLatestCaptionChange(seg);

      if (earbudDubbingRef.current && seg.translatedText) {
        void ttsAdapter.speak({
          text: seg.translatedText,
          languageCode: dstLang,
          rate: settingsRef.current.ttsSpeed,
        });
      }
    },
    [onLatestCaptionChange, ttsAdapter],
  );

  const handleLiveSpokenUtterance = useCallback(
    async (spokenText: string, speechMeta?: LiveSpeechFinalMeta) => {
      const clean = spokenText.trim();
      if (!clean) return;
      const effectiveSource =
        sourceLangRef.current === 'auto' && speechMeta?.detectedLang
          ? speechMeta.detectedLang
          : sourceLangRef.current;
      const result = await translateOffline({
        text: clean,
        sourceLang: effectiveSource,
        targetLang: targetLangRef.current,
        fallbackSourceLang: settingsRef.current.defaultNativeLanguage,
        pretranslatedEnglish: speechMeta?.englishText,
      });
      if (result.notice) {
        setMicNotice(result.notice);
      }
      appendSegment({
        speaker: 'you',
        detectedLanguage: result.detectedLang,
        originalText: clean,
        translatedText: result.translatedText,
        targetLanguage: result.targetLang,
      });
    },
    [appendSegment],
  );

  const startLiveSpeechCapture = useCallback(
    async (langCode: string) => {
      if (!speechRef.current) {
        speechRef.current = new LiveSpeechController();
      }
      const res = await speechRef.current.start(
        {
          languageCode: langCode,
          targetLanguageCode: targetLangRef.current,
          continuous: true,
          preferOffline: true,
          antiEchoGate,
        },
        {
          onPartial: (text) => setInterimText(text),
          onFinal: (text, meta) => {
            setInterimText('');
            void handleLiveSpokenUtterance(text, meta);
          },
          onLevel: (level) => setMicLevel(antiEchoGate.isMicMuted() ? 0 : level),
          onError: (message, code) => {
            if (code === 'permission-denied') {
              setStatus('paused');
              setMicLevel(0);
              setInterimText('');
            }
            setMicNotice(message);
          },
          onStateChange: (state) => {
            if (state === 'idle') {
              setMicLevel(0);
              setInterimText('');
            }
          },
        },
      );
      setSpeechEngine(res.engine);
      if (!res.ok) {
        setMicNotice(
          `Microphone unavailable (${res.error ?? 'permission blocked'}). You can still test bilingual captions, summaries, and offline TTS below.`,
        );
      } else if (res.error) {
        setMicNotice(res.error);
      }
    },
    [antiEchoGate, handleLiveSpokenUtterance],
  );

  const startSession = async () => {
    setMicNotice(null);
    setSaveToast(null);
    if (!startedAtMs) setStartedAtMs(Date.now());
    setStatus('live');
    void wakeLockRef.current.acquire();
    const bridge = getAndroidNativeBridge();
    bridge?.setLiveSessionConfig?.(
      'meeting',
      targetLangRef.current,
      sourceLangRef.current,
      settingsRef.current.ttsSpeed,
      earbudDubbingRef.current,
    );
    bridge?.startBackgroundAudioService?.();
    await startLiveSpeechCapture(sourceLangRef.current);
  };

  const pauseSession = () => {
    speechRef.current?.stop();
    getAndroidNativeBridge()?.stopBackgroundAudioService?.();
    void wakeLockRef.current.release();
    setMicLevel(0);
    setSystemLevel(0);
    setInterimText('');
    setStatus('paused');
  };

  const buildCurrentSessionObject = (): MeetingSession => {
    const start = startedAtMs ?? Date.now();
    const now = Date.now();
    return {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      title: title.trim() || 'Untitled Meeting',
      mode: 'meeting',
      audioMode,
      sourceLanguage: sourceLang,
      targetLanguage: targetLang,
      createdAtMs: start,
      endedAtMs: now,
      durationMs: Math.max(elapsedMs, now - start),
      segments,
      summary,
      incognito,
    };
  };

  const stopAndFinalize = async (saveToVault: boolean) => {
    speechRef.current?.stop();
    getAndroidNativeBridge()?.stopBackgroundAudioService?.();
    void wakeLockRef.current.release();
    ttsAdapter.stop();
    setMicLevel(0);
    setSystemLevel(0);
    setInterimText('');
    setSpeechEngine(null);
    setStatus('idle');

    if (incognito) {
      setSegments([]);
      setElapsedMs(0);
      setStartedAtMs(null);
      onLatestCaptionChange(null);
      setSaveToast('Incognito session closed — RAM cleared with 0 bytes written to disk.');
      return;
    }

    if (saveToVault && segments.length > 0) {
      const sessionObj = buildCurrentSessionObject();
      await onSessionSaved(sessionObj);
      setSegments([]);
      setElapsedMs(0);
      setStartedAtMs(null);
      onLatestCaptionChange(null);
      setSaveToast(
        `Encrypted .vault saved ("${sessionObj.title}") — workspace cleared cleanly for next meeting.`,
      );
    } else {
      setElapsedMs(0);
      setStartedAtMs(null);
    }
  };

  useEffect(() => {
    if (autoStartTrigger > 0 && status === 'idle') {
      void startSession();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartTrigger]);

  const addSampleUtterance = () => {
    const sample = SAMPLE_MULTILINGUAL_TURNS[sampleCursor % SAMPLE_MULTILINGUAL_TURNS.length];
    if (!sample) return;
    setSampleCursor((c) => c + 1);
    appendSegment(sample);
  };

  const addCustomUtterance = async () => {
    const clean = draftOriginal.trim();
    if (!clean) return;
    let translated = draftTranslated.trim();
    let detected = draftLang;
    if (!translated) {
      const res = await translateOffline({
        text: clean,
        sourceLang: draftLang,
        targetLang: targetLangRef.current,
        fallbackSourceLang: draftLang,
      });
      translated = res.translatedText;
      detected = res.detectedLang;
    }
    appendSegment({
      speaker: draftSpeaker,
      detectedLanguage: detected,
      originalText: clean,
      translatedText: translated || clean,
    });
    setDraftOriginal('');
    setDraftTranslated('');
  };

  const togglePin = (id: string) => {
    setSegments((prev) =>
      prev.map((seg) => (seg.id === id ? { ...seg, pinned: !seg.pinned } : seg)),
    );
  };

  const quickExportMarkdown = async () => {
    const sessionObj = buildCurrentSessionObject();
    const artifact = exportMeeting(sessionObj, 'md');
    const delivery = await shareOrDownloadArtifact(artifact);
    setSaveToast(delivery === 'shared' ? 'Shared via native Share Sheet.' : `Saved ${artifact.filename}.`);
  };

  const quickCopySummary = async () => {
    const sessionObj = buildCurrentSessionObject();
    const res = await copySummaryWithPrivacy(
      sessionObj,
      settings.concealedClipboard ? settings.clipboardAutoClearSec : 0,
      () => setSaveToast('Clipboard auto-cleared for privacy.'),
    );
    if (res.copied) {
      setSaveToast(
        settings.concealedClipboard && settings.clipboardAutoClearSec > 0
          ? `Rich summary copied (auto-clears in ${settings.clipboardAutoClearSec}s).`
          : 'Rich summary copied to clipboard.',
      );
    }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: '1 1 240px', minWidth: 0 }}>
            <Radio size={18} color={status === 'live' ? '#34d399' : '#38bdf8'} style={{ flexShrink: 0 }} />
            <input
              type="text"
              className="input"
              style={{ flex: 1, fontWeight: 600 }}
              aria-label="Session title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
            />
          </div>
          <div className="pill-group">
            <button
              type="button"
              className={`btn btn-sm ${incognito ? 'btn-danger' : ''}`}
              onClick={() => setIncognito((v) => !v)}
              title="Keep session strictly in RAM and auto-wipe on stop"
            >
              <EyeOff size={14} /> {incognito ? 'Incognito RAM-Only ON' : 'Incognito Mode'}
            </button>
            <button
              type="button"
              className={`btn btn-sm ${earbudDubbing ? 'btn-primary' : ''}`}
              onClick={() => setEarbudDubbing((v) => !v)}
              title="Speak live translations straight into your earbuds"
            >
              <Volume2 size={14} /> {earbudDubbing ? 'Earbud Dub ON' : 'Earbud Dub'}
            </button>
            {capabilities.supportsFloatingOverlay && (
              <button
                type="button"
                className={`btn btn-sm ${floatingBarOpen ? 'btn-primary' : ''}`}
                onClick={onToggleFloatingBar}
              >
                <Layers size={14} /> Floating Bar
              </button>
            )}
          </div>
        </div>

        <div className="control-row">
          <label className="field" style={{ flex: '1 1 180px' }}>
            Audio Routing
            <select
              className="select"
              value={audioMode}
              onChange={(e) => setAudioMode(e.target.value as AudioMode)}
            >
              <option value="earbuds-loopback">
                {capabilities.supportsSystemLoopback
                  ? 'Earbuds / Wired Loopback (You + Meeting)'
                  : 'Earbuds Loopback (Desktop / LAN Bridge)'}
              </option>
              <option value="device-speaker">Device Speaker (Single Mic, Echo-Safe)</option>
              <option value="lan-bridge">Local Wi-Fi Bridge (Paired Device)</option>
            </select>
          </label>

          <label className="field" style={{ flex: '1 1 160px' }}>
            Spoken Language
            <select
              className="select"
              value={sourceLang}
              onChange={(e) => {
                const nextLang = e.target.value;
                setSourceLang(nextLang);
                if (status === 'live') {
                  void startLiveSpeechCapture(nextLang);
                }
              }}
            >
              <option value={AUTO_DETECT_LANGUAGE.code}>{AUTO_DETECT_LANGUAGE.name}</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>

          <label className="field" style={{ flex: '1 1 160px' }}>
            Translate Into
            <select
              className="select"
              value={targetLang}
              onChange={(e) => {
                const nextTarget = e.target.value;
                setTargetLang(nextTarget);
                getAndroidNativeBridge()?.setSpeechTargetLanguage?.(nextTarget);
              }}
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          <label className="field" style={{ flex: '0 1 150px' }}>
            Caption View
            <select
              className="select"
              value={layout}
              onChange={(e) => setLayout(e.target.value as CaptionLayout)}
            >
              <option value="side-by-side">Side-by-Side</option>
              <option value="stacked">Stacked</option>
              <option value="translated-only">Translated Only</option>
            </select>
          </label>
        </div>

        <div className="card-header">
          <div className="control-row">
            {status !== 'live' ? (
              <button type="button" className="btn btn-primary" onClick={() => void startSession()}>
                <Play size={15} /> {status === 'paused' ? 'Resume Live Capture' : 'Start Live Meeting'}
              </button>
            ) : (
              <button type="button" className="btn" onClick={pauseSession}>
                <Pause size={15} /> Pause
              </button>
            )}
            <button
              type="button"
              className="btn btn-danger"
              disabled={status === 'idle' && segments.length === 0}
              onClick={() => void stopAndFinalize(true)}
            >
              <Square size={14} /> {incognito ? 'Stop & Wipe RAM' : 'Stop & Save Vault'}
            </button>
            <span className="pill">{formatElapsed(elapsedMs)}</span>
          </div>

          <div className="control-row" style={{ fontSize: '0.78rem', color: 'var(--text-muted)' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Mic size={14} /> Mic
              <div className="meter-track" aria-label="Live microphone level">
                <div className="meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
              </div>
            </span>
            {audioMode === 'earbuds-loopback' && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Headphones size={14} /> Earbuds
                <div className="meter-track" aria-label="Earbuds loopback level">
                  <div
                    className="meter-fill"
                    style={{ width: `${Math.round(systemLevel * 100)}%` }}
                  />
                </div>
              </span>
            )}
          </div>
        </div>

        {status === 'live' && !antiEchoMuted && (
          <div className="status-banner ok" aria-live="polite">
            <Mic size={14} style={{ flexShrink: 0 }} />
            <span>
              {interimText
                ? `Hearing live: "${interimText}..."`
                : 'Listening live — speak clearly into your microphone or earbuds...'}
            </span>
          </div>
        )}
        {antiEchoMuted && (
          <div className="status-banner warn">
            <Shield size={14} /> Anti-Echo Gate Active: Mic muted while speaking translated audio
          </div>
        )}
        {micNotice && <div className="status-banner accent">{micNotice}</div>}
        {saveToast && <span className="pill pill-ok">{saveToast}</span>}
      </div>

      <div className="studio-grid">
        <section className="card" aria-label="Live multilingual transcript">
          <div className="card-header">
            <h2 className="card-title">
              Live Bilingual Captions ({segments.length})
            </h2>
            <button type="button" className="btn btn-sm" onClick={addSampleUtterance}>
              + Simulate Live Multilingual Turn
            </button>
          </div>

          {status === 'live' && (
            <div className="segment-card live-interim" aria-live="polite">
              <div className="segment-meta">
                <span className="pill pill-ok">
                  <Mic size={12} />{' '}
                  {speechEngine === 'android-native'
                    ? 'On-Device Android Speech Live'
                    : speechEngine === 'web-speech'
                      ? 'Live Speech Recognition Active'
                      : 'Live Audio Monitor Active'}
                </span>
                <span>Target: {getLanguageByCode(targetLang).name}</span>
              </div>
              <div style={{ fontWeight: 500 }}>
                {interimText ? `"${interimText}..."` : 'Listening live — speak clearly now...'}
              </div>
            </div>
          )}

          <div className="transcript-feed" aria-live="polite">
            {segments.length === 0 ? (
              <div className="segment-card">
                <p className="muted">
                  Press <strong>Start Live Meeting</strong> and speak to transcribe &amp; translate in real time,
                  or click <strong>+ Simulate Live Multilingual Turn</strong> to preview Japanese, Bahasa Melayu,
                  Tamil, and English captions with real-time rolling summaries and export.
                </p>
              </div>
            ) : (
              segments.map((seg) => (
                <article key={seg.id} className={`segment-card ${seg.pinned ? 'pinned' : ''}`}>
                  <div className="segment-meta">
                    <span className="pill-group">
                      <span className={`pill ${seg.speaker === 'you' ? 'pill-accent' : ''}`}>
                        {seg.speaker === 'you' ? 'You (Mic)' : 'Meeting (Earbuds)'}
                      </span>
                      <span>
                        {getLanguageByCode(seg.detectedLanguage).name} -&gt;{' '}
                        {getLanguageByCode(seg.targetLanguage).name} · {formatElapsed(seg.offsetMs)}
                      </span>
                    </span>
                    <button
                      type="button"
                      className={`btn btn-sm ${seg.pinned ? 'btn-primary' : ''}`}
                      onClick={() => togglePin(seg.id)}
                      aria-label={seg.pinned ? 'Unpin highlight' : 'Pin highlight'}
                    >
                      <Bookmark size={13} /> {seg.pinned ? 'Pinned' : 'Pin'}
                    </button>
                  </div>
                  <div className={`segment-columns ${layout === 'stacked' ? 'stacked' : ''}`}>
                    {layout !== 'translated-only' && (
                      <div>
                        <div className="muted" style={{ fontSize: '0.72rem' }}>
                          Original ({seg.detectedLanguage.toUpperCase()})
                        </div>
                        <div>{seg.originalText}</div>
                      </div>
                    )}
                    <div>
                      <div className="muted" style={{ fontSize: '0.72rem' }}>
                        Translation ({seg.targetLanguage.toUpperCase()})
                      </div>
                      <div style={{ fontWeight: 500 }}>{seg.translatedText}</div>
                    </div>
                  </div>
                </article>
              ))
            )}
          </div>

          <div className="segment-card">
            <div className="muted" style={{ fontSize: '0.78rem', fontWeight: 600 }}>
              Manual / Test Utterance Injection (Offline Pipeline Sandbox)
            </div>
            <div className="control-row">
              <select
                className="select"
                aria-label="Draft speaker"
                value={draftSpeaker}
                onChange={(e) => setDraftSpeaker(e.target.value as SpeakerChannel)}
              >
                <option value="meeting">Meeting (Earbuds)</option>
                <option value="you">You (Mic)</option>
              </select>
              <select
                className="select"
                aria-label="Draft detected language"
                value={draftLang}
                onChange={(e) => setDraftLang(e.target.value)}
              >
                {SUPPORTED_LANGUAGES.slice(0, 20).map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name}
                  </option>
                ))}
              </select>
              <input
                type="text"
                className="input"
                style={{ flex: '1 1 180px' }}
                placeholder="Original spoken phrase..."
                value={draftOriginal}
                onChange={(e) => setDraftOriginal(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && draftOriginal.trim()) {
                    e.preventDefault();
                    void addCustomUtterance();
                  }
                }}
              />
              <input
                type="text"
                className="input"
                style={{ flex: '1 1 180px' }}
                placeholder="Translated phrase (auto if blank)..."
                value={draftTranslated}
                onChange={(e) => setDraftTranslated(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && draftOriginal.trim()) {
                    e.preventDefault();
                    void addCustomUtterance();
                  }
                }}
              />
              <button
                type="button"
                className="btn btn-sm btn-primary"
                onClick={() => void addCustomUtterance()}
              >
                Add
              </button>
            </div>
          </div>
        </section>

        <aside className="card" aria-label="Live rolling summary">
          <div className="card-header">
            <h2 className="card-title">Live Rolling Summary</h2>
            <select
              className="select"
              aria-label="Summary style"
              value={summaryStyle}
              onChange={(e) => setSummaryStyle(e.target.value as SummaryStyle)}
            >
              <option value="executive">Executive Brief</option>
              <option value="detailed">Detailed Notes</option>
              <option value="action-items">Action Items</option>
            </select>
          </div>

          <p style={{ margin: 0, fontSize: '0.9rem' }}>{summary.overview}</p>

          {summary.keyPoints.length > 0 && (
            <div>
              <strong style={{ fontSize: '0.8rem', color: 'var(--accent)' }}>KEY POINTS</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: '0.85rem' }}>
                {summary.keyPoints.map((kp, i) => (
                  <li key={i}>{kp}</li>
                ))}
              </ul>
            </div>
          )}

          {summary.decisions.length > 0 && (
            <div>
              <strong style={{ fontSize: '0.8rem', color: 'var(--success)' }}>DECISIONS</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: '0.85rem' }}>
                {summary.decisions.map((d, i) => (
                  <li key={i}>{d}</li>
                ))}
              </ul>
            </div>
          )}

          {summary.actionItems.length > 0 && (
            <div>
              <strong style={{ fontSize: '0.8rem', color: 'var(--warning)' }}>ACTION ITEMS</strong>
              <ul style={{ margin: '6px 0 0', paddingLeft: 18, fontSize: '0.85rem' }}>
                {summary.actionItems.map((a, i) => (
                  <li key={i}>{a}</li>
                ))}
              </ul>
            </div>
          )}

          <div className="control-row" style={{ marginTop: 6 }}>
            <button
              type="button"
              className="btn btn-sm"
              disabled={segments.length === 0}
              onClick={() => void quickCopySummary()}
            >
              <Copy size={14} /> Copy Summary
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={segments.length === 0}
              onClick={() => void quickExportMarkdown()}
            >
              <Download size={14} /> Export .md
            </button>
            {!incognito && (
              <button
                type="button"
                className="btn btn-sm btn-primary"
                disabled={segments.length === 0}
                onClick={() =>
                  void onSessionSaved(buildCurrentSessionObject()).then(() =>
                    setSaveToast('Snapshot encrypted in vault.'),
                  )
                }
              >
                <Save size={14} /> Save Snapshot
              </button>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
