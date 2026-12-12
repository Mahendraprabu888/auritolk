import { describe, expect, it } from 'vitest';
import { createEphemeralBridgeSession } from './bridgeCrypto';
import {
  isPrivateLanWebSocketUrl,
  parseBridgeQrPayload,
  WebBridgeTunnelCipher,
} from './lanBridgeClient';
import { MobileMemoryOrchestrator, type WorkerMemoryPhase } from './mobileWorkerEngine';
import { MemoryModelStorageFs, OpfsModelCache } from './opfsModels';
import { sha256Hex } from './vault';
import { WakeLockManager } from './wakeLock';

describe('Phase 3: LAN E2E Bridge, OPFS Verified Cache & Mobile Smart Worker Swap', () => {
  it('accepts only private local Wi-Fi WebSocket endpoints and rejects public or expired QR codes', async () => {
    expect(isPrivateLanWebSocketUrl('ws://192.168.1.42:8765/bridge')).toBe(true);
    expect(isPrivateLanWebSocketUrl('ws://10.0.0.8:8765/bridge')).toBe(true);
    expect(isPrivateLanWebSocketUrl('ws://macbook.local:8765/bridge')).toBe(true);
    expect(isPrivateLanWebSocketUrl('wss://attacker-cloud.example/bridge')).toBe(false);
    expect(isPrivateLanWebSocketUrl('https://192.168.1.42/bridge')).toBe(false);

    const session = await createEphemeralBridgeSession(
      'companion-viewer',
      'ws://192.168.1.42:8765/bridge',
      60_000,
    );
    const parsed = parseBridgeQrPayload(session.qrPayload);
    expect(parsed.endpoint).toBe('ws://192.168.1.42:8765/bridge');
    expect(parsed.mode).toBe('companion-viewer');

    // Expired 60s token rejected
    expect(() => parseBridgeQrPayload(session.qrPayload, session.expiresAtMs + 1)).toThrow(
      /expired/i,
    );

    // Public server injected into QR rejected
    const badQr = session.qrPayload.replace('192.168.1.42', 'evil.example.com');
    expect(() => parseBridgeQrPayload(badQr)).toThrow(/private local Wi-Fi/i);
  });

  it('encrypts LAN bridge captions with AES-256-GCM and blocks replay and tampering', async () => {
    const sharedSecret = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
    const hostCipher = await WebBridgeTunnelCipher.fromRawSharedSecret(sharedSecret);
    const phoneCipher = await WebBridgeTunnelCipher.fromRawSharedSecret(sharedSecret);

    const frame = await hostCipher.seal('Translated: Final signoff approved.');
    expect(await phoneCipher.open(frame)).toBe('Translated: Final signoff approved.');

    // Replayed sequence frame rejected
    await expect(phoneCipher.open(frame)).rejects.toThrow(/Replay attack/i);

    // Tampered ciphertext rejected
    const frame2 = await hostCipher.seal('Confidential action item');
    const tampered = { ...frame2, ctB64: btoa('corrupted-ciphertext-data') };
    await expect(phoneCipher.open(tampered)).rejects.toThrow();
  });

  it('enforces safe formats, verifies SHA-256 in OPFS model cache, and wipes cleanly to 0 B', async () => {
    const memFs = new MemoryModelStorageFs();
    const cache = new OpfsModelCache(memFs);
    const sampleWeights = new TextEncoder().encode('auritolk-verified-onnx-weights-v1');
    const buf = new Uint8Array(new ArrayBuffer(sampleWeights.byteLength));
    buf.set(sampleWeights);
    const expectedHash = await sha256Hex(buf);

    // Unsafe Python pickle format rejected
    await expect(
      cache.storeVerifiedModel('evil-model', 'pkl', buf, expectedHash),
    ).rejects.toThrow(/unsafe model format/i);

    // Wrong SHA-256 rejected before writing to OPFS
    await expect(
      cache.storeVerifiedModel('whisper-base', 'onnx', buf, 'deadbeef0000'),
    ).rejects.toThrow(/SHA-256 mismatch/i);
    expect(await cache.totalBytes()).toBe(0);

    // Valid ONNX + matching SHA-256 succeeds
    const stored = await cache.storeVerifiedModel('whisper-base', 'onnx', buf, expectedHash);
    expect(stored.sizeBytes).toBe(sampleWeights.byteLength);
    expect(await cache.totalBytes()).toBe(sampleWeights.byteLength);

    // Clean wipe verifies 0 B remaining
    const wiped = await cache.wipeAllModels();
    expect(wiped.remainingBytes).toBe(0);
  });

  it('unloads STT before loading LLM via Smart Worker Swap so mobile RAM stays under 900 MB', async () => {
    const orchestrator = new MobileMemoryOrchestrator(900);
    const observedPhases: WorkerMemoryPhase[] = [];
    const peakRam: number[] = [];

    orchestrator.subscribe((snap) => {
      observedPhases.push(snap.phase);
      peakRam.push(snap.estimatedRamMb);
      expect(snap.estimatedRamMb).toBeLessThan(snap.ramBudgetMb);
    });

    await orchestrator.activateSttWorker();
    expect(orchestrator.getSnapshot().loadedModel).toBe('stt');

    const summary = await orchestrator.runDeepPostMeetingSummary(
      [
        {
          id: '1',
          timestampMs: 1,
          offsetMs: 0,
          speaker: 'meeting',
          detectedLanguage: 'ms',
          originalText: 'Kita setuju melancarkan minggu depan.',
          translatedText: 'We agreed to launch next week.',
          targetLanguage: 'en',
          pinned: true,
        },
      ],
      'executive',
      'en',
    );

    expect(summary.decisions.length).toBeGreaterThan(0);
    expect(observedPhases).toEqual([
      'stt-active',
      'swapping-to-llm',
      'llm-summarizing',
      'idle',
    ]);
    expect(Math.max(...peakRam)).toBeLessThan(900);
    expect(orchestrator.getSnapshot().swapCount).toBe(1);
  });

  it('handles WakeLock acquire/release safely when Screen Wake Lock API is unavailable', async () => {
    const wl = new WakeLockManager();
    expect(wl.isActive()).toBe(false);
    await wl.acquire();
    await wl.release();
    expect(wl.isActive()).toBe(false);
  });
});
