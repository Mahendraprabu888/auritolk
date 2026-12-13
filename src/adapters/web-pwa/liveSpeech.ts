import { getLanguageByCode } from '../../core/languages';
import { getAndroidNativeBridge, type AntiEchoGate } from './antiEchoTts';
import { LiveAudioMonitor } from './audioMonitor';

export type SpeechEngineKind = 'android-native' | 'web-speech' | 'audio-only';

export interface LiveSpeechCallbacks {
  onPartial?: (text: string) => void;
  onFinal: (text: string) => void;
  onLevel?: (level: number) => void;
  onError?: (message: string, code?: string) => void;
  onStateChange?: (state: 'idle' | 'listening') => void;
}

export interface LiveSpeechStartOptions {
  languageCode: string;
  continuous: boolean;
  preferOffline?: boolean;
  antiEchoGate?: AntiEchoGate;
}

export interface LiveSpeechStartResult {
  ok: boolean;
  engine: SpeechEngineKind;
  error?: string;
}

interface BrowserSpeechRecognitionAlternative {
  transcript: string;
}

interface BrowserSpeechRecognitionResult {
  isFinal: boolean;
  0?: BrowserSpeechRecognitionAlternative;
}

interface BrowserSpeechRecognitionEvent {
  resultIndex: number;
  results: ArrayLike<BrowserSpeechRecognitionResult>;
}

interface BrowserSpeechRecognitionErrorEvent {
  error: string;
}

interface BrowserSpeechRecognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onstart: (() => void) | null;
  onresult: ((ev: BrowserSpeechRecognitionEvent) => void) | null;
  onerror: ((ev: BrowserSpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type BrowserSpeechRecognitionCtor = new () => BrowserSpeechRecognition;

function getWebSpeechRecognitionCtor(): BrowserSpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: BrowserSpeechRecognitionCtor;
    webkitSpeechRecognition?: BrowserSpeechRecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/**
 * Cross-platform live speech capture controller:
 * - Android native APK: uses Kotlin Android SpeechRecognizer via `__AURITOLK_ANDROID__`
 *   (single conflict-free mic stream providing live RMS bar + partial & final transcripts).
 * - macOS / Windows / iPhone Safari PWA: uses Web Speech API + LiveAudioMonitor RMS bar
 *   with automatic Anti-Echo gating and continuous auto-restart.
 * - Fallback: LiveAudioMonitor audio-only level bar with an honest notice.
 */
export class LiveSpeechController {
  private active = false;
  private engine: SpeechEngineKind = 'audio-only';
  private continuous = false;
  private webRec: BrowserSpeechRecognition | null = null;
  private restartTimer: ReturnType<typeof setTimeout> | null = null;
  private audioMonitor: LiveAudioMonitor | null = null;
  private antiEchoUnsub: (() => void) | null = null;
  private androidCleanups: Array<() => void> = [];
  private callbacks: LiveSpeechCallbacks | null = null;
  private lastLangBcp47 = 'en-US';
  private pausedForAntiEcho = false;

  isActive(): boolean {
    return this.active;
  }

  getEngine(): SpeechEngineKind {
    return this.engine;
  }

  async start(
    options: LiveSpeechStartOptions,
    callbacks: LiveSpeechCallbacks,
  ): Promise<LiveSpeechStartResult> {
    this.stop();
    this.callbacks = callbacks;
    this.continuous = options.continuous;
    this.lastLangBcp47 =
      options.languageCode === 'auto' ? 'auto' : getLanguageByCode(options.languageCode).bcp47;

    const androidBridge = getAndroidNativeBridge();
    if (androidBridge?.startSpeechRecognition) {
      this.engine = 'android-native';
      this.active = true;
      this.attachAndroidListeners(options.antiEchoGate);
      const started = androidBridge.startSpeechRecognition(
        this.lastLangBcp47,
        options.continuous,
        options.preferOffline ?? true,
      );
      if (started) {
        callbacks.onStateChange?.('listening');
        return { ok: true, engine: 'android-native' };
      }
      this.stop();
    }

    const WebSpeechCtor = getWebSpeechRecognitionCtor();
    if (WebSpeechCtor) {
      this.engine = 'web-speech';
      this.active = true;

      // Run RMS meter alongside Web Speech API if mic access is available
      this.audioMonitor = new LiveAudioMonitor();
      void this.audioMonitor.startMicMonitor((lvl) => {
        if (options.antiEchoGate?.isMicMuted()) {
          callbacks.onLevel?.(0);
        } else {
          callbacks.onLevel?.(lvl);
        }
      });

      if (options.antiEchoGate) {
        this.antiEchoUnsub = options.antiEchoGate.subscribe((muted) => {
          this.pausedForAntiEcho = muted;
          if (muted) {
            callbacks.onLevel?.(0);
            try {
              this.webRec?.abort();
            } catch {
              // Ignore
            }
          } else if (this.active && this.continuous) {
            this.scheduleWebRestart(WebSpeechCtor, 180);
          }
        });
      }

      const started = this.launchWebSpeech(WebSpeechCtor);
      if (started) {
        return { ok: true, engine: 'web-speech' };
      }
      this.stop();
    }

    // Fallback: LiveAudioMonitor-only level check (e.g., browser without SpeechRecognition)
    this.engine = 'audio-only';
    this.audioMonitor = new LiveAudioMonitor();
    const res = await this.audioMonitor.startMicMonitor((lvl) => {
      if (options.antiEchoGate?.isMicMuted()) {
        callbacks.onLevel?.(0);
      } else {
        callbacks.onLevel?.(lvl);
      }
    });
    if (!res.ok) {
      return { ok: false, engine: 'audio-only', error: res.error };
    }
    this.active = true;
    callbacks.onStateChange?.('listening');
    return {
      ok: true,
      engine: 'audio-only',
      error:
        'Live microphone is active, but this browser engine does not expose built-in Speech Recognition. Use Android/Safari/Chrome or manual utterance input below.',
    };
  }

  private attachAndroidListeners(antiEchoGate?: AntiEchoGate): void {
    const onPartial = (ev: Event) => {
      if (!this.active || antiEchoGate?.isMicMuted()) return;
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      if (detail?.text) {
        this.callbacks?.onPartial?.(detail.text);
      }
    };
    const onFinal = (ev: Event) => {
      if (!this.active) return;
      const detail = (ev as CustomEvent<{ text?: string }>).detail;
      this.callbacks?.onPartial?.('');
      if (detail?.text) {
        this.callbacks?.onFinal(detail.text);
      }
    };
    const onRms = (ev: Event) => {
      if (!this.active) return;
      const detail = (ev as CustomEvent<{ level?: number }>).detail;
      const lvl = antiEchoGate?.isMicMuted() ? 0 : Number(detail?.level ?? 0);
      this.callbacks?.onLevel?.(Number.isFinite(lvl) ? Math.min(1, Math.max(0, lvl)) : 0);
    };
    const onError = (ev: Event) => {
      if (!this.active) return;
      const detail = (ev as CustomEvent<{ code?: string; message?: string }>).detail;
      this.callbacks?.onPartial?.('');
      this.callbacks?.onLevel?.(0);
      this.callbacks?.onError?.(
        detail?.message || 'Speech recognition paused.',
        detail?.code,
      );
    };
    const onState = (ev: Event) => {
      const detail = (ev as CustomEvent<{ state?: string }>).detail;
      if (detail?.state === 'idle') {
        this.active = false;
        this.callbacks?.onLevel?.(0);
        this.callbacks?.onStateChange?.('idle');
      } else if (detail?.state === 'listening') {
        this.callbacks?.onStateChange?.('listening');
      }
    };

    const entries: Array<[string, EventListener]> = [
      ['auritolk-stt-partial', onPartial],
      ['auritolk-stt-final', onFinal],
      ['auritolk-stt-rms', onRms],
      ['auritolk-stt-error', onError],
      ['auritolk-stt-state', onState],
    ];
    for (const [name, fn] of entries) {
      window.addEventListener(name, fn);
      this.androidCleanups.push(() => window.removeEventListener(name, fn));
    }
  }

  private launchWebSpeech(Ctor: BrowserSpeechRecognitionCtor): boolean {
    if (!this.active || this.pausedForAntiEcho) return false;
    try {
      const rec = new Ctor();
      rec.continuous = this.continuous;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      rec.lang =
        this.lastLangBcp47 === 'auto'
          ? (typeof navigator !== 'undefined' && navigator.language ? navigator.language : 'en-US')
          : this.lastLangBcp47;

      rec.onstart = () => {
        this.callbacks?.onStateChange?.('listening');
      };

      rec.onresult = (ev) => {
        if (!this.active || this.pausedForAntiEcho) return;
        let interim = '';
        for (let i = ev.resultIndex; i < ev.results.length; i += 1) {
          const item = ev.results[i];
          const text = item?.[0]?.transcript?.trim() ?? '';
          if (!text) continue;
          if (item?.isFinal) {
            this.callbacks?.onPartial?.('');
            this.callbacks?.onFinal(text);
          } else {
            interim = interim ? `${interim} ${text}` : text;
          }
        }
        if (interim) {
          this.callbacks?.onPartial?.(interim);
        }
      };

      rec.onerror = (ev) => {
        if (!this.active) return;
        if (ev.error === 'no-speech' || ev.error === 'aborted') {
          if (this.continuous && !this.pausedForAntiEcho) {
            this.scheduleWebRestart(Ctor, 300);
          } else if (!this.continuous && ev.error === 'no-speech') {
            this.callbacks?.onError?.('No speech detected — tap again and speak clearly.', 'no-speech');
          }
          return;
        }
        if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
          this.stop();
          this.callbacks?.onError?.(
            'Microphone or Speech permission was denied. Enable Microphone in OS/Browser Settings.',
            'permission-denied',
          );
          return;
        }
        this.callbacks?.onError?.(`Speech recognition error (${ev.error}).`, ev.error);
      };

      rec.onend = () => {
        if (!this.active) return;
        if (this.continuous) {
          if (!this.pausedForAntiEcho) {
            this.scheduleWebRestart(Ctor, 250);
          }
        } else {
          this.stop();
        }
      };

      this.webRec = rec;
      rec.start();
      return true;
    } catch {
      return false;
    }
  }

  private scheduleWebRestart(Ctor: BrowserSpeechRecognitionCtor, delayMs: number): void {
    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
    }
    this.restartTimer = setTimeout(() => {
      this.restartTimer = null;
      if (this.active && !this.pausedForAntiEcho) {
        this.launchWebSpeech(Ctor);
      }
    }, delayMs);
  }

  stop(): void {
    const wasActive = this.active;
    this.active = false;
    this.pausedForAntiEcho = false;

    if (this.restartTimer !== null) {
      clearTimeout(this.restartTimer);
      this.restartTimer = null;
    }

    if (this.engine === 'android-native') {
      getAndroidNativeBridge()?.stopSpeechRecognition?.();
    }
    for (const cleanup of this.androidCleanups) {
      cleanup();
    }
    this.androidCleanups = [];

    if (this.antiEchoUnsub) {
      this.antiEchoUnsub();
      this.antiEchoUnsub = null;
    }

    if (this.webRec) {
      try {
        this.webRec.onend = null;
        this.webRec.onerror = null;
        this.webRec.onresult = null;
        this.webRec.abort();
      } catch {
        // Ignore teardown errors
      }
      this.webRec = null;
    }

    if (this.audioMonitor) {
      this.audioMonitor.stopMicMonitor();
      this.audioMonitor = null;
    }

    if (wasActive) {
      this.callbacks?.onPartial?.('');
      this.callbacks?.onLevel?.(0);
      this.callbacks?.onStateChange?.('idle');
    }
  }
}
