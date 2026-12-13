import type { MeetingSummary, SummaryStyle, TranscriptSegment } from '../core/types';

const ACTION_HINTS = [
  'will ',
  'need to',
  'action',
  'follow up',
  'send ',
  'share ',
  'confirm ',
  'schedule ',
  'prepare ',
  'review ',
  'by friday',
  'by monday',
  'next week',
  'tomorrow',
];

const DECISION_HINTS = [
  'decided',
  'agreed',
  'approved',
  'confirmed',
  'go with',
  'finalized',
  'target date',
  'launch',
  'ship ',
];

const QUESTION_HINTS = ['?', 'confirm whether', 'open question', 'tbd', 'check if'];

/**
 * Deterministic offline rolling & post-meeting summarizer used immediately in Phase 1
 * (and as a zero-RAM fallback when local LLMs are not loaded).
 * In Phase 2/3, local Qwen 2.5 GGUF/ONNX enriches these sections natively.
 */
export function buildOfflineSummary(
  segments: TranscriptSegment[],
  style: SummaryStyle,
  language: string,
): MeetingSummary {
  if (segments.length === 0) {
    return {
      style,
      language,
      overview: 'No speech captured yet. Start a live session to generate an offline rolling summary.',
      keyPoints: [],
      decisions: [],
      actionItems: [],
      followUps: [],
      generatedAtMs: Date.now(),
    };
  }

  const lines = segments.map((s) => ({
    speaker: s.speaker === 'you' ? 'You' : s.speaker === 'partner' ? 'Guest' : 'Meeting',
    text: (s.translatedText || s.originalText).trim(),
    pinned: s.pinned,
  }));

  const keyPoints: string[] = [];
  const decisions: string[] = [];
  const actionItems: string[] = [];
  const followUps: string[] = [];

  for (const item of lines) {
    if (!item.text) continue;
    const lower = item.text.toLowerCase();
    const formatted = `${item.speaker}: ${item.text}`;

    if (item.pinned || keyPoints.length < (style === 'detailed' ? 8 : 4)) {
      keyPoints.push(item.pinned ? `[Pinned] ${formatted}` : formatted);
    }
    if (DECISION_HINTS.some((hint) => lower.includes(hint))) {
      decisions.push(formatted);
    }
    if (ACTION_HINTS.some((hint) => lower.includes(hint))) {
      actionItems.push(formatted);
    }
    if (QUESTION_HINTS.some((hint) => lower.includes(hint))) {
      followUps.push(formatted);
    }
  }

  const pinnedCount = segments.filter((s) => s.pinned).length;
  const languagesDetected = Array.from(new Set(segments.map((s) => s.detectedLanguage.toUpperCase())));
  const turnLabel = segments.length === 1 ? '1 turn' : `${segments.length} turns`;
  const utteranceLabel = segments.length === 1 ? '1 utterance' : `${segments.length} utterances`;
  const overview =
    style === 'action-items'
      ? `Captured ${turnLabel} across ${languagesDetected.join(', ')} with ${actionItems.length} action item(s) and ${decisions.length} decision(s).`
      : style === 'detailed'
        ? `Multilingual offline session covering ${turnLabel} (${languagesDetected.join(', ')}), ${pinnedCount} pinned highlight(s), ${decisions.length} decision(s), and ${actionItems.length} identified next step(s).`
        : `${utteranceLabel} transcribed (${languagesDetected.join(', ')}). ${decisions[0] ?? keyPoints[0] ?? 'Session captured offline.'}`;

  return {
    style,
    language,
    overview,
    keyPoints: keyPoints.slice(0, style === 'detailed' ? 10 : 5),
    decisions: decisions.slice(0, 5),
    actionItems: actionItems.slice(0, 6),
    followUps: followUps.slice(0, 4),
    generatedAtMs: Date.now(),
  };
}
