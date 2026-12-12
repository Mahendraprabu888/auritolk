import { describe, expect, it } from 'vitest';
import {
  EncryptedWebVault,
  hashPin,
  verifyPin,
  type KeyValueBackend,
} from './vault';
import { assertSafeModelFormat, OFFLINE_MODEL_CATALOG } from '../../core/modelsCatalog';
import { CURRENT_SCHEMA_VERSION, type MeetingSession } from '../../core/types';

class InMemoryBackend implements KeyValueBackend {
  readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
  keys(): string[] {
    return Array.from(this.store.keys());
  }
}

function makeSampleSession(overrides?: Partial<MeetingSession>): MeetingSession {
  return {
    schemaVersion: CURRENT_SCHEMA_VERSION,
    id: 'session-123',
    title: 'Confidential Strategy Sync',
    mode: 'meeting',
    audioMode: 'earbuds-loopback',
    sourceLanguage: 'auto',
    targetLanguage: 'en',
    createdAtMs: 1_700_000_000_000,
    endedAtMs: 1_700_000_120_000,
    durationMs: 120_000,
    segments: [
      {
        id: 'seg-1',
        timestampMs: 1_700_000_010_000,
        offsetMs: 10_000,
        speaker: 'meeting',
        detectedLanguage: 'ja',
        originalText: '秘密のプロジェクト名はオリオンです。',
        translatedText: 'The secret project codename is Orion.',
        targetLanguage: 'en',
        pinned: true,
      },
    ],
    summary: {
      style: 'executive',
      language: 'en',
      overview: 'Confirmed codename Orion.',
      keyPoints: ['Codename Orion confirmed'],
      decisions: ['Approved Orion'],
      actionItems: ['Share offline brief'],
      followUps: [],
      generatedAtMs: 1_700_000_120_000,
    },
    incognito: false,
    ...overrides,
  };
}

describe('EncryptedWebVault & Zero-Leftover Security', () => {
  it('encrypts sessions with AES-256-GCM so plaintext never appears in storage', async () => {
    const backend = new InMemoryBackend();
    const vault = new EncryptedWebVault(backend);
    const session = makeSampleSession();

    await vault.saveMeeting(session);

    const rawStoredValues = Array.from(backend.store.values()).join('\n');
    expect(rawStoredValues).not.toContain('Orion');
    expect(rawStoredValues).not.toContain('Confidential Strategy Sync');
    expect(rawStoredValues).toContain('"alg":"AES-GCM"');

    const loaded = await vault.getMeeting(session.id);
    expect(loaded?.title).toBe('Confidential Strategy Sync');
    expect(loaded?.segments[0]?.translatedText).toBe('The secret project codename is Orion.');
  });

  it('never writes Incognito sessions to storage', async () => {
    const backend = new InMemoryBackend();
    const vault = new EncryptedWebVault(backend);

    await vault.saveMeeting(makeSampleSession({ id: 'incog-1', incognito: true }));
    expect(await vault.listMeetings()).toHaveLength(0);
    expect(backend.store.size).toBe(0);
  });

  it('cleanly deletes a single meeting without disturbing others', async () => {
    const backend = new InMemoryBackend();
    const vault = new EncryptedWebVault(backend);

    await vault.saveMeeting(makeSampleSession({ id: 'm1', title: 'Meeting One' }));
    await vault.saveMeeting(makeSampleSession({ id: 'm2', title: 'Meeting Two' }));

    await vault.deleteMeeting('m1');
    const remaining = await vault.listMeetings();
    expect(remaining.map((m) => m.id)).toEqual(['m2']);
    expect(backend.getItem('auritolk:v1:meeting:m1')).toBeNull();
  });

  it('wipes master key, meetings, and models with verified 0 B remaining', async () => {
    const backend = new InMemoryBackend();
    const vault = new EncryptedWebVault(backend);

    await vault.saveMeeting(makeSampleSession({ id: 'm1' }));
    const whisperModel = OFFLINE_MODEL_CATALOG.find((m) => m.id === 'whisper-base-onnx-q4');
    if (!whisperModel) throw new Error('Expected whisper-base-onnx-q4 in catalog');
    await vault.installModelRecord(whisperModel);

    const before = await vault.inspectStorage();
    expect(before.totalBytes).toBeGreaterThan(0);
    expect(before.meetingCount).toBe(1);

    const report = await vault.wipeEverything();
    expect(report.verifiedZeroBytes).toBe(true);
    expect(report.remainingBytes).toBe(0);
    expect(report.keyDestroyed).toBe(true);
    expect(report.meetingsCleared).toBe(1);
    expect(backend.store.size).toBe(0);
  });

  it('hashes and verifies App Lock PINs with PBKDF2-SHA256', async () => {
    const { hash, salt } = await hashPin('482910');
    expect(hash).not.toContain('482910');
    expect(await verifyPin('482910', hash, salt)).toBe(true);
    expect(await verifyPin('000000', hash, salt)).toBe(false);
  });

  it('rejects unsafe pickle model formats while permitting GGUF/ONNX', () => {
    expect(() => assertSafeModelFormat('gguf')).not.toThrow();
    expect(() => assertSafeModelFormat('onnx')).not.toThrow();
    expect(() => assertSafeModelFormat('safetensors')).not.toThrow();
    expect(() => assertSafeModelFormat('pkl')).toThrow(/unsafe model format/i);
    expect(() => assertSafeModelFormat('pt')).toThrow(/unsafe model format/i);
  });
});
