import { getAndroidNativeBridge } from './antiEchoTts';

export interface OfflineTranslationInput {
  text: string;
  sourceLang: string;
  targetLang: string;
  fallbackSourceLang?: string;
  pretranslatedEnglish?: string;
}

export interface OfflineTranslationResult {
  detectedLang: string;
  targetLang: string;
  translatedText: string;
  engine: 'mlkit-on-device' | 'whisper-on-device' | 'browser-translator' | 'same-language' | 'offline-passthrough';
  needsPack?: boolean;
  notice?: string;
}

export interface MlKitLanguagePackSpec {
  code: string;
  name: string;
  nativeName: string;
  approxBytes: number;
}

/**
 * Curated $0 Google ML Kit standalone on-device translation language packs (~30 MB each).
 * Downloaded once onto the Android device and usable 100% offline forever; cleanly deletable to 0 B.
 */
export const MLKIT_OFFLINE_LANGUAGE_PACKS: readonly MlKitLanguagePackSpec[] = [
  { code: 'en', name: 'English', nativeName: 'English', approxBytes: 30_000_000 },
  { code: 'ms', name: 'Bahasa Melayu', nativeName: 'Bahasa Melayu', approxBytes: 30_000_000 },
  { code: 'id', name: 'Bahasa Indonesia', nativeName: 'Bahasa Indonesia', approxBytes: 30_000_000 },
  { code: 'ta', name: 'Tamil', nativeName: 'தமிழ்', approxBytes: 30_000_000 },
  { code: 'zh', name: 'Chinese', nativeName: '中文', approxBytes: 32_000_000 },
  { code: 'ja', name: 'Japanese', nativeName: '日本語', approxBytes: 32_000_000 },
  { code: 'ko', name: 'Korean', nativeName: '한국어', approxBytes: 31_000_000 },
  { code: 'hi', name: 'Hindi', nativeName: 'हिन्दी', approxBytes: 30_000_000 },
  { code: 'ar', name: 'Arabic', nativeName: 'العربية', approxBytes: 30_000_000 },
  { code: 'th', name: 'Thai', nativeName: 'ไทย', approxBytes: 30_000_000 },
  { code: 'vi', name: 'Vietnamese', nativeName: 'Tiếng Việt', approxBytes: 30_000_000 },
  { code: 'tl', name: 'Tagalog / Filipino', nativeName: 'Filipino', approxBytes: 30_000_000 },
  { code: 'es', name: 'Spanish', nativeName: 'Español', approxBytes: 30_000_000 },
  { code: 'fr', name: 'French', nativeName: 'Français', approxBytes: 30_000_000 },
  { code: 'de', name: 'German', nativeName: 'Deutsch', approxBytes: 30_000_000 },
  { code: 'pt', name: 'Portuguese', nativeName: 'Português', approxBytes: 30_000_000 },
  { code: 'ru', name: 'Russian', nativeName: 'Русский', approxBytes: 30_000_000 },
];

export const MLKIT_AVG_PACK_BYTES = 30_000_000;

/**
 * Zero-dependency 100% offline script + high-signal lexical language detector.
 * Used on Web/Desktop and as a fallback when Android ML Kit Language ID is unavailable.
 */
export function detectLanguageOffline(text: string, fallback = 'en'): string {
  const sample = text.trim();
  if (!sample) return fallback;

  if (/[\u3040-\u30ff]/.test(sample)) return 'ja';
  if (/[\uac00-\ud7af\u1100-\u11ff]/.test(sample)) return 'ko';
  if (/[\u4e00-\u9fff]/.test(sample)) return 'zh';
  if (/[\u0b80-\u0bff]/.test(sample)) return 'ta';
  if (/[\u0900-\u097f]/.test(sample)) return 'hi';
  if (/[\u0600-\u06ff]/.test(sample)) return 'ar';
  if (/[\u0e00-\u0e7f]/.test(sample)) return 'th';
  if (/[\u0400-\u04ff]/.test(sample)) return 'ru';
  if (/[\u0370-\u03ff]/.test(sample)) return 'el';
  if (/[\u0590-\u05ff]/.test(sample)) return 'he';
  if (/[\u0980-\u09ff]/.test(sample)) return 'bn';
  if (/[\u0c00-\u0c7f]/.test(sample)) return 'te';
  if (/[\u0d00-\u0d7f]/.test(sample)) return 'ml';
  if (/[\u0c80-\u0cff]/.test(sample)) return 'kn';
  if (/[\u0a80-\u0aff]/.test(sample)) return 'gu';
  if (/[\u0a00-\u0a7f]/.test(sample)) return 'pa';
  if (/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/i.test(sample)) return 'vi';

  const words = new Set(
    sample
      .toLowerCase()
      .replace(/[^\p{L}\s]/gu, ' ')
      .split(/\s+/)
      .filter(Boolean),
  );

  const countHits = (markers: string[]) => markers.reduce((acc, w) => acc + (words.has(w) ? 1 : 0), 0);

  const malayHits = countHits([
    'selamat', 'terima', 'kasih', 'tidak', 'adalah', 'dengan', 'untuk', 'saya', 'awak', 'kita', 'boleh', 'perlu', 'apa', 'khabar', 'di', 'mana',
  ]);
  const spanishHits = countHits([
    'hola', 'gracias', 'donde', 'dónde', 'buenos', 'dias', 'días', 'como', 'cómo', 'esta', 'está', 'por', 'favor', 'que', 'qué', 'para',
  ]);
  const frenchHits = countHits([
    'bonjour', 'merci', 'comment', 'vous', 'avec', 'pour', 'est', 'suis', 'nous', 'allez', 'très', 'oui', 'non', 'où',
  ]);
  const germanHits = countHits([
    'hallo', 'danke', 'bitte', 'wie', 'geht', 'und', 'nicht', 'wir', 'sind', 'ich', 'haben', 'können', 'wo',
  ]);
  const englishHits = countHits([
    'hello', 'hi', 'the', 'and', 'you', 'are', 'how', 'can', 'hear', 'listen', 'please', 'thank', 'thanks', 'this', 'that', 'with', 'from', 'where', 'what', 'meeting',
  ]);

  const ranked: Array<{ lang: string; hits: number }> = [
    { lang: 'ms', hits: malayHits },
    { lang: 'es', hits: spanishHits },
    { lang: 'fr', hits: frenchHits },
    { lang: 'de', hits: germanHits },
    { lang: 'en', hits: englishHits },
  ];
  ranked.sort((a, b) => b.hits - a.hits);

  if ((ranked[0]?.hits ?? 0) >= 1) {
    return ranked[0]!.lang;
  }
  return fallback;
}

function baseLang(code: string): string {
  const lower = code.trim().toLowerCase();
  if (lower === 'yue' || lower.startsWith('zh')) return 'zh';
  if (lower === 'fil') return 'tl';
  return lower.split('-')[0] || 'en';
}

interface BrowserTranslatorApi {
  availability?: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<string>;
  create: (opts: { sourceLanguage: string; targetLanguage: string }) => Promise<{
    translate: (text: string) => Promise<string>;
    destroy?: () => void;
  }>;
}

/**
 * Translates spoken text 100% on-device:
 * 1) Android native standalone Google ML Kit Language ID + 59-language Translate.
 * 2) Browser built-in on-device Translator API (Chrome/Edge 138+).
 * 3) Honest zero-network offline passthrough with offline script/language detection.
 */
export async function translateOffline(
  input: OfflineTranslationInput,
): Promise<OfflineTranslationResult> {
  const clean = input.text.trim();
  const target = baseLang(input.targetLang || 'en');
  if (!clean) {
    return {
      detectedLang: input.sourceLang === 'auto' ? (input.fallbackSourceLang ?? 'en') : baseLang(input.sourceLang),
      targetLang: target,
      translatedText: '',
      engine: 'same-language',
    };
  }

  const pretranslatedEn = input.pretranslatedEnglish?.trim() ?? '';
  const androidBridge = getAndroidNativeBridge();

  // If embedded Whisper already produced a 100% offline 99-language -> English translation
  // (when ML Kit's pack wasn't locally cached), return it instantaneously with zero download wait!
  if (pretranslatedEn && target === 'en' && input.sourceLang !== 'en') {
    const resolvedDetected =
      input.sourceLang === 'auto'
        ? detectLanguageOffline(clean, baseLang(input.fallbackSourceLang ?? 'en'))
        : baseLang(input.sourceLang);
    const cachedPacks = getCachedAndroidLanguagePacks();
    if (resolvedDetected !== 'en' && !cachedPacks.includes(resolvedDetected)) {
      return {
        detectedLang: resolvedDetected,
        targetLang: 'en',
        translatedText: pretranslatedEn,
        engine: 'whisper-on-device',
      };
    }
  }

  if (androidBridge?.translateText) {
    const reqId = `tr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const fallbackSrc = baseLang(input.fallbackSourceLang ?? 'en');
    const result = await new Promise<OfflineTranslationResult>((resolve) => {
      let settled = false;
      const onResult = (ev: Event) => {
        const detail = (ev as CustomEvent<{
          reqId?: string;
          detectedLang?: string;
          targetLang?: string;
          translatedText?: string;
          engine?: string;
          error?: string;
        }>).detail;
        if (!detail || detail.reqId !== reqId) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('auritolk-translate-result', onResult);
        const detected = detail.detectedLang || fallbackSrc;
        if (detail.engine === 'same-language') {
          resolve({
            detectedLang: detected,
            targetLang: target,
            translatedText: detail.translatedText || clean,
            engine: 'same-language',
          });
        } else if (detail.engine === 'mlkit-on-device') {
          resolve({
            detectedLang: detected,
            targetLang: target,
            translatedText: detail.translatedText || clean,
            engine: 'mlkit-on-device',
          });
        } else if (pretranslatedEn && target === 'en') {
          resolve({
            detectedLang: detected,
            targetLang: 'en',
            translatedText: pretranslatedEn,
            engine: 'whisper-on-device',
          });
        } else {
          resolve({
            detectedLang: detected,
            targetLang: target,
            translatedText: detail.translatedText || clean,
            engine: 'offline-passthrough',
            needsPack: detail.engine === 'mlkit-pack-needed',
            notice:
              detail.error ||
              'Offline translation pack not downloaded yet. Open Models & Privacy to download it once.',
          });
        }
      };

      window.addEventListener('auritolk-translate-result', onResult);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('auritolk-translate-result', onResult);
        const fallbackDetected =
          input.sourceLang === 'auto'
            ? detectLanguageOffline(clean, fallbackSrc)
            : baseLang(input.sourceLang);
        resolve({
          detectedLang: fallbackDetected,
          targetLang: target,
          translatedText: clean,
          engine: fallbackDetected === target ? 'same-language' : 'offline-passthrough',
          needsPack: fallbackDetected !== target,
          notice:
            fallbackDetected !== target
              ? 'First-time offline translation pack download timed out. Download the language pack in Models & Privacy once while online.'
              : undefined,
        });
      }, 25_000);

      const started = androidBridge.translateText!(
        reqId,
        clean,
        input.sourceLang,
        target,
        fallbackSrc,
      );
      if (!started && !settled) {
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('auritolk-translate-result', onResult);
        resolve({
          detectedLang: fallbackSrc,
          targetLang: target,
          translatedText: clean,
          engine: 'offline-passthrough',
        });
      }
    });
    return result;
  }

  // Non-Android runtime (Desktop / iPhone PWA / Web Browser)
  const detected =
    input.sourceLang === 'auto'
      ? detectLanguageOffline(clean, baseLang(input.fallbackSourceLang ?? 'en'))
      : baseLang(input.sourceLang);

  if (detected === target) {
    return {
      detectedLang: detected,
      targetLang: target,
      translatedText: clean,
      engine: 'same-language',
    };
  }

  // Try Chromium / Edge built-in on-device Translator API when present
  const browserTranslator = (globalThis as unknown as { Translator?: BrowserTranslatorApi }).Translator;
  if (browserTranslator && typeof browserTranslator.create === 'function') {
    try {
      const instance = await browserTranslator.create({
        sourceLanguage: detected,
        targetLanguage: target,
      });
      const translatedText = await instance.translate(clean);
      instance.destroy?.();
      if (translatedText.trim()) {
        return {
          detectedLang: detected,
          targetLang: target,
          translatedText: translatedText.trim(),
          engine: 'browser-translator',
        };
      }
    } catch {
      // Fall through cleanly to honest passthrough
    }
  }

  return {
    detectedLang: detected,
    targetLang: target,
    translatedText: clean,
    engine: 'offline-passthrough',
    needsPack: true,
    notice: `Spoken ${detected.toUpperCase()} captured locally. Cross-language offline translation to ${target.toUpperCase()} runs natively on Android ML Kit or on-device desktop models.`,
  };
}

export function getCachedAndroidLanguagePacks(): string[] {
  const raw = getAndroidNativeBridge()?.listDownloadedLanguagePacks?.();
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export function subscribeAndroidLanguagePacks(
  onPacks: (packs: string[]) => void,
  onPackStatus?: (ev: { langCode: string; status: string; error?: string }) => void,
): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const handlePacks = (ev: Event) => {
    const detail = (ev as CustomEvent<{ packs?: string[] }>).detail;
    if (Array.isArray(detail?.packs)) {
      onPacks(detail.packs);
    }
  };
  const handleStatus = (ev: Event) => {
    const detail = (ev as CustomEvent<{ langCode?: string; status?: string; error?: string }>).detail;
    if (detail?.langCode && detail.status) {
      onPackStatus?.({ langCode: detail.langCode, status: detail.status, error: detail.error });
    }
  };
  window.addEventListener('auritolk-packs-updated', handlePacks);
  window.addEventListener('auritolk-pack-status', handleStatus);
  return () => {
    window.removeEventListener('auritolk-packs-updated', handlePacks);
    window.removeEventListener('auritolk-pack-status', handleStatus);
  };
}
