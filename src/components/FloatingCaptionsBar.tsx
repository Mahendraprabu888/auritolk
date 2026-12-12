import { Shield, X } from 'lucide-react';
import type { TranscriptSegment } from '../core/types';

interface FloatingCaptionsBarProps {
  open: boolean;
  antiCaptureEnabled: boolean;
  latestSegment: TranscriptSegment | null;
  onClose: () => void;
}

export function FloatingCaptionsBar({
  open,
  antiCaptureEnabled,
  latestSegment,
  onClose,
}: FloatingCaptionsBarProps) {
  if (!open) return null;

  return (
    <aside className="floating-bar" aria-label="Floating live subtitles widget" aria-live="polite">
      <div className="segment-meta">
        <span className="pill-group">
          <strong style={{ color: 'var(--accent)' }}>AuriTolk Floating Subtitles</strong>
          {antiCaptureEnabled && (
            <span className="pill pill-ok">
              <Shield size={11} /> Hidden from Screen Share
            </span>
          )}
        </span>
        <button type="button" className="btn btn-sm" onClick={onClose} aria-label="Close floating bar">
          <X size={13} />
        </button>
      </div>
      {latestSegment ? (
        <>
          <div className="muted" style={{ fontSize: '0.78rem' }}>
            {latestSegment.speaker === 'you' ? 'You' : 'Meeting'} ({latestSegment.detectedLanguage.toUpperCase()}):{' '}
            {latestSegment.originalText}
          </div>
          <div style={{ fontSize: '0.96rem', fontWeight: 600 }}>{latestSegment.translatedText}</div>
        </>
      ) : (
        <div className="muted">Waiting for live speech... translations will appear here above your call window.</div>
      )}
    </aside>
  );
}
