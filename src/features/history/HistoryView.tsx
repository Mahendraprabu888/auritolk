import { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Copy,
  Download,
  FileText,
  Printer,
  Search,
  Share2,
  Trash2,
} from 'lucide-react';
import { getAndroidNativeBridge } from '../../adapters/web-pwa/antiEchoTts';
import { getLanguageByCode } from '../../core/languages';
import type { ExportFormat, MeetingSession, PrivacySettings } from '../../core/types';
import {
  copySummaryWithPrivacy,
  exportMeeting,
  shareOrDownloadArtifact,
} from './exporters';

interface HistoryViewProps {
  meetings: MeetingSession[];
  settings: PrivacySettings;
  autoSelectLatestTrigger: number;
  onDeleteMeeting: (id: string) => Promise<void>;
}

const EXPORT_FORMATS: Array<{ format: ExportFormat; label: string }> = [
  { format: 'docx', label: '.docx (Word / Docs)' },
  { format: 'pdf', label: '.pdf (Standard)' },
  { format: 'md', label: '.md (Markdown)' },
  { format: 'txt', label: '.txt (Plain Text)' },
  { format: 'csv', label: '.csv (Excel UTF-8 BOM)' },
  { format: 'srt', label: '.srt (Subtitles)' },
  { format: 'vtt', label: '.vtt (WebVTT)' },
];

export function HistoryView({
  meetings,
  settings,
  autoSelectLatestTrigger,
  onDeleteMeeting,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [pinnedOnly, setPinnedOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(meetings[0]?.id ?? null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<'summary' | 'transcript' | 'pinned'>('summary');
  const [feedback, setFeedback] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return meetings.filter((m) => {
      const hasPinned = m.segments.some((s) => s.pinned);
      if (pinnedOnly && !hasPinned) return false;
      if (!q) return true;
      return (
        m.title.toLowerCase().includes(q) ||
        m.summary.overview.toLowerCase().includes(q) ||
        m.segments.some(
          (s) =>
            s.originalText.toLowerCase().includes(q) ||
            s.translatedText.toLowerCase().includes(q),
        )
      );
    });
  }, [meetings, query, pinnedOnly]);

  useEffect(() => {
    if (autoSelectLatestTrigger > 0 && meetings[0]) {
      setSelectedId(meetings[0].id);
    }
  }, [autoSelectLatestTrigger, meetings]);

  const activeSession = useMemo(() => {
    return filtered.find((m) => m.id === selectedId) ?? filtered[0] ?? null;
  }, [filtered, selectedId]);

  const handlePrintPdf = () => {
    const jobTitle = activeSession ? `AuriTolk - ${activeSession.title}` : 'AuriTolk Summary';
    const handled = getAndroidNativeBridge()?.printCurrentPage?.(jobTitle);
    if (handled) {
      setFeedback('Opened native Android Print / Save as Unicode PDF dialog.');
      return;
    }
    window.print();
  };

  const handleExport = async (format: ExportFormat, preferShare: boolean) => {
    if (!activeSession) return;
    const artifact = exportMeeting(activeSession, format);
    const mode = await shareOrDownloadArtifact(artifact, preferShare);
    setFeedback(
      mode === 'shared'
        ? `Shared ${artifact.filename} via native Share Sheet (temp buffer purged).`
        : `Exported ${artifact.filename} cleanly (Unicode UTF-8 intact).`,
    );
  };

  const handleCopyRichSummary = async () => {
    if (!activeSession) return;
    const res = await copySummaryWithPrivacy(
      activeSession,
      settings.concealedClipboard ? settings.clipboardAutoClearSec : 0,
      () => setFeedback('Clipboard auto-cleared for privacy.'),
    );
    if (res.copied) {
      setFeedback(
        settings.concealedClipboard && settings.clipboardAutoClearSec > 0
          ? `Copied rich summary (concealed mode · auto-clears in ${settings.clipboardAutoClearSec}s).`
          : 'Copied rich summary to clipboard.',
      );
    }
  };

  const handleDelete = async (id: string) => {
    await onDeleteMeeting(id);
    if (selectedId === id) setSelectedId(null);
    setConfirmDeleteId(null);
    setFeedback('Encrypted .vault session cleanly deleted with zero database leftovers.');
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div>
            <h1 className="card-title">
              <FileText size={18} /> Encrypted Session History &amp; Universal Share
            </h1>
            <p className="muted">
              Every session rests encrypted in its own isolated `.vault` entry and exports cleanly to universal non-breaking formats.
            </p>
          </div>
          {feedback && <span className="pill pill-ok">{feedback}</span>}
        </div>

        <div className="control-row">
          <div style={{ position: 'relative', flex: '1 1 240px', display: 'flex', alignItems: 'center' }}>
            <Search size={15} style={{ position: 'absolute', left: 10, color: 'var(--text-muted)' }} />
            <input
              type="search"
              className="input"
              style={{ width: '100%', paddingLeft: 32 }}
              placeholder="Search saved transcripts, translations, summaries offline..."
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </div>
          <button
            type="button"
            className={`btn btn-sm ${pinnedOnly ? 'btn-primary' : ''}`}
            onClick={() => setPinnedOnly((v) => !v)}
          >
            <Bookmark size={14} /> Pinned Only
          </button>
        </div>
      </div>

      <div className="studio-grid">
        <section className="card" aria-label="Saved sessions list">
          <h2 className="card-title">Saved Vault Sessions ({filtered.length})</h2>
          {filtered.length === 0 ? (
            <p className="muted">
              No encrypted sessions saved yet. Record or simulate a session in Live Meeting Studio and click{' '}
              <strong>Stop &amp; Save Vault</strong>.
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {filtered.map((session) => (
                <button
                  key={session.id}
                  type="button"
                  className={`segment-card ${activeSession?.id === session.id ? 'pinned' : ''}`}
                  style={{ cursor: 'pointer', textAlign: 'left', width: '100%' }}
                  onClick={() => setSelectedId(session.id)}
                >
                  <div className="segment-meta">
                    <strong style={{ color: 'var(--text)' }}>{session.title}</strong>
                    <span>{new Date(session.createdAtMs).toLocaleString()}</span>
                  </div>
                  <div className="muted">
                    {session.segments.length === 1 ? '1 turn' : `${session.segments.length} turns`} · Target:{' '}
                    {getLanguageByCode(session.targetLanguage).name} · AES-256-GCM
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="card" aria-label="Session details and export">
          {!activeSession ? (
            <p className="muted">Select a saved session to inspect, share, export, or cleanly delete it.</p>
          ) : (
            <>
              <div className="card-header">
                <div>
                  <h2 className="card-title">{activeSession.title}</h2>
                  <p className="muted">
                    {new Date(activeSession.createdAtMs).toLocaleString()} ·{' '}
                    {activeSession.segments.length === 1
                      ? '1 turn'
                      : `${activeSession.segments.length} turns`}
                  </p>
                </div>
                {confirmDeleteId === activeSession.id ? (
                  <div className="pill-group">
                    <button
                      type="button"
                      className="btn btn-sm btn-danger"
                      onClick={() => void handleDelete(activeSession.id)}
                    >
                      <Trash2 size={14} /> Confirm Permanent Delete
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => setConfirmDeleteId(null)}
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    className="btn btn-sm btn-danger"
                    onClick={() => setConfirmDeleteId(activeSession.id)}
                  >
                    <Trash2 size={14} /> Clean Delete Session
                  </button>
                )}
              </div>

              <div className="pill-group" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'summary'}
                  className={`btn btn-sm ${detailTab === 'summary' ? 'btn-primary' : ''}`}
                  onClick={() => setDetailTab('summary')}
                >
                  Summary
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'transcript'}
                  className={`btn btn-sm ${detailTab === 'transcript' ? 'btn-primary' : ''}`}
                  onClick={() => setDetailTab('transcript')}
                >
                  Bilingual Transcript
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={detailTab === 'pinned'}
                  className={`btn btn-sm ${detailTab === 'pinned' ? 'btn-primary' : ''}`}
                  onClick={() => setDetailTab('pinned')}
                >
                  Pinned ({activeSession.segments.filter((s) => s.pinned).length})
                </button>
              </div>

              {detailTab === 'summary' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                  <p style={{ margin: 0 }}>{activeSession.summary.overview}</p>
                  {activeSession.summary.decisions.length > 0 && (
                    <div>
                      <strong style={{ fontSize: '0.8rem', color: 'var(--success)' }}>DECISIONS</strong>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {activeSession.summary.decisions.map((d, idx) => (
                          <li key={idx}>{d}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                  {activeSession.summary.actionItems.length > 0 && (
                    <div>
                      <strong style={{ fontSize: '0.8rem', color: 'var(--warning)' }}>ACTION ITEMS</strong>
                      <ul style={{ margin: '4px 0 0', paddingLeft: 18 }}>
                        {activeSession.summary.actionItems.map((a, idx) => (
                          <li key={idx}>{a}</li>
                        ))}
                      </ul>
                    </div>
                  )}
                </div>
              )}

              {(detailTab === 'transcript' || detailTab === 'pinned') && (
                <div className="transcript-feed" style={{ maxHeight: 300 }}>
                  {activeSession.segments
                    .filter((s) => (detailTab === 'pinned' ? s.pinned : true))
                    .map((seg) => (
                      <div key={seg.id} className="segment-card">
                        <div className="segment-meta">
                          <strong>
                            {seg.speaker === 'you'
                              ? 'You'
                              : seg.speaker === 'partner'
                                ? 'Partner'
                                : 'Meeting'}
                          </strong>
                          <span>
                            {seg.detectedLanguage.toUpperCase()} -&gt; {seg.targetLanguage.toUpperCase()}
                          </span>
                        </div>
                        <div className="muted">{seg.originalText}</div>
                        <div>{seg.translatedText}</div>
                      </div>
                    ))}
                </div>
              )}

              <div className="segment-card no-print">
                <div className="segment-meta">
                  <strong>Universal Non-Breaking Export &amp; Share</strong>
                  <div className="pill-group">
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleCopyRichSummary()}
                    >
                      <Copy size={13} /> Copy Rich Summary
                    </button>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={handlePrintPdf}
                    >
                      <Printer size={13} /> Print Unicode PDF
                    </button>
                  </div>
                </div>
                <div className="control-row">
                  {EXPORT_FORMATS.map((item) => (
                    <button
                      key={item.format}
                      type="button"
                      className="btn btn-sm"
                      onClick={() => void handleExport(item.format, false)}
                    >
                      <Download size={13} /> {item.label}
                    </button>
                  ))}
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => void handleExport('docx', true)}
                  >
                    <Share2 size={13} /> Native Share (.docx)
                  </button>
                </div>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
