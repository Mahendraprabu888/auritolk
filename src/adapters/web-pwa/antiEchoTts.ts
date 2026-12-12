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

export class OfflineWebSpeechTtsAdapter implements TtsAdapter {
  private readonly antiEchoGate: AntiEchoGate;

  constructor(antiEchoGate: AntiEchoGate) {
    this.antiEchoGate = antiEchoGate;
  }

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'speechSynthesis' in window && typeof SpeechSynthesisUtterance !== 'undefined';
  }

  speak(options: TtsSpeakOptions): Promise<void> {
    if (!this.isSupported() || !options.text.trim()) {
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
    if (this.isSupported()) {
      window.speechSynthesis.cancel();
    }
    this.antiEchoGate.forceReset();
  }
}
