import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { assertSafeModelFormat } from '../../core/modelsCatalog';
import { migrateMeetingSession, migratePrivacySettings } from '../../core/migrations';
import {
  DEFAULT_PRIVACY_SETTINGS,
  type InstalledModelRecord,
  type MeetingSession,
  type OfflineModelSpec,
  type PrivacySettings,
  type StorageBreakdown,
  type TranscriptSegment,
  type WipeVerificationReport,
} from '../../core/types';
import type { TtsAdapter, TtsSpeakOptions, VaultAdapter } from '../types';
import { getAndroidNativeBridge, type AntiEchoGate } from '../web-pwa/antiEchoTts';
import { getCachedAndroidLanguagePacks, MLKIT_AVG_PACK_BYTES } from '../web-pwa/translator';

export interface NativeHostBridgeDto {
  active: boolean;
  mode: 'companion-viewer' | 'mic-offload';
  lanEndpoint: string;
  token: string;
  hostPublicKeyB64: string;
  sasCode: string;
  expiresAtMs: number;
  pendingDeviceName: string | null;
  connectedDeviceName: string | null;
  e2eCipher: string;
}

export function isTauriRuntime(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean((window as unknown as Record<string, unknown>).__TAURI_INTERNALS__)
  );
}

interface NativeStorageBreakdownDto {
  meetingsBytes: number;
  modelsBytes: number;
  voicesBytes: number;
  cacheBytes: number;
  totalBytes: number;
  meetingCount: number;
  installedModelCount: number;
  installedVoiceCount: number;
}

interface NativeWipeReportDto {
  verifiedZeroBytes: boolean;
  remainingBytes: number;
  keyDestroyed: boolean;
  meetingsCleared: number;
  modelsCleared: number;
}

/**
 * Desktop VaultAdapter backed by Rust `NativeVault` (per-meeting AES-256-GCM `.vault` files
 * wrapped by macOS Keychain / Windows Credential Locker DPAPI with anti-indexing & 0 B wipe).
 */
export class DesktopTauriVault implements VaultAdapter {
  private readonly modelsCatalogKey = 'auritolk:v1:desktop-models-index';

  async saveMeeting(session: MeetingSession): Promise<void> {
    if (session.incognito) return;
    await invoke('vault_save_meeting', {
      id: session.id,
      json: JSON.stringify(session),
    });
  }

  async listMeetings(): Promise<MeetingSession[]> {
    const rawList = await invoke<string[]>('vault_list_meetings');
    return rawList
      .map((raw) => migrateMeetingSession(JSON.parse(raw) as unknown))
      .sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  async getMeeting(id: string): Promise<MeetingSession | null> {
    const raw = await invoke<string | null>('vault_get_meeting', { id });
    if (!raw) return null;
    return migrateMeetingSession(JSON.parse(raw) as unknown);
  }

  async deleteMeeting(id: string): Promise<void> {
    await invoke('vault_delete_meeting', { id });
  }

  async loadSettings(): Promise<PrivacySettings> {
    const raw = await invoke<string | null>('vault_load_settings');
    if (!raw) return { ...DEFAULT_PRIVACY_SETTINGS };
    return migratePrivacySettings(JSON.parse(raw) as unknown);
  }

  async saveSettings(settings: PrivacySettings): Promise<void> {
    await invoke('vault_save_settings', {
      json: JSON.stringify(migratePrivacySettings(settings)),
    });
  }

  async listInstalledModels(): Promise<InstalledModelRecord[]> {
    const raw = window.localStorage.getItem(this.modelsCatalogKey);
    if (!raw) {
      return [
        {
          modelId: 'native-os-offline-tts',
          installedAtMs: Date.now(),
          sizeBytes: 0,
          verifiedSha256: 'native-os-verified-zero-download',
          storageBackend: 'native-os',
        },
      ];
    }
    return JSON.parse(raw) as InstalledModelRecord[];
  }

  async installModelRecord(model: OfflineModelSpec): Promise<InstalledModelRecord> {
    assertSafeModelFormat(model.format);
    const existing = await this.listInstalledModels();
    const record: InstalledModelRecord = {
      modelId: model.id,
      installedAtMs: Date.now(),
      sizeBytes: model.sizeBytes,
      verifiedSha256: model.sha256,
      storageBackend: model.format === 'native-os' ? 'native-os' : 'native-vault',
    };
    const next = [...existing.filter((m) => m.modelId !== model.id), record];
    window.localStorage.setItem(this.modelsCatalogKey, JSON.stringify(next));
    return record;
  }

  async deleteModelRecord(modelId: string): Promise<void> {
    const existing = await this.listInstalledModels();
    const next = existing.filter((m) => m.modelId !== modelId);
    if (next.length === 0) {
      window.localStorage.removeItem(this.modelsCatalogKey);
    } else {
      window.localStorage.setItem(this.modelsCatalogKey, JSON.stringify(next));
    }
  }

  async inspectStorage(): Promise<StorageBreakdown> {
    const [nativeBreakdown, installed] = await Promise.all([
      invoke<NativeStorageBreakdownDto>('vault_inspect_storage'),
      this.listInstalledModels(),
    ]);
    const androidMlKitPacks = getCachedAndroidLanguagePacks();
    const androidPacksBytes = androidMlKitPacks.length * MLKIT_AVG_PACK_BYTES;
    const trackedVoices = installed.filter((m) => m.modelId.includes('piper'));
    const modelsBytes = nativeBreakdown.modelsBytes + androidPacksBytes;
    const installedModelCount = nativeBreakdown.installedModelCount + androidMlKitPacks.length;
    return {
      ...nativeBreakdown,
      modelsBytes,
      totalBytes:
        nativeBreakdown.meetingsBytes +
        modelsBytes +
        nativeBreakdown.voicesBytes +
        nativeBreakdown.cacheBytes,
      installedModelCount,
      installedVoiceCount: Math.max(nativeBreakdown.installedVoiceCount, trackedVoices.length),
    };
  }

  async wipeEverything(): Promise<WipeVerificationReport> {
    window.localStorage.removeItem(this.modelsCatalogKey);
    const androidPackCount = getCachedAndroidLanguagePacks().length;
    getAndroidNativeBridge()?.wipeLanguagePacks?.();
    const nativeReport = await invoke<NativeWipeReportDto>('vault_wipe_everything');
    return {
      verifiedZeroBytes: nativeReport.verifiedZeroBytes,
      remainingBytes: nativeReport.remainingBytes,
      keyDestroyed: nativeReport.keyDestroyed,
      meetingsCleared: nativeReport.meetingsCleared,
      modelsCleared: nativeReport.modelsCleared + androidPackCount,
      cachesCleared: true,
      completedAtMs: Date.now(),
    };
  }
}

export class DesktopTauriTtsAdapter implements TtsAdapter {
  private readonly antiEchoGate: AntiEchoGate;

  constructor(antiEchoGate: AntiEchoGate) {
    this.antiEchoGate = antiEchoGate;
  }

  isSupported(): boolean {
    return isTauriRuntime();
  }

  async speak(options: TtsSpeakOptions): Promise<void> {
    if (!options.text.trim()) return;
    this.antiEchoGate.engageForPlayback();
    options.onStart?.();
    try {
      await invoke('tts_speak_offline', {
        text: options.text,
        rate: options.rate ?? 1.0,
      });
    } finally {
      this.antiEchoGate.releaseAfterTail();
      options.onEnd?.();
    }
  }

  stop(): void {
    this.antiEchoGate.forceReset();
  }
}

export async function syncNativePrivacyShield(
  antiCaptureEnabled: boolean,
  neutralTitleActive: boolean,
): Promise<void> {
  getAndroidNativeBridge()?.setAntiCapture?.(antiCaptureEnabled);
  if (!isTauriRuntime()) return;
  await invoke('privacy_set_anti_capture', { enabled: antiCaptureEnabled });
  await invoke('privacy_set_neutral_title', { active: neutralTitleActive });
}

export async function toggleNativeFloatingWindow(show?: boolean): Promise<boolean> {
  if (!isTauriRuntime()) return Boolean(show);
  return invoke<boolean>('widget_toggle_floating_captions', { show: show ?? null });
}

export async function pushNativeFloatingCaption(segment: TranscriptSegment | null): Promise<void> {
  if (!isTauriRuntime()) return;
  const payload = segment
    ? {
        speaker: segment.speaker,
        detectedLanguage: segment.detectedLanguage,
        originalText: segment.originalText,
        translatedText: segment.translatedText,
      }
    : null;
  await invoke('widget_push_floating_caption', { payload });
}

export async function subscribeNativeQuickActions(
  onAction: (action: string) => void,
): Promise<UnlistenFn | null> {
  if (!isTauriRuntime()) return null;
  return listen<string>('auritolk://quick-action', (event) => {
    onAction(event.payload);
  });
}

export async function startNativeLanBridge(
  mode: 'companion-viewer' | 'mic-offload',
): Promise<NativeHostBridgeDto | null> {
  if (!isTauriRuntime()) return null;
  return invoke<NativeHostBridgeDto>('bridge_start_host', { mode });
}

export async function approveNativeLanBridgePeer(
  approve: boolean,
): Promise<NativeHostBridgeDto | null> {
  if (!isTauriRuntime()) return null;
  return invoke<NativeHostBridgeDto>('bridge_approve_peer', { approve });
}

export async function stopNativeLanBridge(): Promise<void> {
  if (!isTauriRuntime()) return;
  await invoke('bridge_stop_host');
}
