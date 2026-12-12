import { describe, expect, it, vi } from 'vitest';
import { parseQuickActionRoute } from '../adapters/platform';
import { AntiEchoGate } from '../adapters/web-pwa/antiEchoTts';
import {
  createEphemeralBridgeSession,
  isBridgeTokenValid,
} from '../adapters/web-pwa/bridgeCrypto';
import { migrateMeetingSession } from './migrations';
import { buildOfflineSummary } from './summarizer';
import { CURRENT_SCHEMA_VERSION } from './types';

describe('Core AuriTolk Engine Invariants', () => {
  it('AntiEchoGate mutes mic during TTS playback and holds 200 ms tail guard', () => {
    vi.useFakeTimers();
    const gate = new AntiEchoGate(200);
    const states: boolean[] = [];
    gate.subscribe((m) => states.push(m));

    expect(gate.isMicMuted()).toBe(false);
    gate.engageForPlayback();
    expect(gate.isMicMuted()).toBe(true);

    gate.releaseAfterTail();
    vi.advanceTimersByTime(150);
    expect(gate.isMicMuted()).toBe(true);

    vi.advanceTimersByTime(60);
    expect(gate.isMicMuted()).toBe(false);
    expect(states).toEqual([true, false]);
    vi.useRealTimers();
  });

  it('creates ephemeral 60s LAN bridge sessions with 6-digit SAS and expiry checks', async () => {
    const session = await createEphemeralBridgeSession('companion-viewer', 'ws://192.168.1.9:8765/bridge', 60_000);
    expect(session.sasCode).toMatch(/^\d{6}$/);
    expect(session.e2eCipher).toBe('X25519+AES-256-GCM');
    expect(isBridgeTokenValid(session, Date.now())).toBe(true);
    expect(isBridgeTokenValid(session, session.expiresAtMs + 1)).toBe(false);
  });

  it('routes Widget & iPhone Shortcut deep links accurately', () => {
    expect(parseQuickActionRoute('?quick=meeting')).toEqual({ tab: 'meeting', autoStart: true });
    expect(parseQuickActionRoute('?quick=interpreter')).toEqual({ tab: 'interpreter', autoStart: true });
    expect(parseQuickActionRoute('?quick=bridge')).toEqual({ tab: 'bridge', openScanner: true });
    expect(parseQuickActionRoute('?quick=latest')).toEqual({ tab: 'history', openLatest: true });
    expect(parseQuickActionRoute('')).toBeNull();
  });

  it('migrates legacy v0 session payloads forward without data loss', () => {
    const migrated = migrateMeetingSession({
      id: 'legacy-1',
      title: 'Old Sync',
      segments: [{ originalText: 'Hello', translatedText: 'Bonjour' }],
    });
    expect(migrated.schemaVersion).toBe(CURRENT_SCHEMA_VERSION);
    expect(migrated.title).toBe('Old Sync');
    expect(migrated.segments[0]?.translatedText).toBe('Bonjour');
  });

  it('extracts decisions, action items, and pinned highlights in offline summary', () => {
    const summary = buildOfflineSummary(
      [
        {
          id: '1',
          timestampMs: 1,
          offsetMs: 0,
          speaker: 'meeting',
          detectedLanguage: 'ja',
          originalText: '合意しました',
          translatedText: 'We agreed and confirmed the Q4 launch target date.',
          targetLanguage: 'en',
          pinned: true,
        },
        {
          id: '2',
          timestampMs: 2,
          offsetMs: 4000,
          speaker: 'you',
          detectedLanguage: 'en',
          originalText: 'I will share the security report by Friday?',
          translatedText: 'I will share the security report by Friday?',
          targetLanguage: 'en',
          pinned: false,
        },
      ],
      'executive',
      'en',
    );
    expect(summary.decisions.length).toBeGreaterThan(0);
    expect(summary.actionItems.length).toBeGreaterThan(0);
    expect(summary.followUps.length).toBeGreaterThan(0);
    expect(summary.keyPoints[0]).toContain('[Pinned]');
  });
});
