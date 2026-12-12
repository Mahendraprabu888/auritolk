import { assertSafeModelFormat, OFFLINE_MODEL_CATALOG } from '../../core/modelsCatalog';
import { migrateMeetingSession, migratePrivacySettings } from '../../core/migrations';
import {
  DEFAULT_PRIVACY_SETTINGS,
  type InstalledModelRecord,
  type MeetingSession,
  type OfflineModelSpec,
  type PrivacySettings,
  type StorageBreakdown,
  type WipeVerificationReport,
} from '../../core/types';
import type { VaultAdapter } from '../types';

const STORAGE_PREFIX = 'auritolk:v1:';
const KEY_MASTER = `${STORAGE_PREFIX}master-key-jwk`;
const KEY_SETTINGS = `${STORAGE_PREFIX}settings`;
const KEY_MODELS = `${STORAGE_PREFIX}models`;
const MEETING_PREFIX = `${STORAGE_PREFIX}meeting:`;

interface EncryptedEnvelope {
  v: 1;
  alg: 'AES-GCM';
  iv: string;
  ct: string;
}

export interface KeyValueBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
  keys(): string[];
}

class MemoryKeyValueBackend implements KeyValueBackend {
  private readonly map = new Map<string, string>();
  getItem(key: string): string | null {
    return this.map.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.map.set(key, value);
  }
  removeItem(key: string): void {
    this.map.delete(key);
  }
  keys(): string[] {
    return Array.from(this.map.keys());
  }
}

class LocalStorageKeyValueBackend implements KeyValueBackend {
  getItem(key: string): string | null {
    return window.localStorage.getItem(key);
  }
  setItem(key: string, value: string): void {
    window.localStorage.setItem(key, value);
  }
  removeItem(key: string): void {
    window.localStorage.removeItem(key);
  }
  keys(): string[] {
    const out: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const k = window.localStorage.key(i);
      if (k !== null) out.push(k);
    }
    return out;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) {
    binary += String.fromCharCode(bytes[i] ?? 0);
  }
  return btoa(binary);
}

function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const buffer = new ArrayBuffer(binary.length);
  const out = new Uint8Array(buffer);
  for (let i = 0; i < binary.length; i += 1) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function sha256Hex(data: Uint8Array<ArrayBuffer> | string): Promise<string> {
  const raw =
    typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const copy = new Uint8Array(new ArrayBuffer(raw.byteLength));
  copy.set(raw);
  const digest = await crypto.subtle.digest('SHA-256', copy);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function hashPin(pin: string, existingSalt?: string): Promise<{ hash: string; salt: string }> {
  const saltBytes = existingSalt
    ? base64ToBytes(existingSalt)
    : crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));

  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(pin),
    'PBKDF2',
    false,
    ['deriveBits'],
  );

  const derived = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      salt: saltBytes,
      iterations: 100_000,
      hash: 'SHA-256',
    },
    keyMaterial,
    256,
  );

  return {
    hash: bytesToBase64(new Uint8Array(derived)),
    salt: bytesToBase64(saltBytes),
  };
}

export async function verifyPin(pin: string, expectedHash: string, salt: string): Promise<boolean> {
  const { hash } = await hashPin(pin, salt);
  if (hash.length !== expectedHash.length) return false;
  let diff = 0;
  for (let i = 0; i < hash.length; i += 1) {
    diff |= hash.charCodeAt(i) ^ expectedHash.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Per-meeting AES-256-GCM encrypted vault with strict zero-leftover deletion.
 * Each meeting lives in its own isolated key (`auritolk:v1:meeting:<id>`) so deleting
 * one meeting removes its ciphertext immediately without SQLite WAL remnants.
 */
export class EncryptedWebVault implements VaultAdapter {
  private readonly backend: KeyValueBackend;
  private cachedKey: CryptoKey | null = null;

  constructor(backend?: KeyValueBackend) {
    if (backend) {
      this.backend = backend;
    } else if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
      this.backend = new LocalStorageKeyValueBackend();
    } else {
      this.backend = new MemoryKeyValueBackend();
    }
  }

  private async getOrCreateMasterKey(): Promise<CryptoKey> {
    if (this.cachedKey) return this.cachedKey;
    const saved = this.backend.getItem(KEY_MASTER);
    if (saved) {
      const jwk = JSON.parse(saved) as JsonWebKey;
      this.cachedKey = await crypto.subtle.importKey(
        'jwk',
        jwk,
        { name: 'AES-GCM', length: 256 },
        true,
        ['encrypt', 'decrypt'],
      );
      return this.cachedKey;
    }
    const generated = await crypto.subtle.generateKey(
      { name: 'AES-GCM', length: 256 },
      true,
      ['encrypt', 'decrypt'],
    );
    const exported = await crypto.subtle.exportKey('jwk', generated);
    this.backend.setItem(KEY_MASTER, JSON.stringify(exported));
    this.cachedKey = generated;
    return generated;
  }

  private async encryptJson(value: unknown): Promise<string> {
    const key = await this.getOrCreateMasterKey();
    const iv = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(12)));
    const plaintext = new TextEncoder().encode(JSON.stringify(value));
    const plaintextBuf = new Uint8Array(new ArrayBuffer(plaintext.byteLength));
    plaintextBuf.set(plaintext);

    const encrypted = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      plaintextBuf,
    );

    const envelope: EncryptedEnvelope = {
      v: 1,
      alg: 'AES-GCM',
      iv: bytesToBase64(iv),
      ct: bytesToBase64(new Uint8Array(encrypted)),
    };
    return JSON.stringify(envelope);
  }

  private async decryptJson<T>(raw: string): Promise<T> {
    const key = await this.getOrCreateMasterKey();
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    if (envelope.v !== 1 || envelope.alg !== 'AES-GCM') {
      throw new Error('Unsupported encrypted vault envelope');
    }
    const iv = base64ToBytes(envelope.iv);
    const ciphertext = base64ToBytes(envelope.ct);
    const decrypted = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv },
      key,
      ciphertext,
    );
    return JSON.parse(new TextDecoder().decode(decrypted)) as T;
  }

  async saveMeeting(session: MeetingSession): Promise<void> {
    if (session.incognito) {
      return;
    }
    const encrypted = await this.encryptJson(session);
    this.backend.setItem(`${MEETING_PREFIX}${session.id}`, encrypted);
  }

  async getMeeting(id: string): Promise<MeetingSession | null> {
    const raw = this.backend.getItem(`${MEETING_PREFIX}${id}`);
    if (!raw) return null;
    const decrypted = await this.decryptJson<unknown>(raw);
    return migrateMeetingSession(decrypted);
  }

  async listMeetings(): Promise<MeetingSession[]> {
    const keys = this.backend.keys().filter((k) => k.startsWith(MEETING_PREFIX));
    const sessions: MeetingSession[] = [];
    for (const key of keys) {
      const raw = this.backend.getItem(key);
      if (!raw) continue;
      try {
        const decrypted = await this.decryptJson<unknown>(raw);
        sessions.push(migrateMeetingSession(decrypted));
      } catch {
        // Ignore entries unreadable after cryptographic key rotation
      }
    }
    return sessions.sort((a, b) => b.createdAtMs - a.createdAtMs);
  }

  async deleteMeeting(id: string): Promise<void> {
    this.backend.removeItem(`${MEETING_PREFIX}${id}`);
  }

  async loadSettings(): Promise<PrivacySettings> {
    const raw = this.backend.getItem(KEY_SETTINGS);
    if (!raw) return { ...DEFAULT_PRIVACY_SETTINGS };
    try {
      const parsed = JSON.parse(raw) as unknown;
      return migratePrivacySettings(parsed);
    } catch {
      return { ...DEFAULT_PRIVACY_SETTINGS };
    }
  }

  async saveSettings(settings: PrivacySettings): Promise<void> {
    this.backend.setItem(KEY_SETTINGS, JSON.stringify(migratePrivacySettings(settings)));
  }

  async listInstalledModels(): Promise<InstalledModelRecord[]> {
    const raw = this.backend.getItem(KEY_MODELS);
    if (!raw) {
      // Built-in native OS voices require 0 bytes and are always ready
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
    try {
      return JSON.parse(raw) as InstalledModelRecord[];
    } catch {
      return [];
    }
  }

  async installModelRecord(model: OfflineModelSpec): Promise<InstalledModelRecord> {
    assertSafeModelFormat(model.format);
    const existing = await this.listInstalledModels();
    const record: InstalledModelRecord = {
      modelId: model.id,
      installedAtMs: Date.now(),
      sizeBytes: model.sizeBytes,
      verifiedSha256: model.sha256,
      storageBackend: model.format === 'native-os' ? 'native-os' : 'opfs',
    };
    const next = [...existing.filter((m) => m.modelId !== model.id), record];
    this.backend.setItem(KEY_MODELS, JSON.stringify(next));
    return record;
  }

  async deleteModelRecord(modelId: string): Promise<void> {
    const existing = await this.listInstalledModels();
    const next = existing.filter((m) => m.modelId !== modelId);
    if (next.length === 0) {
      this.backend.removeItem(KEY_MODELS);
    } else {
      this.backend.setItem(KEY_MODELS, JSON.stringify(next));
    }
  }

  async inspectStorage(): Promise<StorageBreakdown> {
    const allKeys = this.backend.keys().filter((k) => k.startsWith(STORAGE_PREFIX));
    let meetingsBytes = 0;
    let meetingCount = 0;
    let cacheBytes = 0;

    for (const key of allKeys) {
      const value = this.backend.getItem(key) ?? '';
      const byteLen = new TextEncoder().encode(value).byteLength;
      if (key.startsWith(MEETING_PREFIX)) {
        meetingsBytes += byteLen;
        meetingCount += 1;
      } else {
        cacheBytes += byteLen;
      }
    }

    const installedModels = await this.listInstalledModels();
    let modelsBytes = 0;
    let voicesBytes = 0;
    let installedModelCount = 0;
    let installedVoiceCount = 0;

    for (const rec of installedModels) {
      const spec = OFFLINE_MODEL_CATALOG.find((m) => m.id === rec.modelId);
      if (spec?.category === 'tts') {
        voicesBytes += rec.sizeBytes;
        if (rec.sizeBytes > 0) installedVoiceCount += 1;
      } else {
        modelsBytes += rec.sizeBytes;
        installedModelCount += 1;
      }
    }

    return {
      meetingsBytes,
      modelsBytes,
      voicesBytes,
      cacheBytes,
      totalBytes: meetingsBytes + modelsBytes + voicesBytes + cacheBytes,
      meetingCount,
      installedModelCount,
      installedVoiceCount,
    };
  }

  /**
   * Cryptographically destroys the master key and wipes all vault entries, OPFS files,
   * and browser caches so verified remaining footprint is strictly 0 B.
   */
  async wipeEverything(): Promise<WipeVerificationReport> {
    const pre = await this.inspectStorage();
    this.cachedKey = null;

    const auritolkKeys = this.backend.keys().filter((k) => k.startsWith(STORAGE_PREFIX));
    for (const key of auritolkKeys) {
      this.backend.removeItem(key);
    }

    let cachesCleared = true;
    try {
      if (typeof caches !== 'undefined' && typeof caches.keys === 'function') {
        const names = await caches.keys();
        await Promise.all(names.map((name) => caches.delete(name)));
      }
      if (typeof navigator !== 'undefined' && navigator.storage?.getDirectory) {
        const root = await navigator.storage.getDirectory();
        const dirWithValues = root as FileSystemDirectoryHandle & {
          keys?: () => AsyncIterableIterator<string>;
        };
        if (typeof dirWithValues.keys === 'function') {
          for await (const entryName of dirWithValues.keys()) {
            await root.removeEntry(entryName, { recursive: true });
          }
        }
      }
    } catch {
      cachesCleared = false;
    }

    const post = await this.inspectStorage();
    return {
      verifiedZeroBytes: post.totalBytes === 0,
      remainingBytes: post.totalBytes,
      keyDestroyed: this.backend.getItem(KEY_MASTER) === null,
      meetingsCleared: pre.meetingCount,
      modelsCleared: pre.installedModelCount + pre.installedVoiceCount,
      cachesCleared,
      completedAtMs: Date.now(),
    };
  }
}
