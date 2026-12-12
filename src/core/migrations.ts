import {
  CURRENT_SCHEMA_VERSION,
  DEFAULT_PRIVACY_SETTINGS,
  type MeetingSession,
  type PrivacySettings,
  type SpeakerChannel,
  type TranscriptSegment,
} from './types';

/**
 * Deterministically migrates decrypted session payloads across app updates
 * so older .vault files always load cleanly without data loss.
 */
export function migrateMeetingSession(raw: unknown): MeetingSession {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Corrupt vault payload: expected meeting object');
  }
  const data = raw as Record<string, unknown>;
  const version = typeof data.schemaVersion === 'number' ? data.schemaVersion : 0;

  const createdAtMs = typeof data.createdAtMs === 'number' ? data.createdAtMs : Date.now();
  const endedAtMs = typeof data.endedAtMs === 'number' ? data.endedAtMs : createdAtMs;
  const segments: TranscriptSegment[] = Array.isArray(data.segments)
    ? data.segments.map((seg, idx): TranscriptSegment => {
        const s = (seg ?? {}) as Record<string, unknown>;
        const speaker: SpeakerChannel =
          s.speaker === 'you' || s.speaker === 'meeting' || s.speaker === 'partner'
            ? s.speaker
            : 'meeting';
        return {
          id: typeof s.id === 'string' ? s.id : `seg-${idx}`,
          timestampMs: typeof s.timestampMs === 'number' ? s.timestampMs : createdAtMs,
          offsetMs: typeof s.offsetMs === 'number' ? s.offsetMs : idx * 4000,
          speaker,
          detectedLanguage: typeof s.detectedLanguage === 'string' ? s.detectedLanguage : 'en',
          originalText: typeof s.originalText === 'string' ? s.originalText : '',
          translatedText: typeof s.translatedText === 'string' ? s.translatedText : '',
          targetLanguage: typeof s.targetLanguage === 'string' ? s.targetLanguage : 'en',
          pinned: Boolean(s.pinned),
        };
      })
    : [];

  const rawSummary = (data.summary ?? {}) as Record<string, unknown>;

  return {
    schemaVersion: Math.max(version, CURRENT_SCHEMA_VERSION),
    id: typeof data.id === 'string' ? data.id : crypto.randomUUID(),
    title: typeof data.title === 'string' && data.title.trim() ? data.title : 'Untitled Session',
    mode: data.mode === 'interpreter' ? 'interpreter' : 'meeting',
    audioMode:
      data.audioMode === 'earbuds-loopback' ||
      data.audioMode === 'device-speaker' ||
      data.audioMode === 'lan-bridge'
        ? data.audioMode
        : 'device-speaker',
    sourceLanguage: typeof data.sourceLanguage === 'string' ? data.sourceLanguage : 'auto',
    targetLanguage: typeof data.targetLanguage === 'string' ? data.targetLanguage : 'en',
    createdAtMs,
    endedAtMs,
    durationMs: typeof data.durationMs === 'number' ? data.durationMs : Math.max(0, endedAtMs - createdAtMs),
    segments,
    summary: {
      style:
        rawSummary.style === 'executive' ||
        rawSummary.style === 'detailed' ||
        rawSummary.style === 'action-items'
          ? rawSummary.style
          : 'executive',
      language: typeof rawSummary.language === 'string' ? rawSummary.language : 'en',
      overview: typeof rawSummary.overview === 'string' ? rawSummary.overview : '',
      keyPoints: Array.isArray(rawSummary.keyPoints)
        ? rawSummary.keyPoints.filter((item): item is string => typeof item === 'string')
        : [],
      decisions: Array.isArray(rawSummary.decisions)
        ? rawSummary.decisions.filter((item): item is string => typeof item === 'string')
        : [],
      actionItems: Array.isArray(rawSummary.actionItems)
        ? rawSummary.actionItems.filter((item): item is string => typeof item === 'string')
        : [],
      followUps: Array.isArray(rawSummary.followUps)
        ? rawSummary.followUps.filter((item): item is string => typeof item === 'string')
        : [],
      generatedAtMs:
        typeof rawSummary.generatedAtMs === 'number' ? rawSummary.generatedAtMs : endedAtMs,
    },
    incognito: Boolean(data.incognito),
  };
}

export function migratePrivacySettings(raw: unknown): PrivacySettings {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PRIVACY_SETTINGS };
  }
  const incoming = raw as Partial<PrivacySettings>;
  return {
    ...DEFAULT_PRIVACY_SETTINGS,
    ...incoming,
    schemaVersion: CURRENT_SCHEMA_VERSION,
  };
}
