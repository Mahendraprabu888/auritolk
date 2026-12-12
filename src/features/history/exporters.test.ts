import { describe, expect, it } from 'vitest';
import { CURRENT_SCHEMA_VERSION, type MeetingSession } from '../../core/types';
import { exportMeeting } from './exporters';

const MULTILINGUAL_SESSION: MeetingSession = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  id: 'multi-1',
  title: 'APAC Release & Safety Sync',
  mode: 'meeting',
  audioMode: 'earbuds-loopback',
  sourceLanguage: 'auto',
  targetLanguage: 'en',
  createdAtMs: 1_700_000_000_000,
  endedAtMs: 1_700_000_060_000,
  durationMs: 60_000,
  segments: [
    {
      id: 's1',
      timestampMs: 1_700_000_005_000,
      offsetMs: 5_000,
      speaker: 'meeting',
      detectedLanguage: 'ja',
      originalText: '来週の火曜日にリリースします <v1.0 & QA>',
      translatedText: 'We will release next Tuesday <v1.0 & QA>.',
      targetLanguage: 'en',
      pinned: true,
    },
    {
      id: 's2',
      timestampMs: 1_700_000_015_000,
      offsetMs: 15_000,
      speaker: 'you',
      detectedLanguage: 'ta',
      originalText: 'பாதுகாப்பு சோதனை முடிந்தது, 会议总结 جاهز',
      translatedText: 'Security audit passed, summary ready.',
      targetLanguage: 'en',
      pinned: false,
    },
  ],
  summary: {
    style: 'executive',
    language: 'en',
    overview: 'Release scheduled for next Tuesday after security audit signoff.',
    keyPoints: ['Tuesday release confirmed'],
    decisions: ['Release approved'],
    actionItems: ['Publish signed v1.0 installer'],
    followUps: [],
    generatedAtMs: 1_700_000_060_000,
  },
  incognito: false,
};

describe('Universal Non-Breaking Exporters', () => {
  it('exports CSV with explicit UTF-8 BOM for Windows Excel multilingual fidelity', () => {
    const artifact = exportMeeting(MULTILINGUAL_SESSION, 'csv');
    expect(artifact.filename.endsWith('.csv')).toBe(true);
    // Exact UTF-8 BOM bytes: EF BB BF
    expect(artifact.bytes[0]).toBe(0xef);
    expect(artifact.bytes[1]).toBe(0xbb);
    expect(artifact.bytes[2]).toBe(0xbf);

    const decoded = new TextDecoder().decode(artifact.bytes);
    expect(decoded).toContain('来週の火曜日にリリースします');
    expect(decoded).toContain('பாதுகாப்பு சோதனை');
    expect(decoded).toContain('会议总结');
    expect(decoded).toContain('جاهز');
  });

  it('exports valid UTF-8 OOXML .docx ZIP with XML-escaped multilingual text', () => {
    const artifact = exportMeeting(MULTILINGUAL_SESSION, 'docx');
    expect(artifact.filename.endsWith('.docx')).toBe(true);
    // ZIP Local File Header magic signature: PK\x03\x04
    expect(artifact.bytes[0]).toBe(0x50);
    expect(artifact.bytes[1]).toBe(0x4b);
    expect(artifact.bytes[2]).toBe(0x03);
    expect(artifact.bytes[3]).toBe(0x04);

    const rawUtf8 = new TextDecoder().decode(artifact.bytes);
    expect(rawUtf8).toContain('[Content_Types].xml');
    expect(rawUtf8).toContain('word/document.xml');
    expect(rawUtf8).toContain('&lt;v1.0 &amp; QA&gt;');
    expect(rawUtf8).toContain('பாதுகாப்பு சோதனை');
  });

  it('exports valid cross-referenced PDF 1.4 binary', () => {
    const artifact = exportMeeting(MULTILINGUAL_SESSION, 'pdf');
    expect(artifact.filename.endsWith('.pdf')).toBe(true);
    const raw = new TextDecoder().decode(artifact.bytes);
    expect(raw.startsWith('%PDF-1.4\n')).toBe(true);
    expect(raw).toContain('\nxref\n');
    expect(raw.trimEnd().endsWith('%%EOF')).toBe(true);
  });

  it('exports Markdown, Plain Text, SRT, and WebVTT cleanly', () => {
    const md = new TextDecoder().decode(exportMeeting(MULTILINGUAL_SESSION, 'md').bytes);
    expect(md).toContain('# APAC Release & Safety Sync');
    expect(md).toContain('## Bilingual Transcript');

    const txt = new TextDecoder().decode(exportMeeting(MULTILINGUAL_SESSION, 'txt').bytes);
    expect(txt).toContain('--- TRANSCRIPT ---');

    const srt = new TextDecoder().decode(exportMeeting(MULTILINGUAL_SESSION, 'srt').bytes);
    expect(srt).toContain('00:00:05,000 --> ');

    const vtt = new TextDecoder().decode(exportMeeting(MULTILINGUAL_SESSION, 'vtt').bytes);
    expect(vtt.startsWith('WEBVTT')).toBe(true);
    expect(vtt).toContain('00:00:05.000 --> ');
  });
});
