import { getAndroidNativeBridge } from './antiEchoTts';

export interface OcrTextBlock {
  text: string;
  lang?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

export interface OcrRecognitionResult {
  text: string;
  script: string;
  blocks: OcrTextBlock[];
  engine: 'mlkit-ocr-offline' | 'browser-text-detector' | 'unavailable';
  error?: string;
}

interface BrowserTextDetector {
  detect: (source: ImageBitmap | HTMLImageElement) => Promise<Array<{ rawValue?: string }>>;
}

/**
 * 100% offline image text extraction for Camera Translation (signs, menus, documents):
 * 1) Android native APK: standalone Google ML Kit Text Recognition v2 (16.0.1) across
 *    Latin, Chinese, Japanese, Korean, and Devanagari (Hindi) scripts.
 * 2) Browser fallback: experimental Chromium TextDetector API if enabled, otherwise honest notice.
 */
export async function recognizeImageOffline(
  base64Jpeg: string,
  scriptHint = 'auto',
): Promise<OcrRecognitionResult> {
  const androidBridge = getAndroidNativeBridge();
  if (androidBridge?.recognizeImageText) {
    const reqId = `ocr-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    return new Promise<OcrRecognitionResult>((resolve) => {
      let settled = false;
      const onResult = (ev: Event) => {
        const detail = (
          ev as CustomEvent<{
            reqId?: string;
            text?: string;
            script?: string;
            blocks?: OcrTextBlock[];
            error?: string;
          }>
        ).detail;
        if (!detail || detail.reqId !== reqId) return;
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('auritolk-ocr-result', onResult);
        resolve({
          text: detail.text?.trim() ?? '',
          script: detail.script ?? 'latin',
          blocks: Array.isArray(detail.blocks) ? detail.blocks : [],
          engine: 'mlkit-ocr-offline',
          error: detail.error || undefined,
        });
      };

      window.addEventListener('auritolk-ocr-result', onResult);
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        window.removeEventListener('auritolk-ocr-result', onResult);
        resolve({
          text: '',
          script: 'latin',
          blocks: [],
          engine: 'mlkit-ocr-offline',
          error: 'Offline OCR timed out — hold steady with good lighting and tap Scan again.',
        });
      }, 20_000);

      const started = androidBridge.recognizeImageText!(reqId, base64Jpeg, scriptHint);
      if (!started && !settled) {
        settled = true;
        clearTimeout(timer);
        window.removeEventListener('auritolk-ocr-result', onResult);
        resolve({
          text: '',
          script: 'latin',
          blocks: [],
          engine: 'unavailable',
          error: 'Native Android offline OCR engine is not ready.',
        });
      }
    });
  }

  // Optional experimental Chromium Shape Detection API (TextDetector) on Desktop/Web
  const DetectorCtor = (
    globalThis as unknown as { TextDetector?: new () => BrowserTextDetector }
  ).TextDetector;
  if (DetectorCtor && typeof Image !== 'undefined') {
    try {
      const img = new Image();
      img.src = base64Jpeg.startsWith('data:') ? base64Jpeg : `data:image/jpeg;base64,${base64Jpeg}`;
      await new Promise<void>((res, rej) => {
        img.onload = () => res();
        img.onerror = () => rej(new Error('Image load failed'));
      });
      const detector = new DetectorCtor();
      const detected = await detector.detect(img);
      const blocks: OcrTextBlock[] = detected
        .map((d) => (d.rawValue ?? '').trim())
        .filter(Boolean)
        .map((text) => ({ text }));
      if (blocks.length > 0) {
        return {
          text: blocks.map((b) => b.text).join('\n'),
          script: 'latin',
          blocks,
          engine: 'browser-text-detector',
        };
      }
    } catch {
      // Fall through cleanly
    }
  }

  return {
    text: '',
    script: 'latin',
    blocks: [],
    engine: 'unavailable',
    error:
      'On-device 5-script Camera OCR runs natively inside the Android APK. On desktop/browser, paste or type text from your image in the editable box below to translate offline.',
  };
}
