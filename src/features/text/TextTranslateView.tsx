import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Copy,
  Languages,
  Save,
  Shield,
  Trash2,
  Volume2,
} from 'lucide-react';
import { translateOffline } from '../../adapters/web-pwa/translator';
import { getAndroidNativeBridge } from '../../adapters/web-pwa/antiEchoTts';
import type { TtsAdapter } from '../../adapters/types';
import { AUTO_DETECT_LANGUAGE, SUPPORTED_LANGUAGES, getLanguageByCode } from '../../core/languages';
import { buildOfflineSummary } from '../../core/summarizer';
import {
  CURRENT_SCHEMA_VERSION,
  type MeetingSession,
  type PrivacySettings,
  type TranscriptSegment,
} from '../../core/types';

interface TextTranslateViewProps {
  settings: PrivacySettings;
  ttsAdapter: TtsAdapter;
  onSessionSaved: (session: MeetingSession) => Promise<void>;
}

const SAMPLE_SNIPPETS: Array<{ label: string; text: string }> = [
  { label: 'Mandarin', text: '请问去机场的地铁站在哪里？' },
  { label: 'Japanese', text: 'このメニューのおすすめは何ですか？' },
  { label: 'Malay', text: 'Selamat pagi, boleh saya tahu di mana pintu masuk utama?' },
  { label: 'Spanish', text: 'Hola, ¿cuánto cuesta un boleto al centro de la ciudad?' },
];

export function TextTranslateView({
  settings,
  ttsAdapter,
  onSessionSaved,
}: TextTranslateViewProps) {
  const [sourceLang, setSourceLang] = useState('auto');
  const [targetLang, setTargetLang] = useState(settings.defaultTargetLanguage);
  const [sourceText, setSourceText] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [detectedLang, setDetectedLang] = useState<string | null>(null);
  const [engineLabel, setEngineLabel] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setTargetLang(settings.defaultTargetLanguage);
  }, [settings.defaultTargetLanguage]);

  const runTranslation = async (overrideText?: string) => {
    const clean = (overrideText ?? sourceText).trim();
    if (!clean) {
      setTranslatedText('');
      setDetectedLang(null);
      setNotice(null);
      return;
    }
    setBusy(true);
    setNotice(null);
    setToast(null);
    try {
      const res = await translateOffline({
        text: clean,
        sourceLang,
        targetLang,
        fallbackSourceLang: settings.defaultNativeLanguage,
      });
      setDetectedLang(res.detectedLang);
      setTranslatedText(res.translatedText || clean);
      setEngineLabel(res.engine);
      if (res.notice) {
        setNotice(res.notice);
      }
    } finally {
      setBusy(false);
    }
  };

  const swapLanguages = () => {
    const effectiveSrc = sourceLang === 'auto' ? (detectedLang ?? settings.defaultNativeLanguage) : sourceLang;
    setSourceLang(targetLang);
    setTargetLang(effectiveSrc);
    if (translatedText.trim()) {
      const nextSrc = translatedText;
      setSourceText(nextSrc);
      setTranslatedText(sourceText);
      setDetectedLang(targetLang);
    }
  };

  const copyResult = async () => {
    if (!translatedText.trim()) return;
    const copiedNative = getAndroidNativeBridge()?.copyConcealed?.(
      'AuriTolk Text Translation',
      translatedText,
    );
    if (!copiedNative) {
      try {
        await navigator.clipboard?.writeText(translatedText);
      } catch {
        // Ignore
      }
    }
    setToast('Translation copied (privacy-concealed on Android).');
  };

  const saveToVault = async () => {
    if (!sourceText.trim() || !translatedText.trim()) return;
    const now = Date.now();
    const src = detectedLang ?? (sourceLang === 'auto' ? 'en' : sourceLang);
    const segments: TranscriptSegment[] = [
      {
        id: crypto.randomUUID(),
        timestampMs: now,
        offsetMs: 0,
        speaker: 'partner',
        detectedLanguage: src,
        originalText: sourceText.trim(),
        translatedText: translatedText.trim(),
        targetLanguage: targetLang,
        pinned: false,
      },
    ];
    const session: MeetingSession = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      title: `Text Translation (${src.toUpperCase()} -> ${targetLang.toUpperCase()})`,
      mode: 'text',
      audioMode: 'device-speaker',
      sourceLanguage: src,
      targetLanguage: targetLang,
      createdAtMs: now,
      endedAtMs: now,
      durationMs: 0,
      segments,
      summary: buildOfflineSummary(segments, 'executive', targetLang),
      incognito: false,
    };
    await onSessionSaved(session);
    setToast('Text translation saved encrypted to History & Share.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h1 className="card-title">
              <Languages size={18} /> Offline Text Translation
            </h1>
            <p className="muted">
              Instant 100% on-device text translation across 50+ languages with concealed clipboard and offline voice playback.
            </p>
          </div>
          <span className="pill pill-ok">
            <Shield size={13} /> Zero Cloud
          </span>
        </div>

        <div className="control-row" style={{ alignItems: 'flex-end' }}>
          <label className="field" style={{ flex: '1 1 160px' }}>
            From
            <select
              className="select"
              value={sourceLang}
              onChange={(e) => setSourceLang(e.target.value)}
            >
              <option value={AUTO_DETECT_LANGUAGE.code}>{AUTO_DETECT_LANGUAGE.name}</option>
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>

          <button
            type="button"
            className="btn"
            aria-label="Swap languages"
            onClick={swapLanguages}
            title="Swap source and target languages"
          >
            <ArrowLeftRight size={15} /> Swap
          </button>

          <label className="field" style={{ flex: '1 1 160px' }}>
            To
            <select
              className="select"
              value={targetLang}
              onChange={(e) => setTargetLang(e.target.value)}
            >
              {SUPPORTED_LANGUAGES.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.name} ({l.nativeName})
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="pill-group">
          <span className="muted" style={{ fontSize: '0.78rem' }}>Quick try:</span>
          {SAMPLE_SNIPPETS.map((sample) => (
            <button
              key={sample.label}
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSourceText(sample.text);
                void runTranslation(sample.text);
              }}
            >
              {sample.label}
            </button>
          ))}
        </div>
      </div>

      <div className="grid-2">
        <section className="card" aria-label="Source text input">
          <div className="segment-meta">
            <span className="pill">
              Source · {sourceLang === 'auto' ? 'Auto-Detect' : getLanguageByCode(sourceLang).name}
            </span>
            <div className="pill-group">
              <span className="muted" style={{ fontSize: '0.76rem' }}>{sourceText.length} chars</span>
              {sourceText && (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setSourceText('');
                    setTranslatedText('');
                    setDetectedLang(null);
                    setNotice(null);
                  }}
                >
                  <Trash2 size={13} /> Clear
                </button>
              )}
            </div>
          </div>

          <textarea
            className="textarea"
            rows={6}
            placeholder="Type or paste text here to translate 100% offline..."
            value={sourceText}
            onChange={(e) => setSourceText(e.target.value)}
            onKeyDown={(e) => {
              if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && sourceText.trim()) {
                e.preventDefault();
                void runTranslation();
              }
            }}
          />

          <div className="control-row">
            <button
              type="button"
              className="btn btn-primary"
              disabled={!sourceText.trim() || busy}
              onClick={() => void runTranslation()}
            >
              <Languages size={14} /> {busy ? 'Translating...' : 'Translate Offline'}
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!sourceText.trim()}
              onClick={() =>
                void ttsAdapter.speak({
                  text: sourceText.trim(),
                  languageCode: detectedLang ?? (sourceLang === 'auto' ? 'en' : sourceLang),
                  rate: settings.ttsSpeed,
                })
              }
            >
              <Volume2 size={14} /> Listen
            </button>
          </div>
        </section>

        <section className="card" aria-label="Translated text output">
          <div className="segment-meta">
            <span className="pill pill-ok">
              Translation · {getLanguageByCode(targetLang).name}
              {detectedLang ? ` (from ${detectedLang.toUpperCase()})` : ''}
            </span>
            {engineLabel && <span className="pill">{engineLabel}</span>}
          </div>

          <div className="translation-output-box" aria-live="polite">
            {translatedText ? (
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', fontSize: '1.05rem', lineHeight: 1.55 }}>
                {translatedText}
              </p>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Your offline translation will appear here. Press Ctrl/Cmd + Enter or tap Translate Offline.
              </p>
            )}
          </div>

          <div className="control-row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={!translatedText.trim()}
              onClick={() =>
                void ttsAdapter.speak({
                  text: translatedText.trim(),
                  languageCode: targetLang,
                  rate: settings.ttsSpeed,
                })
              }
            >
              <Volume2 size={14} /> Speak Aloud
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!translatedText.trim()}
              onClick={() => void copyResult()}
            >
              <Copy size={14} /> Copy
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!translatedText.trim()}
              onClick={() => void saveToVault()}
            >
              <Save size={14} /> Save to Vault
            </button>
          </div>
        </section>
      </div>

      {notice && <div className="status-banner accent">{notice}</div>}
      {toast && <span className="pill pill-ok">{toast}</span>}
    </div>
  );
}
