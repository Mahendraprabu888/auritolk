import { beforeEach, describe, expect, it, vi } from 'vitest';

const invokeMock = vi.fn();
vi.mock('@tauri-apps/api/core', () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

vi.mock('@tauri-apps/api/event', () => ({
  listen: vi.fn(async () => () => undefined),
}));

import {
  DesktopTauriTtsAdapter,
  DesktopTauriVault,
  approveNativeLanBridgePeer,
  startNativeLanBridge,
  stopNativeLanBridge,
  syncNativePrivacyShield,
  toggleNativeFloatingWindow,
} from './bridge';
import { AntiEchoGate } from '../web-pwa/antiEchoTts';
import { CURRENT_SCHEMA_VERSION, type MeetingSession } from '../../core/types';

describe('DesktopTauri IPC Bridge Adapter', () => {
  beforeEach(() => {
    invokeMock.mockReset();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
  });

  it('routes non-incognito meetings to Rust AES-256-GCM vault and skips incognito sessions', async () => {
    invokeMock.mockResolvedValue(undefined);
    const vault = new DesktopTauriVault();
    const session: MeetingSession = {
      schemaVersion: CURRENT_SCHEMA_VERSION,
      id: 'desk-1',
      title: 'Desktop Sync',
      mode: 'meeting',
      audioMode: 'earbuds-loopback',
      sourceLanguage: 'auto',
      targetLanguage: 'en',
      createdAtMs: 1,
      endedAtMs: 2,
      durationMs: 1,
      segments: [],
      summary: {
        style: 'executive',
        language: 'en',
        overview: 'ok',
        keyPoints: [],
        decisions: [],
        actionItems: [],
        followUps: [],
        generatedAtMs: 2,
      },
      incognito: false,
    };

    await vault.saveMeeting(session);
    expect(invokeMock).toHaveBeenCalledWith('vault_save_meeting', {
      id: 'desk-1',
      json: JSON.stringify(session),
    });

    invokeMock.mockClear();
    await vault.saveMeeting({ ...session, incognito: true });
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it('routes Wipe Everything, Anti-Capture Shield, Floating Window, and Anti-Echo TTS to Rust IPC', async () => {
    invokeMock.mockResolvedValue({
      verifiedZeroBytes: true,
      remainingBytes: 0,
      keyDestroyed: true,
      meetingsCleared: 2,
      modelsCleared: 1,
    });
    const vault = new DesktopTauriVault();
    const report = await vault.wipeEverything();
    expect(report.verifiedZeroBytes).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('vault_wipe_everything');

    invokeMock.mockResolvedValue(true);
    await syncNativePrivacyShield(true, true);
    expect(invokeMock).toHaveBeenCalledWith('privacy_set_anti_capture', { enabled: true });
    expect(invokeMock).toHaveBeenCalledWith('privacy_set_neutral_title', { active: true });

    const visible = await toggleNativeFloatingWindow(true);
    expect(visible).toBe(true);
    expect(invokeMock).toHaveBeenCalledWith('widget_toggle_floating_captions', { show: true });

    const gate = new AntiEchoGate(0);
    const states: boolean[] = [];
    gate.subscribe((m) => states.push(m));
    const tts = new DesktopTauriTtsAdapter(gate);
    invokeMock.mockResolvedValue(undefined);
    await tts.speak({ text: 'Hello offline world', languageCode: 'en', rate: 1.1 });
    expect(invokeMock).toHaveBeenCalledWith('tts_speak_offline', {
      text: 'Hello offline world',
      rate: 1.1,
    });
    expect(states).toEqual([true, false]);
  });

  it('routes LAN QR Bridge start, peer approval, and stop commands to Rust IPC', async () => {
    invokeMock.mockResolvedValueOnce({
      active: true,
      mode: 'companion-viewer',
      lanEndpoint: 'ws://127.0.0.1:45123/bridge',
      token: 'abc123',
      hostPublicKeyB64: 'cHVi',
      sasCode: '123456',
      expiresAtMs: Date.now() + 60_000,
      pendingDeviceName: null,
      connectedDeviceName: null,
      e2eCipher: 'X25519+AES-256-GCM',
    });
    const host = await startNativeLanBridge('companion-viewer');
    expect(host?.lanEndpoint).toBe('ws://127.0.0.1:45123/bridge');
    expect(invokeMock).toHaveBeenCalledWith('bridge_start_host', { mode: 'companion-viewer' });

    invokeMock.mockResolvedValueOnce({ active: true });
    await approveNativeLanBridgePeer(true);
    expect(invokeMock).toHaveBeenCalledWith('bridge_approve_peer', { approve: true });

    invokeMock.mockResolvedValueOnce(undefined);
    await stopNativeLanBridge();
    expect(invokeMock).toHaveBeenCalledWith('bridge_stop_host');
  });
});
