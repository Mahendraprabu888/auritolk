import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  Headphones,
  Mic,
  MicOff,
  RotateCw,
  Save,
  Shield,
  Volume2,
} from 'lucide-react';
import { LiveSpeechController, type LiveSpeechFinalMeta } from '../../adapters/web-pwa/liveSpeech';
import { translateOffline } from '../../adapters/web-pwa/translator';
import { getAndroidNativeBridge, type AntiEchoGate } from '../../adapters/web-pwa/antiEchoTts';
import type { TtsAdapter } from '../../adapters/types';
import { AUTO_DETECT_LANGUAGE, SUPPORTED_LANGUAGES, getLanguageByCode } from '../../core/languages';
import { buildOfflineSummary } from '../../core/summarizer';
import {
  CURRENT_SCHEMA_VERSION,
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

export function VoiceInterpreterView({
  settings,
  ttsAdapter,
  antiEchoGate,
  autoStartTrigger,
  onUpdateSettings,
  onSessionSaved,
}: VoiceInterpreterViewProps) {
  const speechRef = useRef<LiveSpeechController | null>(null);
  const [myLang, setMyLang] = useState(settings.defaultNativeLanguage);
  const [partnerLang, setPartnerLang] = useState('auto');
  // Always upright by default; opt-in 180° flip is for phones laid flat across a table
  const [flipTop, setFlipTop] = useState(false);
  const [outputRoute, setOutputRoute] = useState<'speaker' | 'earbuds'>('speaker');
  const [antiEchoMuted, setAntiEchoMuted] = useState(false);
  const [listeningSide, setListeningSide] = useState<'idle' | 'you' | 'partner'>('idle');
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

  const myLangRef = useRef(myLang);
  const partnerLangRef = useRef(partnerLang);
  const lastDetectedPartnerLangRef = useRef<string | null>(null);
  const settingsRef = useRef(settings);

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
    return antiEchoGate.subscribe((muted) => {
      setAntiEchoMuted(muted);
      if (muted) setMicLevel(0);
    });
  }, [antiEchoGate]);

  const stopListening = useCallback(() => {
    speechRef.current?.stop();
    setListeningSide('idle');
    setInterimText('');
    setMicLevel(0);
  }, []);

  const processSpokenTurn = useCallback(
    async (
      side: 'you' | 'partner',
      spokenText: string,
      explicitTranslated?: string,
      speechMeta?: LiveSpeechFinalMeta,
    ) => {
      const clean = spokenText.trim();
      if (!clean) return;

      const userLang = myLangRef.current;
      const guestSelection = partnerLangRef.current;
      const rawSrcLang = side === 'you' ? userLang : guestSelection;
      const srcLang =
        rawSrcLang === 'auto' && speechMeta?.detectedLang ? speechMeta.detectedLang : rawSrcLang;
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
          } else if (side === 'you' && guestSelection === 'auto' && dstLang === userLang) {
            setMicNotice(
              'Tip: Pick Other Person\'s Language above (or tap Listen to Guest first) to auto-translate your reply into their language.',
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

        await ttsAdapter.speak({
          text: spokenOut,
          languageCode: dstLang,
          rate: settingsRef.current.ttsSpeed,
        });
      } finally {
        setTranslatingSide('idle');
      }
    },
    [ttsAdapter],
  );

  const toggleListening = async (side: 'you' | 'partner') => {
    if (listeningSide === side) {
      if (getAndroidNativeBridge()?.finishSpeechRecognition) {
        // Flush & transcribe any audio already captured on embedded Whisper instead of discarding it
        speechRef.current?.finishCapture();
      } else {
        stopListening();
      }
      return;
    }
    setMicNotice(null);
    setInterimText('');
    setListeningSide(side);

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
      void toggleListening('partner');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoStartTrigger]);

  useEffect(() => {
    return () => {
      speechRef.current?.stop();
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

    const session: MeetingSession = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      title: `Voice Interpreter (${getLanguageByCode(myLang).name})`,
      mode: 'interpreter',
      audioMode: outputRoute === 'earbuds' ? 'earbuds-loopback' : 'device-speaker',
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
    setSaveToast('Conversation saved encrypted to History & Share.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h1 className="card-title">
              <ArrowLeftRight size={18} /> Live Voice-to-Voice Interpreter (Public Interaction)
            </h1>
            <p className="muted">
              100% offline face-to-face audio translation with automatic language detection and Anti-Echo Mic Gate.
            </p>
          </div>
          <div className="pill-group">
            <button
              type="button"
              className={`btn btn-sm ${flipTop ? 'btn-primary' : ''}`}
              onClick={() => setFlipTop((v) => !v)}
              title="Optional: Rotate the Other Person panel 180° when laying a phone flat on a table between two people"
            >
              <RotateCw size={14} />{' '}
              {flipTop ? 'Tabletop Flip 180° ON' : 'Tabletop Flip 180° (Phone)'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => setOutputRoute((r) => (r === 'speaker' ? 'earbuds' : 'speaker'))}
            >
              {outputRoute === 'speaker' ? <Volume2 size={14} /> : <Headphones size={14} />}
              Output: {outputRoute === 'speaker' ? 'Device Speaker' : 'Private Earbuds'}
            </button>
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
            Other Person&apos;s Language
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

          <label className="field" style={{ flex: '0 1 180px' }}>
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
        </div>

        {antiEchoMuted ? (
          <div className="status-banner warn">
            <MicOff size={15} /> Speaking translated voice — Microphone safely muted (+200 ms Anti-Echo tail guard)
          </div>
        ) : (
          <div className="status-banner ok">
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, flex: '1 1 220px' }}>
              <Shield size={15} style={{ flexShrink: 0 }} />{' '}
              {getAndroidNativeBridge()?.getSpeechEngineInfo?.() === 'whisper-on-device'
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

        {micNotice && <div className="status-banner accent">{micNotice}</div>}
        {saveToast && <span className="pill pill-ok">{saveToast}</span>}
      </div>

      <div className={`interpreter-split ${flipTop ? 'tabletop' : ''}`}>
        <section
          className={`interpreter-pane ${flipTop ? 'flipped' : ''} ${listeningSide === 'partner' ? 'active-listening' : ''}`}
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
                onClick={() => void toggleListening('partner')}
              >
                <Mic size={14} /> {listeningSide === 'partner' ? 'Stop Listening' : 'Listen to Guest'}
              </button>
            </div>
          </div>
          {listeningSide === 'partner' && (
            <div className="control-row" style={{ fontSize: '0.78rem', color: 'var(--accent)' }}>
              <span>Live Mic</span>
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
          className={`interpreter-pane ${listeningSide === 'you' ? 'active-listening' : ''}`}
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
                onClick={() => void toggleListening('you')}
              >
                <Mic size={14} /> {listeningSide === 'you' ? 'Stop Listening' : 'Tap to Speak'}
              </button>
            </div>
          </div>
          {listeningSide === 'you' && (
            <div className="control-row" style={{ fontSize: '0.78rem', color: 'var(--success)' }}>
              <span>Live Mic</span>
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
                void speakAndRecordTurn('you');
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
                void speakAndRecordTurn('you');
              }
            }}
          />
          <button
            type="button"
            className="btn btn-primary"
            disabled={!inputText.trim()}
            onClick={() => void speakAndRecordTurn('you')}
          >
            <Volume2 size={14} /> Speak as You
          </button>
          <button
            type="button"
            className="btn"
            disabled={!inputText.trim()}
            onClick={() => void speakAndRecordTurn('partner')}
          >
            <Volume2 size={14} /> Speak as Guest
          </button>
        </div>
      </div>
    </div>
  );
}
