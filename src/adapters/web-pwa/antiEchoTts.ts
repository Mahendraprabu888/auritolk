import { getLanguageByCode } from '../../core/languages';
import type { TtsAdapter, TtsSpeakOptions } from '../types';

/**
 * Prevents acoustic feedback loops during Public Voice-to-Voice Interpreter mode
 * by gating microphone capture while translated TTS plays out of the device speaker
 * and holding a brief tail guard (~200 ms) so room echo decays before unmuting.
 */
export class AntiEchoGate {
  private muted = false;
  private tailTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly tailGuardMs: number;
  private readonly listeners = new Set<(muted: boolean) => void>();

  constructor(tailGuardMs = 200) {
    this.tailGuardMs = tailGuardMs;
  }

  isMicMuted(): boolean {
    return this.muted;
  }

  subscribe(listener: (muted: boolean) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) {
      listener(this.muted);
    }
  }

  engageForPlayback(): void {
    if (this.tailTimer !== null) {
      clearTimeout(this.tailTimer);
      this.tailTimer = null;
    }
    if (!this.muted) {
      this.muted = true;
      this.emit();
    }
  }

  releaseAfterTail(): void {
    if (this.tailTimer !== null) {
      clearTimeout(this.tailTimer);
    }
    if (this.tailGuardMs <= 0) {
      this.muted = false;
      this.emit();
      return;
    }
    this.tailTimer = setTimeout(() => {
      this.tailTimer = null;
      this.muted = false;
      this.emit();
    }, this.tailGuardMs);
  }

  forceReset(): void {
    if (this.tailTimer !== null) {
      clearTimeout(this.tailTimer);
      this.tailTimer = null;
    }
    this.muted = false;
    this.emit();
  }
}

export interface AndroidAudioRouteStatus {
  requestedRoute: 'auto-private' | 'earpiece' | 'headphones' | 'speaker';
  activeRoute: 'earpiece' | 'headphones' | 'speaker';
  headphonesConnected: boolean;
}

export interface AndroidBufferedBgTurn {
  id: string;
  timestampMs: number;
  mode: string;
  side: 'you' | 'partner';
  sourceLang: string;
  targetLang: string;
  original: string;
  translated: string;
}

export interface AndroidNativeBridge {
  setSpeechTargetLanguage?: (targetLang: string) => void;
  getSpeechEngineInfo?: () => string;
  setLiveSessionConfig?: (
    mode: string,
    userLang: string,
    partnerLang: string,
    ttsRate: number,
    speakAloud: boolean,
  ) => void;
  setAudioOutputRoute?: (route: string) => string;
  getAudioOutputStatus?: () => string;
  startBackgroundAudioService?: () => boolean;
  stopBackgroundAudioService?: () => boolean;
  isBackgroundAudioServiceRunning?: () => boolean;
  consumeBufferedBackgroundTurns?: () => string;
  hasCameraPermission?: () => boolean;
  requestCameraPermission?: () => boolean;
  recognizeImageText?: (reqId: string, base64Image: string, scriptHint: string) => boolean;
  startSpeechRecognition?: (
    sessionId: string,
    langBcp47: string,
    continuous: boolean,
    preferOffline: boolean,
  ) => boolean;
  finishSpeechRecognition?: (sessionId: string) => void;
  stopSpeechRecognition?: (sessionId: string) => void;
  translateText?: (
    reqId: string,
    text: string,
    sourceLang: string,
    targetLang: string,
    fallbackSourceLang: string,
  ) => boolean;
  listDownloadedLanguagePacks?: () => string;
  downloadLanguagePack?: (langCode: string) => boolean;
  deleteLanguagePack?: (langCode: string) => boolean;
  wipeLanguagePacks?: () => boolean;
  speak?: (text: string, bcp47: string, rate: number) => boolean;
  stopTts?: () => void;
  setAntiCapture?: (enabled: boolean) => void;
  copyConcealed?: (label: string, text: string) => boolean;
  printCurrentPage?: (jobName: string) => boolean;
  shareOrSaveFile?: (filename: string, mimeType: string, base64Data: string) => boolean;
  consumePendingQuickAction?: () => string;
}

export function getAndroidNativeBridge(): AndroidNativeBridge | null {
  if (typeof window === 'undefined') return null;
  const bridge = (window as unknown as { __AURITOLK_ANDROID__?: AndroidNativeBridge }).__AURITOLK_ANDROID__;
  return bridge ?? null;
}

export class OfflineWebSpeechTtsAdapter implements TtsAdapter {
  private readonly antiEchoGate: AntiEchoGate;

  constructor(antiEchoGate: AntiEchoGate) {
    this.antiEchoGate = antiEchoGate;
  }

  isSupported(): boolean {
    if (getAndroidNativeBridge()?.speak) return true;
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  }

  speak(options: TtsSpeakOptions): Promise<void> {
    if (!options.text.trim()) {
      return Promise.resolve();
    }

    const androidBridge = getAndroidNativeBridge();
    if (androidBridge?.speak) {
      const lang = getLanguageByCode(options.languageCode);
      const rate = Math.min(1.5, Math.max(0.7, options.rate ?? 1.0));
      this.antiEchoGate.engageForPlayback();
      options.onStart?.();
      const spoken = androidBridge.speak(options.text, lang.bcp47, rate);
      if (spoken) {
        const fallbackMs = Math.min(10000, Math.max(1200, Math.round((options.text.length * 75) / rate)));
        return new Promise((resolve) => {
          let settled = false;
          const finish = () => {
            if (settled) return;
            settled = true;
            window.removeEventListener('auritolk-tts-done', onTtsDone);
            clearTimeout(timer);
            this.antiEchoGate.releaseAfterTail();
            options.onEnd?.();
            resolve();
          };
          const onTtsDone = () => finish();
          window.addEventListener('auritolk-tts-done', onTtsDone, { once: true });
          const timer = setTimeout(finish, fallbackMs);
        });
      }
      this.antiEchoGate.releaseAfterTail();
      options.onEnd?.();
    }

    if (typeof window === 'undefined' || !('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      window.speechSynthesis.cancel();
      const lang = getLanguageByCode(options.languageCode);
      const utterance = new SpeechSynthesisUtterance(options.text);
      utterance.lang = lang.bcp47;
      utterance.rate = Math.min(1.5, Math.max(0.7, options.rate ?? 1.0));

      const voices = window.speechSynthesis.getVoices();
      const localVoice =
        voices.find((v) => v.localService && v.lang.toLowerCase().startsWith(lang.code.toLowerCase())) ??
        voices.find((v) => v.lang.toLowerCase().startsWith(lang.code.toLowerCase()));
      if (localVoice) {
        utterance.voice = localVoice;
      }

      const finish = () => {
        this.antiEchoGate.releaseAfterTail();
        options.onEnd?.();
        resolve();
      };

      utterance.onstart = () => {
        this.antiEchoGate.engageForPlayback();
        options.onStart?.();
      };
      utterance.onend = finish;
      utterance.onerror = finish;

      this.antiEchoGate.engageForPlayback();
      window.speechSynthesis.speak(utterance);
    });
  }

  stop(): void {
    getAndroidNativeBridge()?.stopTts?.();
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    this.antiEchoGate.forceReset();
  }
}
