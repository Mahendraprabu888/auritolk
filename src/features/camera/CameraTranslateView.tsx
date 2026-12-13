import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  Copy,
  Image as ImageIcon,
  Languages,
  RefreshCw,
  Save,
  ScanText,
  Shield,
  Volume2,
} from 'lucide-react';
import { recognizeImageOffline, type OcrTextBlock } from '../../adapters/web-pwa/ocr';
import { translateOffline } from '../../adapters/web-pwa/translator';
import { getAndroidNativeBridge } from '../../adapters/web-pwa/antiEchoTts';
import type { TtsAdapter } from '../../adapters/types';
import { SUPPORTED_LANGUAGES, getLanguageByCode } from '../../core/languages';
import { buildOfflineSummary } from '../../core/summarizer';
import {
  CURRENT_SCHEMA_VERSION,
  type MeetingSession,
  type PrivacySettings,
  type TranscriptSegment,
} from '../../core/types';

interface CameraTranslateViewProps {
  settings: PrivacySettings;
  ttsAdapter: TtsAdapter;
  onSessionSaved: (session: MeetingSession) => Promise<void>;
}

interface TranslatedOcrBlock extends OcrTextBlock {
  translated: string;
  detectedLang: string;
}

const OCR_SCRIPTS = [
  { value: 'auto', label: 'Auto-Detect (Latin + Chinese + Japanese + Korean + Hindi)' },
  { value: 'latin', label: 'Latin (English, Malay, Spanish, French, German, Vietnamese...)' },
  { value: 'chinese', label: 'Chinese (中文 Simplified & Traditional)' },
  { value: 'japanese', label: 'Japanese (日本語)' },
  { value: 'korean', label: 'Korean (한국어)' },
  { value: 'devanagari', label: 'Devanagari (Hindi / Marathi / Nepali)' },
] as const;

export function CameraTranslateView({
  settings,
  ttsAdapter,
  onSessionSaved,
}: CameraTranslateViewProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const autoScanTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const scanningRef = useRef(false);

  const [scriptHint, setScriptHint] = useState<string>('auto');
  const [targetLang, setTargetLang] = useState<string>(settings.defaultTargetLanguage);
  const [cameraActive, setCameraActive] = useState(false);
  const [autoScan, setAutoScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [extractedText, setExtractedText] = useState('');
  const [translatedText, setTranslatedText] = useState('');
  const [detectedScript, setDetectedScript] = useState<string | null>(null);
  const [detectedLang, setDetectedLang] = useState<string>('auto');
  const [translatedBlocks, setTranslatedBlocks] = useState<TranslatedOcrBlock[]>([]);
  const [notice, setNotice] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    setTargetLang(settings.defaultTargetLanguage);
  }, [settings.defaultTargetLanguage]);

  const stopCamera = useCallback(() => {
    if (autoScanTimerRef.current !== null) {
      clearInterval(autoScanTimerRef.current);
      autoScanTimerRef.current = null;
    }
    setAutoScan(false);
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setCameraActive(false);
  }, []);

  useEffect(() => {
    return () => {
      stopCamera();
    };
  }, [stopCamera]);

  const translateExtractedContent = useCallback(
    async (fullText: string, blocks: OcrTextBlock[]) => {
      const cleanFull = fullText.trim();
      if (!cleanFull) {
        setTranslatedText('');
        setTranslatedBlocks([]);
        return;
      }

      const sourceHint =
        scriptHint === 'chinese'
          ? 'zh'
          : scriptHint === 'japanese'
            ? 'ja'
            : scriptHint === 'korean'
              ? 'ko'
              : scriptHint === 'devanagari'
                ? 'hi'
                : 'auto';

      const mainRes = await translateOffline({
        text: cleanFull,
        sourceLang: sourceHint,
        targetLang,
        fallbackSourceLang: settings.defaultNativeLanguage,
      });
      setDetectedLang(mainRes.detectedLang);
      setTranslatedText(mainRes.translatedText || cleanFull);
      if (mainRes.notice) {
        setNotice(mainRes.notice);
      }

      // Translate individual sign/menu blocks (capped at 12 blocks for snappy mobile rendering)
      const limited = blocks.slice(0, 12);
      const nextBlocks: TranslatedOcrBlock[] = [];
      for (const block of limited) {
        const bText = block.text.trim();
        if (!bText) continue;
        const bRes = await translateOffline({
          text: bText,
          sourceLang: mainRes.detectedLang || sourceHint,
          targetLang,
          fallbackSourceLang: settings.defaultNativeLanguage,
        });
        nextBlocks.push({
          ...block,
          translated: bRes.translatedText || bText,
          detectedLang: bRes.detectedLang,
        });
      }
      setTranslatedBlocks(nextBlocks);
    },
    [scriptHint, targetLang, settings.defaultNativeLanguage],
  );

  const processDataUrlImage = useCallback(
    async (dataUrl: string) => {
      if (scanningRef.current) return;
      scanningRef.current = true;
      setBusy(true);
      setNotice(null);
      setToast(null);
      setPreviewUrl(dataUrl);
      try {
        const ocrRes = await recognizeImageOffline(dataUrl, scriptHint);
        setDetectedScript(ocrRes.script);
        if (ocrRes.error) {
          setNotice(ocrRes.error);
        }
        if (ocrRes.text) {
          setExtractedText(ocrRes.text);
          await translateExtractedContent(ocrRes.text, ocrRes.blocks);
        } else if (!ocrRes.error) {
          setNotice('No readable text detected in this frame — move closer with clear lighting and tap Scan again.');
        }
      } finally {
        setBusy(false);
        scanningRef.current = false;
      }
    },
    [scriptHint, translateExtractedContent],
  );

  const openRearCameraStream = useCallback(async () => {
    setNotice(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setNotice('Live camera preview is unavailable in this browser. Use "Import Photo / Document" below.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: 'environment' },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      // Bind stream once video element mounts
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          void videoRef.current.play().catch(() => undefined);
        }
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Camera permission blocked';
      setNotice(
        `Camera unavailable (${msg}). Allow Camera permission or use "Import Photo / Document" to scan signs, menus, or receipts offline.`,
      );
    }
  }, []);

  // Listen for Android runtime CAMERA permission grant callback
  useEffect(() => {
    const onCamPerm = (ev: Event) => {
      const granted = Boolean((ev as CustomEvent<{ granted?: boolean }>).detail?.granted);
      if (granted) {
        void openRearCameraStream();
      } else {
        setNotice(
          'Camera permission was denied. Enable Camera in Android App Settings or use "Import Photo / Document".',
        );
      }
    };
    window.addEventListener('auritolk-camera-permission', onCamPerm);
    return () => window.removeEventListener('auritolk-camera-permission', onCamPerm);
  }, [openRearCameraStream]);

  const startLiveCamera = async () => {
    if (cameraActive) {
      stopCamera();
      return;
    }
    const bridge = getAndroidNativeBridge();
    if (bridge?.hasCameraPermission && bridge?.requestCameraPermission) {
      if (!bridge.hasCameraPermission()) {
        bridge.requestCameraPermission();
        return;
      }
    }
    await openRearCameraStream();
  };

  const captureVideoFrame = useCallback(async () => {
    const video = videoRef.current;
    if (!video || video.videoWidth <= 0 || video.videoHeight <= 0) return;
    const maxDim = 1400;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
    await processDataUrlImage(dataUrl);
  }, [processDataUrlImage]);

  useEffect(() => {
    if (autoScan && cameraActive) {
      autoScanTimerRef.current = setInterval(() => {
        void captureVideoFrame();
      }, 2500);
      return () => {
        if (autoScanTimerRef.current !== null) {
          clearInterval(autoScanTimerRef.current);
          autoScanTimerRef.current = null;
        }
      };
    }
    if (autoScanTimerRef.current !== null) {
      clearInterval(autoScanTimerRef.current);
      autoScanTimerRef.current = null;
    }
    return undefined;
  }, [autoScan, cameraActive, captureVideoFrame]);

  const handleFileUpload = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        void processDataUrlImage(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const copyTranslation = async () => {
    if (!translatedText.trim()) return;
    const copiedNative = getAndroidNativeBridge()?.copyConcealed?.(
      'AuriTolk Camera Translation',
      translatedText,
    );
    if (!copiedNative) {
      try {
        await navigator.clipboard?.writeText(translatedText);
      } catch {
        // Ignore
      }
    }
    setToast('Translated document text copied.');
  };

  const saveToVault = async () => {
    if (!extractedText.trim() || !translatedText.trim()) return;
    const now = Date.now();
    const src = detectedLang === 'auto' ? 'en' : detectedLang;
    const segments: TranscriptSegment[] = [
      {
        id: crypto.randomUUID(),
        timestampMs: now,
        offsetMs: 0,
        speaker: 'partner',
        detectedLanguage: src,
        originalText: extractedText.trim(),
        translatedText: translatedText.trim(),
        targetLanguage: targetLang,
        pinned: false,
      },
    ];
    const session: MeetingSession = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: crypto.randomUUID(),
      title: `Camera OCR Scan (${src.toUpperCase()} -> ${targetLang.toUpperCase()})`,
      mode: 'camera',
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
    setToast('Camera scan saved encrypted to History & Share.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h1 className="card-title">
              <Camera size={18} /> Offline Camera &amp; Document Translation
            </h1>
            <p className="muted">
              Scan signs, menus, and printed documents 100% offline across Latin, Chinese, Japanese, Korean, and Devanagari (Hindi).
            </p>
          </div>
          <span className="pill pill-ok">
            <Shield size={13} /> 5-Script Offline OCR
          </span>
        </div>

        <div className="control-row">
          <label className="field" style={{ flex: '1 1 220px' }}>
            Sign / Document Script
            <select
              className="select"
              value={scriptHint}
              onChange={(e) => setScriptHint(e.target.value)}
            >
              {OCR_SCRIPTS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </label>

          <label className="field" style={{ flex: '1 1 180px' }}>
            Translate Into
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

        <div className="control-row">
          <button
            type="button"
            className={`btn ${cameraActive ? 'btn-danger' : 'btn-primary'}`}
            onClick={() => void startLiveCamera()}
          >
            {cameraActive ? <CameraOff size={15} /> : <Camera size={15} />}{' '}
            {cameraActive ? 'Stop Camera' : 'Start Live Camera'}
          </button>

          {cameraActive && (
            <>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy}
                onClick={() => void captureVideoFrame()}
              >
                <ScanText size={15} /> {busy ? 'Scanning...' : 'Capture & Translate'}
              </button>
              <button
                type="button"
                className={`btn btn-sm ${autoScan ? 'btn-primary' : ''}`}
                onClick={() => setAutoScan((v) => !v)}
              >
                <RefreshCw size={14} /> {autoScan ? 'Auto-Scan ON (2.5s)' : 'Auto-Scan'}
              </button>
            </>
          )}

          <button
            type="button"
            className="btn"
            onClick={() => fileInputRef.current?.click()}
          >
            <ImageIcon size={15} /> Import Photo / Document
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            style={{ display: 'none' }}
            aria-label="Import photo or document image"
            onChange={(e) => {
              handleFileUpload(e.target.files?.[0]);
              e.target.value = '';
            }}
          />
        </div>

        {notice && <div className="status-banner accent">{notice}</div>}
        {toast && <span className="pill pill-ok">{toast}</span>}
      </div>

      {/* Live Camera Viewfinder or Captured Image Preview */}
      {(cameraActive || previewUrl) && (
        <div className="card">
          <div className="segment-meta">
            <span className="pill pill-accent">
              {cameraActive ? 'Live Rear Camera Preview' : 'Scanned Image Preview'}
            </span>
            {detectedScript && <span className="pill">OCR Script: {detectedScript}</span>}
          </div>
          <div className="camera-stage">
            {cameraActive ? (
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="camera-media"
              />
            ) : (
              previewUrl && (
                <img src={previewUrl} alt="Captured sign or document" className="camera-media" />
              )
            )}
          </div>
        </div>
      )}

      {/* Detected Block Cards (Sign / Menu Line-by-Line Translations) */}
      {translatedBlocks.length > 0 && (
        <div className="card">
          <h2 className="card-title">
            <ScanText size={16} /> Detected Sign &amp; Menu Blocks ({translatedBlocks.length})
          </h2>
          <div className="ocr-blocks-grid">
            {translatedBlocks.map((b, idx) => (
              <div key={`${idx}-${b.text.slice(0, 12)}`} className="segment-item">
                <div style={{ fontWeight: 600, fontSize: '0.98rem', marginBottom: 4 }}>
                  {b.translated}
                </div>
                <div className="muted" style={{ fontSize: '0.8rem' }}>{b.text}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Full Extracted & Translated Document Text */}
      <div className="grid-2">
        <section className="card" aria-label="Extracted OCR text">
          <div className="segment-meta">
            <span className="pill">Extracted Text (Editable)</span>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!extractedText.trim() || busy}
              onClick={() => void translateExtractedContent(extractedText, [])}
            >
              <Languages size={13} /> Re-Translate
            </button>
          </div>
          <textarea
            className="textarea"
            rows={5}
            placeholder="Captured text from your sign, menu, or document appears here (or paste text directly)..."
            value={extractedText}
            onChange={(e) => setExtractedText(e.target.value)}
          />
        </section>

        <section className="card" aria-label="Translated document text">
          <div className="segment-meta">
            <span className="pill pill-ok">
              Translated · {getLanguageByCode(targetLang).name}
            </span>
          </div>
          <div className="translation-output-box" aria-live="polite">
            {translatedText ? (
              <p style={{ margin: 0, whiteSpace: 'pre-wrap', lineHeight: 1.55 }}>{translatedText}</p>
            ) : (
              <p className="muted" style={{ margin: 0 }}>
                Point your camera at a sign or menu and tap Capture &amp; Translate, or import a photo.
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
              <Volume2 size={14} /> Read Aloud
            </button>
            <button
              type="button"
              className="btn btn-sm"
              disabled={!translatedText.trim()}
              onClick={() => void copyTranslation()}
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
    </div>
  );
}
