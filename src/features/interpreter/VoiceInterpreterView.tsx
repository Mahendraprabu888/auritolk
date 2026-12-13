import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Ear,
  Headphones,
  MessageSquareText,
  Mic,
  MicOff,
  Phone,
  RotateCw,
  Save,
  Shield,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { LiveSpeechController, type LiveSpeechFinalMeta } from '../../adapters/web-pwa/liveSpeech';
import { detectLanguageOffline, translateOffline } from '../../adapters/web-pwa/translator';
import {
  getAndroidNativeBridge,
  type AndroidAudioRouteStatus,
  type AndroidBufferedBgTurn,
  type AntiEchoGate,
} from '../../adapters/web-pwa/antiEchoTts';
import type { TtsAdapter } from '../../adapters/types';
import { AUTO_DETECT_LANGUAGE, SUPPORTED_LANGUAGES, getLanguageByCode } from '../../core/languages';
import { buildOfflineSummary } from '../../core/summarizer';
import {
  CURRENT_SCHEMA_VERSION,
  type AudioOutputRoute,
  type LiveTranslateMode,
  type MeetingSession,
  type PrivacySettings,
  type TranscriptSegment,
} from '../../core/types';

interface VoiceInterpreterViewProps {
  settings: PrivacySettings;
  ttsAdapter: TtsAdapter;
  antiEchoGate: AntiEchoGate;
  autoStartTrigger: number;
  onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  onSessionSaved: (session: MeetingSession) => Promise<void>;
  onRecordingStateChange?: (active: boolean) => void;
}

interface InterpreterTurn {
  id: string;
  timestampMs: number;
  side: 'you' | 'partner';
  sourceLang: string;
  targetLang: string;
  original: string;
  translated: string;
}

function parseRouteStatus(raw?: string): AndroidAudioRouteStatus | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as AndroidAudioRouteStatus;
  } catch {
    return null;
  }
}

export function VoiceInterpreterView({
  settings,
  ttsAdapter,
  antiEchoGate,
  autoStartTrigger,
  onUpdateSettings,
  onSessionSaved,
  onRecordingStateChange,
}: VoiceInterpreterViewProps) {
  const speechRef = useRef<LiveSpeechController | null>(null);
  const [liveMode, setLiveMode] = useState<LiveTranslateMode>('conversation');
  const [myLang, setMyLang] = useState(settings.defaultNativeLanguage);
  const [partnerLang, setPartnerLang] = useState('auto');
  // Always upright by default; opt-in 180° flip is for phones laid flat across a table
  const [flipTop, setFlipTop] = useState(false);
  const [listeningRoutePref, setListeningRoutePref] = useState<'auto-private' | 'earpiece'>(
    'auto-private',
  );
  const [audioRouteStatus, setAudioRouteStatus] = useState<AndroidAudioRouteStatus>(() => {
    const native = parseRouteStatus(getAndroidNativeBridge()?.getAudioOutputStatus?.());
    return (
      native ?? {
        requestedRoute: 'speaker',
        activeRoute: 'speaker',
        headphonesConnected: false,
      }
    );
  });
  const [bgServiceActive, setBgServiceActive] = useState(false);
  const [bgPausedNotice, setBgPausedNotice] = useState<string | null>(null);
  const [antiEchoMuted, setAntiEchoMuted] = useState(false);
  const [listeningSide, setListeningSide] = useState<'idle' | 'you' | 'partner' | 'auto'>('idle');
  const [interimText, setInterimText] = useState('');
  const [translatingSide, setTranslatingSide] = useState<'idle' | 'you' | 'partner'>('idle');
  const [micLevel, setMicLevel] = useState(0);
  const [micNotice, setMicNotice] = useState<string | null>(null);
  const [saveToast, setSaveToast] = useState<string | null>(null);
  const [inputText, setInputText] = useState('');
  const [translatedInput, setTranslatedInput] = useState('');
  const [turns, setTurns] = useState<InterpreterTurn[]>([
    {
      id: 'welcome-turn',
      timestampMs: Date.now(),
      side: 'partner',
      sourceLang: 'ja',
      targetLang: 'en',
      original: 'こんにちは、空港行きのバス乗り場はどこですか？',
      translated: 'Hello, where is the bus stop for the airport?',
    },
  ]);

  const liveModeRef = useRef(liveMode);
  const myLangRef = useRef(myLang);
  const partnerLangRef = useRef(partnerLang);
  const lastDetectedPartnerLangRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);

  useEffect(() => {
    liveModeRef.current = liveMode;
  }, [liveMode]);
  useEffect(() => {
    myLangRef.current = myLang;
  }, [myLang]);
  useEffect(() => {
    partnerLangRef.current = partnerLang;
  }, [partnerLang]);
  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    setMyLang(settings.defaultNativeLanguage);
  }, [settings.defaultNativeLanguage]);

  useEffect(() => {
    onRecordingStateChange?.(listeningSide !== 'idle');
  }, [listeningSide, onRecordingStateChange]);

  // Sync live session config & hardware audio route with Android native Kotlin layer
  const syncNativeAudioAndConfig = useCallback(
    (mode: LiveTranslateMode, routeOverride?: AudioOutputRoute) => {
      const bridge = getAndroidNativeBridge();
      const speakAloud = mode !== 'text-only';
      bridge?.setLiveSessionConfig?.(
        mode,
        myLangRef.current,
        partnerLangRef.current,
        settingsRef.current.ttsSpeed,
        speakAloud,
      );
      const desiredRoute: AudioOutputRoute =
        routeOverride ?? (mode === 'listening' ? listeningRoutePref : 'speaker');
      const rawStatus = bridge?.setAudioOutputRoute?.(desiredRoute);
      const parsed = parseRouteStatus(rawStatus);
      if (parsed) {
        setAudioRouteStatus(parsed);
      } else {
        setAudioRouteStatus({
          requestedRoute: desiredRoute,
          activeRoute:
            desiredRoute === 'auto-private'
              ? 'earpiece'
              : desiredRoute === 'headphones'
                ? 'headphones'
                : desiredRoute === 'earpiece'
                  ? 'earpiece'
                  : 'speaker',
          headphonesConnected: desiredRoute === 'headphones',
        });
      }
    },
    [listeningRoutePref],
  );

  useEffect(() => {
    syncNativeAudioAndConfig(liveMode);
  }, [liveMode, myLang, partnerLang, settings.ttsSpeed, listeningRoutePref, syncNativeAudioAndConfig]);

  useEffect(() => {
    return antiEchoGate.subscribe((muted) => {
      setAntiEchoMuted(muted);
      if (muted) setMicLevel(0);
    });
  }, [antiEchoGate]);

  // Flush any turns translated natively in Kotlin while screen was locked / app minimized (Approach A)
  const syncBufferedBackgroundTurns = useCallback(() => {
    const raw = getAndroidNativeBridge()?.consumeBufferedBackgroundTurns?.();
    if (!raw) return;
    try {
      const parsed = JSON.parse(raw) as AndroidBufferedBgTurn[];
      if (!Array.isArray(parsed) || parsed.length === 0) return;
      setTurns((prev) => {
        const seen = new Set(prev.map((t) => t.id));
        const additions: InterpreterTurn[] = [];
        for (const item of parsed) {
          if (!item?.id || seen.has(item.id)) continue;
          seen.add(item.id);
          if (item.side === 'partner' && item.sourceLang && item.sourceLang !== myLangRef.current) {
            lastDetectedPartnerLangRef.current = item.sourceLang;
          }
          additions.push({
            id: item.id,
            timestampMs: item.timestampMs || Date.now(),
            side: item.side === 'you' ? 'you' : 'partner',
            sourceLang: item.sourceLang || 'en',
            targetLang: item.targetLang || myLangRef.current,
            original: item.original || '',
            translated: item.translated || item.original || '',
          });
        }
        return additions.length > 0 ? [...prev, ...additions] : prev;
      });
    } catch {
      // Ignore malformed JSON
    }
  }, []);

  useEffect(() => {
    const onBgSync = () => syncBufferedBackgroundTurns();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncBufferedBackgroundTurns();
      }
    };
    const onRoute = (ev: Event) => {
      const detail = (ev as CustomEvent<AndroidAudioRouteStatus>).detail;
      if (detail?.activeRoute) {
        setAudioRouteStatus(detail);
      }
    };
    const onBgControl = (ev: Event) => {
      const action = (ev as CustomEvent<{ action?: string }>).detail?.action;
      if (action === 'stop') {
        speechRef.current?.stop();
        setListeningSide('idle');
        setInterimText('');
        setMicLevel(0);
        setBgServiceActive(false);
        setBgPausedNotice(null);
      } else if (action === 'pause' || action === 'call-pause') {
        setBgPausedNotice(
          action === 'call-pause'
            ? 'Paused automatically for incoming phone call.'
            : 'Paused from lock-screen notification — tap Resume in notification to continue.',
        );
      } else if (action === 'resume' || action === 'call-resume') {
        setBgPausedNotice(null);
      }
    };

    window.addEventListener('auritolk-bg-sync', onBgSync);
    window.addEventListener('auritolk-audio-route', onRoute);
    window.addEventListener('auritolk-bg-control', onBgControl);
    document.addEventListener('visibilitychange', onVisibility);
    syncBufferedBackgroundTurns();
    return () => {
      window.removeEventListener('auritolk-bg-sync', onBgSync);
      window.removeEventListener('auritolk-audio-route', onRoute);
      window.removeEventListener('auritolk-bg-control', onBgControl);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [syncBufferedBackgroundTurns]);

  const stopAllCapture = useCallback(() => {
    speechRef.current?.stop();
    getAndroidNativeBridge()?.stopBackgroundAudioService?.();
    setBgServiceActive(false);
    setBgPausedNotice(null);
    setListeningSide('idle');
    setInterimText('');
    setMicLevel(0);
  }, []);

  const switchMode = (nextMode: LiveTranslateMode) => {
    if (nextMode === liveMode) return;
    if (listeningSide !== 'idle') {
      stopAllCapture();
    }
    setMicNotice(null);
    setSaveToast(null);
    setLiveMode(nextMode);
  };

  const processSpokenTurn = useCallback(
    async (
      requestedSide: 'you' | 'partner' | 'auto',
      spokenText: string,
      explicitTranslated?: string,
      speechMeta?: LiveSpeechFinalMeta,
    ) => {
      const clean = spokenText.trim();
      if (!clean) return;

      const mode = liveModeRef.current;
      const userLang = myLangRef.current;
      const guestSelection = partnerLangRef.current;

      // Determine speaker side automatically in Hands-Free Conversation Mode!
      let side: 'you' | 'partner';
      let preDetected = speechMeta?.detectedLang?.trim().toLowerCase().split('-')[0] || '';
      if (requestedSide === 'auto') {
        if (mode === 'listening' || mode === 'text-only') {
          side = 'partner';
        } else {
          if (!preDetected) {
            preDetected = detectLanguageOffline(clean, userLang);
          }
          side = preDetected === userLang ? 'you' : 'partner';
        }
      } else {
        side = requestedSide;
      }

      const rawSrcLang =
        side === 'you'
          ? userLang
          : guestSelection === 'auto'
            ? preDetected || 'auto'
            : guestSelection;
      const srcLang = rawSrcLang === 'auto' && preDetected ? preDetected : rawSrcLang;

      let dstLang =
        side === 'you'
          ? guestSelection === 'auto'
            ? (lastDetectedPartnerLangRef.current && lastDetectedPartnerLangRef.current !== userLang
                ? lastDetectedPartnerLangRef.current
                : userLang)
            : guestSelection
          : userLang;

      setTranslatingSide(side);
      try {
        let detected = srcLang === 'auto' ? 'en' : srcLang;
        let spokenOut = explicitTranslated?.trim() ?? '';

        if (!spokenOut) {
          const result = await translateOffline({
            text: clean,
            sourceLang: srcLang,
            targetLang: dstLang,
            fallbackSourceLang: side === 'you' ? userLang : 'en',
            pretranslatedEnglish: speechMeta?.englishText,
          });
          detected = result.detectedLang;
          spokenOut = result.translatedText || clean;
          dstLang = result.targetLang;

          if (side === 'partner' && detected !== userLang) {
            lastDetectedPartnerLangRef.current = detected;
          }

          if (result.notice) {
            setMicNotice(result.notice);
          } else if (
            mode === 'conversation' &&
            side === 'you' &&
            guestSelection === 'auto' &&
            dstLang === userLang
          ) {
            setMicNotice(
              "Tip: Pick Other Person's Language above (or let the other person speak first) so your reply auto-translates into their language.",
            );
          }
        }

        const turn: InterpreterTurn = {
          id: crypto.randomUUID(),
          timestampMs: Date.now(),
          side,
          sourceLang: detected,
          targetLang: dstLang,
          original: clean,
          translated: spokenOut,
        };
        setTurns((prev) => [...prev, turn]);

        // Text Only Mode strictly plays ZERO audio out loud!
        if (mode !== 'text-only') {
          await ttsAdapter.speak({
            text: spokenOut,
            languageCode: dstLang,
            rate: settingsRef.current.ttsSpeed,
          });
        }
      } finally {
        setTranslatingSide('idle');
      }
    },
    [ttsAdapter],
  );

  // Starts continuous capture for Listening Mode, Hands-Free Conversation Mode, or Text Only Mode
  const toggleContinuousMode = async () => {
    if (listeningSide === 'auto') {
      stopAllCapture();
      return;
    }

    const mode = liveModeRef.current;
    setMicNotice(null);
    setBgPausedNotice(null);
    setInterimText('');
    setListeningSide('auto');

    syncNativeAudioAndConfig(mode);
    const bridge = getAndroidNativeBridge();
    const bgStarted = bridge?.startBackgroundAudioService?.() ?? false;
    setBgServiceActive(bgStarted);

    if (!speechRef.current) {
      speechRef.current = new LiveSpeechController();
    }

    // Listening & Text-Only listen in Partner's selected language (or Auto-Detect 99 languages);
    // Hands-Free Conversation always auto-detects both speakers seamlessly!
    const listenLang = mode === 'conversation' ? 'auto' : partnerLangRef.current;
    const targetHint = myLangRef.current;

    const res = await speechRef.current.start(
      {
        languageCode: listenLang,
        targetLanguageCode: targetHint,
        continuous: true,
        preferOffline: true,
        antiEchoGate: mode === 'text-only' ? undefined : antiEchoGate,
      },
      {
        onPartial: (text) => setInterimText(text),
        onFinal: (text, meta) => {
          setInterimText('');
          void processSpokenTurn('auto', text, undefined, meta);
        },
        onLevel: (level) => setMicLevel(mode !== 'text-only' && antiEchoGate.isMicMuted() ? 0 : level),
        onError: (message, code) => {
          if (code === 'permission-denied' || code === 'audio-init-failed') {
            stopAllCapture();
          }
          setMicNotice(message);
        },
        onStateChange: (state) => {
          if (state === 'listening') {
            setListeningSide('auto');
          } else if (state === 'idle') {
            setListeningSide('idle');
            setMicLevel(0);
            setBgServiceActive(false);
            bridge?.stopBackgroundAudioService?.();
          }
        },
      },
    );

    if (!res.ok) {
      stopAllCapture();
      setMicNotice(
        `Microphone unavailable (${res.error ?? 'permission blocked'}). Use the offline translation test controls below to verify translation.`,
      );
    } else if (res.error) {
      setMicNotice(res.error);
    }
  };

  // Manual single-turn override buttons inside Conversation Mode (`Listen to Guest` / `Tap to Speak`)
  const toggleManualListening = async (side: 'you' | 'partner') => {
    if (listeningSide === side) {
      if (getAndroidNativeBridge()?.finishSpeechRecognition) {
        speechRef.current?.finishCapture();
      } else {
        stopAllCapture();
      }
      return;
    }
    setMicNotice(null);
    setInterimText('');
    setListeningSide(side);
    syncNativeAudioAndConfig('conversation', 'speaker');

    if (!speechRef.current) {
      speechRef.current = new LiveSpeechController();
    }

    const listenLang = side === 'you' ? myLangRef.current : partnerLangRef.current;
    const expectedTargetLang =
      side === 'partner'
        ? myLangRef.current
        : partnerLangRef.current === 'auto'
          ? (lastDetectedPartnerLangRef.current ?? myLangRef.current)
          : partnerLangRef.current;

    const res = await speechRef.current.start(
      {
        languageCode: listenLang,
        targetLanguageCode: expectedTargetLang,
        continuous: false,
        preferOffline: true,
        antiEchoGate,
      },
      {
        onPartial: (text) => setInterimText(text),
        onFinal: (text, meta) => {
          setListeningSide('idle');
          setInterimText('');
          setMicLevel(0);
          void processSpokenTurn(side, text, undefined, meta);
        },
        onLevel: (level) => setMicLevel(antiEchoGate.isMicMuted() ? 0 : level),
        onError: (message) => {
          setListeningSide('idle');
          setInterimText('');
          setMicLevel(0);
          setMicNotice(message);
        },
        onStateChange: (state) => {
          if (state === 'listening') {
            setListeningSide(side);
          } else if (state === 'idle') {
            setListeningSide('idle');
            setMicLevel(0);
          }
        },
      },
    );

    if (!res.ok) {
      setListeningSide('idle');
      setMicLevel(0);
      setMicNotice(
        `Microphone unavailable (${res.error ?? 'permission blocked'}). Use the offline translation test controls below to verify spoken output and Anti-Echo gating.`,
      );
    } else if (res.error) {
      setMicNotice(res.error);
    }
  };

  useEffect(() => {
    if (autoStartTrigger > 0 && listeningSide === 'idle') {
      void toggleContinuousMode();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartTrigger]);

  useEffect(() => {
    return () => {
      speechRef.current?.stop();
      getAndroidNativeBridge()?.stopBackgroundAudioService?.();
      ttsAdapter.stop();
    };
  }, [ttsAdapter]);

  const latestPartner = [...turns].reverse().find((t) => t.side === 'partner');
  const latestYou = [...turns].reverse().find((t) => t.side === 'you');

  const speakAndRecordTurn = async (side: 'you' | 'partner') => {
    const srcText = inputText.trim();
    if (!srcText) return;
    const manualTranslation = translatedInput.trim();
    setInputText('');
    setTranslatedInput('');
    await processSpokenTurn(side, srcText, manualTranslation || undefined);
  };

  const copyTranscriptText = async () => {
    const formatted = turns
      .map(
        (t) =>
          `[${t.sourceLang.toUpperCase()} -> ${t.targetLang.toUpperCase()}] ${t.original}\n${t.translated}`,
      )
      .join('\n\n');
    const copiedNative = getAndroidNativeBridge()?.copyConcealed?.('AuriTolk Live Transcript', formatted);
    if (!copiedNative) {
      try {
        await navigator.clipboard?.writeText(formatted);
      } catch {
        // Ignore clipboard errors in restricted contexts
      }
    }
    setSaveToast('Transcript copied to clipboard.');
  };

  const saveConversationToVault = async () => {
    if (turns.length === 0) return;
    const started = turns[0]?.timestampMs ?? Date.now();
    const ended = turns[turns.length - 1]?.timestampMs ?? started;
    const segments: TranscriptSegment[] = turns.map((turn, idx) => ({
      id: turn.id,
      timestampMs: turn.timestampMs,
      offsetMs: Math.max(0, turn.timestampMs - started) || idx * 3000,
      speaker: turn.side === 'you' ? 'you' : 'partner',
      detectedLanguage: turn.sourceLang,
      originalText: turn.original,
      translatedText: turn.translated,
      targetLanguage: turn.targetLang,
      pinned: false,
    }));

    const modeTitle =
      liveMode === 'listening'
        ? 'Listening Mode'
        : liveMode === 'text-only'
          ? 'Text Only Mode'
          : 'Voice Interpreter';

    const session: MeetingSession = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      title: `${modeTitle} (${getLanguageByCode(myLang).name})`,
      mode: 'interpreter',
      audioMode: liveMode === 'listening' ? 'earbuds-loopback' : 'device-speaker',
      sourceLanguage: partnerLang,
      targetLanguage: myLang,
      createdAtMs: started,
      endedAtMs: ended,
      durationMs: Math.max(0, ended - started),
      segments,
      summary: buildOfflineSummary(segments, 'executive', myLang),
      incognito: false,
    };
    await onSessionSaved(session);
    setSaveToast('Session saved encrypted to History & Share.');
  };

  const isWhisper = getAndroidNativeBridge()?.getSpeechEngineInfo?.() === 'whisper-on-device';

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h1 className="card-title">
              <ArrowLeftRight size={18} /> Live Voice-to-Voice Interpreter (Public Interaction)
            </h1>
            <p className="muted">
              {liveMode === 'listening'
                ? 'Listening Mode: real-time translation straight to your phone earpiece (held to ear) or connected headphones/earbuds.'
                : liveMode === 'text-only'
                  ? 'Text Only Mode: silent live transcription & translation on screen with zero audio played out loud.'
                  : 'Conversation Mode: hands-free two-way dialogue that detects who is talking and speaks translations via phone speaker.'}
            </p>
          </div>
          <div className="pill-group">
            {liveMode === 'conversation' && (
              <button
                type="button"
                className={`btn btn-sm ${flipTop ? 'btn-primary' : ''}`}
                onClick={() => setFlipTop((v) => !v)}
                title="Optional: Rotate the Other Person panel 180° when laying a phone flat on a table between two people"
              >
                <RotateCw size={14} />{' '}
                {flipTop ? 'Tabletop Flip 180° ON' : 'Tabletop Flip 180° (Phone)'}
              </button>
            )}
            {liveMode === 'listening' && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  const next = listeningRoutePref === 'auto-private' ? 'earpiece' : 'auto-private';
                  setListeningRoutePref(next);
                  syncNativeAudioAndConfig('listening', next);
                }}
              >
                {audioRouteStatus.activeRoute === 'headphones' ? (
                  <Headphones size={14} />
                ) : (
                  <Phone size={14} />
                )}
                {audioRouteStatus.activeRoute === 'headphones'
                  ? 'Output: Connected Headphones'
                  : 'Output: Phone Earpiece (Hold to Ear)'}
              </button>
            )}
            {liveMode === 'text-only' && (
              <button
                type="button"
                className="btn btn-sm"
                disabled={turns.length === 0}
                onClick={() => void copyTranscriptText()}
              >
                <Copy size={14} /> Copy Transcript
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm"
              disabled={turns.length === 0}
              onClick={() => void saveConversationToVault()}
            >
              <Save size={14} /> Save to Vault
            </button>
          </div>
        </div>

        {/* 3 Live Translate Modes Switcher */}
        <div className="mode-tabs" role="tablist" aria-label="Live Translate Modes">
          <button
            type="button"
            role="tab"
            aria-selected={liveMode === 'listening'}
            className={`mode-tab-btn ${liveMode === 'listening' ? 'active' : ''}`}
            onClick={() => switchMode('listening')}
          >
            <Ear size={15} />
            <span>Listening</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={liveMode === 'conversation'}
            className={`mode-tab-btn ${liveMode === 'conversation' ? 'active' : ''}`}
            onClick={() => switchMode('conversation')}
          >
            <ArrowLeftRight size={15} />
            <span>Conversation</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={liveMode === 'text-only'}
            className={`mode-tab-btn ${liveMode === 'text-only' ? 'active' : ''}`}
            onClick={() => switchMode('text-only')}
          >
            <MessageSquareText size={15} />
            <span>Text Only</span>
          </button>
        </div>

        <div className="control-row">
          <label className="field" style={{ flex: '1 1 180px' }}>
            Your Language
            <select
              className="select"
              value={myLang}
              onChange={(e) => setMyLang(e.target.value)}
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          <label className="field" style={{ flex: '1 1 180px' }}>
            {liveMode === 'listening' || liveMode === 'text-only'
              ? 'Speaker Language'
              : "Other Person's Language"}
            <select
              className="select"
              value={partnerLang}
              onChange={(e) => setPartnerLang(e.target.value)}
            >
              <option value={AUTO_DETECT_LANGUAGE.code}>{AUTO_DETECT_LANGUAGE.name}</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          {liveMode !== 'text-only' && (
            <label className="field" style={{ flex: '0 1 170px' }}>
              Voice Speed ({settings.ttsSpeed.toFixed(1)}x)
              <input
                type="range"
                min="0.8"
                max="1.5"
                step="0.1"
                value={settings.ttsSpeed}
                onChange={(e) => void onUpdateSettings({ ttsSpeed: Number(e.target.value) })}
              />
            </label>
          )}
        </div>

        {/* Primary Mode Action Bar */}
        <div className="control-row">
          <button
            type="button"
            className={`btn ${listeningSide === 'auto' ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void toggleContinuousMode()}
          >
            <Mic size={15} />{' '}
            {listeningSide === 'auto'
              ? liveMode === 'listening'
                ? 'Stop Listening Mode'
                : liveMode === 'text-only'
                  ? 'Stop Text Only Mode'
                  : 'Stop Hands-Free Conversation'
              : liveMode === 'listening'
                ? 'Start Listening Mode'
                : liveMode === 'text-only'
                  ? 'Start Text Only Mode'
                  : 'Start Hands-Free Conversation'}
          </button>

          {bgServiceActive && (
            <span className="pill pill-ok">
              Background Operation Active · Screen-Lock &amp; App-Switch Safe
            </span>
          )}
          {liveMode === 'text-only' && (
            <span className="pill pill-accent">
              <VolumeX size={13} /> Silent Screen Mode (Zero Audio Out)
            </span>
          )}
          {liveMode === 'conversation' && (
            <span className="pill">
              <Volume2 size={13} /> Output: Phone Speaker (Auto-Turn)
            </span>
          )}
        </div>

        {liveMode !== 'text-only' && antiEchoMuted ? (
          <div className="status-banner warn">
            <MicOff size={15} /> Speaking translated voice — Microphone safely muted (+220 ms Anti-Echo tail guard)
          </div>
        ) : (
          <div className="status-banner ok">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 220px' }}>
              <Shield size={15} style={{ flexShrink: 0 }} />{' '}
              {liveMode === 'text-only'
                ? isWhisper
                  ? 'Silent Text Only Mode · Embedded On-Device Whisper AI (99 Languages) Ready'
                  : 'Silent Text Only Mode · Zero Audio Playback Armed'
                : isWhisper
                  ? 'Anti-Echo Gate Armed · Embedded On-Device Whisper AI (99 Languages) + Offline Voices Ready'
                  : 'Anti-Echo Feedback Gate Armed · Offline Native OS Voices Ready'}
            </span>
            {listeningSide !== 'idle' && (
              <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8 }}>
                <span>Live Mic</span>
                <div className="meter-track" aria-label="Live microphone level">
                  <div className="meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
                </div>
              </span>
            )}
          </div>
        )}

        {interimText && (
          <div className="status-banner accent" aria-live="polite">
            Hearing live: &ldquo;{interimText}&rdquo;
          </div>
        )}
        {bgPausedNotice && <div className="status-banner warn">{bgPausedNotice}</div>}
        {micNotice && <div className="status-banner accent">{micNotice}</div>}
        {saveToast && <span className="pill pill-ok">{saveToast}</span>}
      </div>

      {/* Mode-Specific Live Translation Workspace */}
      {liveMode === 'conversation' ? (
        <div className={`interpreter-split ${flipTop ? 'tabletop' : ''}`}>
          <section
            className={`interpreter-pane ${flipTop ? 'flipped' : ''} ${listeningSide === 'partner' || listeningSide === 'auto' ? 'active-listening' : ''}`}
            aria-label="Other person display panel"
          >
            <div className="segment-meta">
              <span className="pill pill-accent">
                Other Person · {getLanguageByCode(partnerLang).name}
              </span>
              <div className="pill-group">
                {latestYou && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void ttsAdapter.speak({
                        text: latestYou.translated,
                        languageCode: latestYou.targetLang,
                        rate: settings.ttsSpeed,
                      })
                    }
                  >
                    <Volume2 size={14} /> Replay
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-sm ${listeningSide === 'partner' ? 'btn-danger' : 'btn-primary'}`}
                  onClick={() => void toggleManualListening('partner')}
                >
                  <Mic size={14} /> {listeningSide === 'partner' ? 'Stop Listening' : 'Listen to Guest'}
                </button>
              </div>
            </div>
            {(listeningSide === 'partner' || listeningSide === 'auto') && (
              <div className="control-row" style={{ fontSize: '0.78rem', color: 'var(--accent)' }}>
                <span>{listeningSide === 'auto' ? 'Auto-Detecting Speaker' : 'Live Mic'}</span>
                <div className="meter-track" aria-label="Guest live microphone level">
                  <div className="meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
                </div>
              </div>
            )}
            <p className="interpreter-text" aria-live="polite">
              {listeningSide === 'partner'
                ? interimText
                  ? `Hearing: "${interimText}..."`
                  : 'Listening to Guest — speak now...'
                : translatingSide === 'you'
                  ? 'Translating your reply on-device...'
                  : latestYou
                    ? latestYou.translated
                    : 'Translated reply for the person across from you appears here.'}
            </p>
            {latestPartner && (
              <div className="muted">
                Heard ({latestPartner.sourceLang.toUpperCase()}): {latestPartner.original}
              </div>
            )}
          </section>

          <section
            className={`interpreter-pane ${listeningSide === 'you' || listeningSide === 'auto' ? 'active-listening' : ''}`}
            aria-label="Your display panel"
          >
            <div className="segment-meta">
              <span className="pill pill-ok">You · {getLanguageByCode(myLang).name}</span>
              <div className="pill-group">
                {latestPartner && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() =>
                      void ttsAdapter.speak({
                        text: latestPartner.translated,
                        languageCode: latestPartner.targetLang || myLang,
                        rate: settings.ttsSpeed,
                      })
                    }
                  >
                    <Volume2 size={14} /> Replay Audio
                  </button>
                )}
                <button
                  type="button"
                  className={`btn btn-sm ${listeningSide === 'you' ? 'btn-danger' : 'btn-primary'}`}
                  onClick={() => void toggleManualListening('you')}
                >
                  <Mic size={14} /> {listeningSide === 'you' ? 'Stop Listening' : 'Tap to Speak'}
                </button>
              </div>
            </div>
            {(listeningSide === 'you' || listeningSide === 'auto') && (
              <div className="control-row" style={{ fontSize: '0.78rem', color: 'var(--success)' }}>
                <span>{listeningSide === 'auto' ? 'Auto-Detecting Speaker' : 'Live Mic'}</span>
                <div className="meter-track" aria-label="Your live microphone level">
                  <div className="meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
                </div>
              </div>
            )}
            <p className="interpreter-text" aria-live="polite">
              {listeningSide === 'you'
                ? interimText
                  ? `Speaking: "${interimText}..."`
                  : 'Listening to You — speak now...'
                : translatingSide === 'partner'
                  ? 'Translating guest speech on-device...'
                  : latestPartner
                    ? latestPartner.translated
                    : 'Incoming auto-detected translation plays aloud and appears here.'}
            </p>
            {latestYou && (
              <div className="muted">
                You said ({latestYou.sourceLang.toUpperCase()} -&gt; {latestYou.targetLang.toUpperCase()}):{' '}
                {latestYou.original}
              </div>
            )}
            <div className="muted">
              Offline phrase latency budget: ~1.0–2.5 s (laptop) · ~1.5–3.5 s (mobile).
            </div>
          </section>
        </div>
      ) : (
        <section
          className="card"
          aria-label={liveMode === 'listening' ? 'Listening mode live feed' : 'Text only silent feed'}
        >
          <div className="card-header">
            <h2 className="card-title">
              {liveMode === 'listening' ? (
                <>
                  <Ear size={17} /> Live Private Listening Feed ({turns.length})
                </>
              ) : (
                <>
                  <MessageSquareText size={17} /> Silent Live Transcript Feed ({turns.length})
                </>
              )}
            </h2>
            <span className="pill">
              {liveMode === 'listening'
                ? audioRouteStatus.activeRoute === 'headphones'
                  ? 'Playing into Headphones / Earbuds'
                  : 'Playing into Phone Earpiece — Hold to Ear'
                : 'Audio Muted · Visual Reading Only'}
            </span>
          </div>

          <div className="transcript-feed" aria-live="polite">
            {[...turns].reverse().map((turn) => (
              <article key={turn.id} className="segment-item">
                <div className="segment-meta">
                  <span className="pill pill-accent">
                    {turn.sourceLang.toUpperCase()} -&gt; {turn.targetLang.toUpperCase()}
                  </span>
                  {liveMode === 'listening' && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() =>
                        void ttsAdapter.speak({
                          text: turn.translated,
                          languageCode: turn.targetLang,
                          rate: settings.ttsSpeed,
                        })
                      }
                    >
                      <Volume2 size={13} /> Replay in{' '}
                      {audioRouteStatus.activeRoute === 'headphones' ? 'Headphones' : 'Earpiece'}
                    </button>
                  )}
                </div>
                <p style={{ margin: '8px 0 4px', fontSize: '1.12rem', fontWeight: 600 }}>
                  {turn.translated}
                </p>
                <div className="muted">{turn.original}</div>
              </article>
            ))}
          </div>
        </section>
      )}

      <div className="card">
        <h2 className="card-title">Test Spoken Offline Translation &amp; Anti-Echo Gate</h2>
        <div className="control-row">
          <input
            type="text"
            className="input"
            style={{ flex: '1 1 220px' }}
            placeholder="Spoken phrase (e.g., Where is the train station?)..."
            value={inputText}
            onChange={(e) => setInputText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && inputText.trim()) {
                e.preventDefault();
                void speakAndRecordTurn(liveMode === 'conversation' ? 'you' : 'partner');
              }
            }}
          />
          <input
            type="text"
            className="input"
            style={{ flex: '1 1 220px' }}
            placeholder="Translated phrase (auto-translated if blank)..."
            value={translatedInput}
            onChange={(e) => setTranslatedInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && inputText.trim()) {
                e.preventDefault();
                void speakAndRecordTurn(liveMode === 'conversation' ? 'you' : 'partner');
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!inputText.trim()}
            onClick={() => void speakAndRecordTurn('you')}
          >
            {liveMode === 'text-only' ? <MessageSquareText size={14} /> : <Volume2 size={14} />}{' '}
            {liveMode === 'text-only' ? 'Add as You' : 'Speak as You'}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!inputText.trim()}
            onClick={() => void speakAndRecordTurn('partner')}
          >
            {liveMode === 'text-only' ? <MessageSquareText size={14} /> : <Volume2 size={14} />}{' '}
            {liveMode === 'text-only' ? 'Add as Speaker' : 'Speak as Guest'}
          </button>
        </div>
      </div>
    </div>
  );
}
