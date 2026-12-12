import { useEffect, useState } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Shield, X } from 'lucide-react';
import { isTauriRuntime, toggleNativeFloatingWindow } from '../adapters/desktop-tauri/bridge';

interface FloatingCaptionEvent {
  speaker: string;
  detectedLanguage: string;
  originalText: string;
  translatedText: string;
}

/**
 * Lightweight standalone route rendered inside Tauri's transparent, always-on-top,
 * anti-capture secondary window (`index.html?widget=floating`).
 */
export function FloatingWindowRoute() {
  const [caption, setCaption] = useState<FloatingCaptionEvent | null>(null);

  useEffect(() => {
    if (!isTauriRuntime()) return;
    let cleanup: (() => void) | null = null;
    void listen<FloatingCaptionEvent | null>('auritolk://floating-caption', (event) => {
      setCaption(event.payload);
    }).then((unlisten) => {
      cleanup = unlisten;
    });
    return () => {
      cleanup?.();
    };
  }, []);

  return (
    <div
      data-tauri-drag-region
      style={{
        height: '100dvh',
        width: '100vw',
        background: 'rgba(7, 12, 24, 0.92)',
        border: '1px solid rgba(56, 189, 248, 0.45)',
        borderRadius: 14,
        padding: '10px 14px',
        display: 'flex',
        flexDirection: 'column',
        justifyContent: 'space-between',
        gap: 6,
        userSelect: 'none',
        cursor: 'move',
      }}
    >
      <div className="segment-meta" data-tauri-drag-region>
        <span className="pill-group" data-tauri-drag-region>
          <strong style={{ color: 'var(--accent)', fontSize: '0.78rem' }}>AuriTolk Live</strong>
          <span className="pill pill-ok">
            <Shield size={11} /> Invisible to Screen Share
          </span>
        </span>
        <button
          type="button"
          className="btn btn-sm"
          aria-label="Hide floating subtitles"
          onClick={() => void toggleNativeFloatingWindow(false)}
        >
          <X size={13} />
        </button>
      </div>

      {caption ? (
        <div aria-live="polite">
          <div className="muted" style={{ fontSize: '0.74rem' }}>
            {caption.speaker === 'you' ? 'You' : 'Meeting'} ({caption.detectedLanguage.toUpperCase()}):{' '}
            {caption.originalText}
          </div>
          <div style={{ fontSize: '0.96rem', fontWeight: 650, color: '#f8fafc' }}>
            {caption.translatedText}
          </div>
        </div>
      ) : (
        <div className="muted" style={{ fontSize: '0.82rem' }}>
          Listening offline — drag bar anywhere near your webcam.
        </div>
      )}
    </div>
  );
}
