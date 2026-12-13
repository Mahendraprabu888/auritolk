export const CURRENT_SCHEMA_VERSION = 1 as const;

export type PlatformKind = 'macos' | 'windows' | 'android' | 'ios-pwa' | 'web-pwa';
export type HardwareTier = 'desktop-balanced' | 'desktop-lite' | 'mobile-lite';
export type AudioMode = 'earbuds-loopback' | 'device-speaker' | 'lan-bridge';
export type SpeakerChannel = 'you' | 'meeting' | 'partner';
export type SummaryStyle = 'executive' | 'detailed' | 'action-items';
export type SessionMode = 'meeting' | 'interpreter' | 'text' | 'camera';
export type LiveTranslateMode = 'listening' | 'conversation' | 'text-only';
export type AudioOutputRoute = 'auto-private' | 'earpiece' | 'headphones' | 'speaker';
export type CaptionLayout = 'side-by-side' | 'stacked' | 'translated-only';
export type AppTab =
  | 'interpreter'
  | 'text'
  | 'camera'
  | 'meeting'
  | 'history'
  | 'bridge'
  | 'models'
  | 'guides';

export interface TranscriptSegment {
  id: string;
  timestampMs: number;
  offsetMs: number;
  speaker: SpeakerChannel;
  detectedLanguage: string;
  originalText: string;
  translatedText: string;
  targetLanguage: string;
  pinned: boolean;
}

export interface MeetingSummary {
  style: SummaryStyle;
  language: string;
  overview: string;
  keyPoints: string[];
  decisions: string[];
  actionItems: string[];
  followUps: string[];
  generatedAtMs: number;
}

export interface MeetingSession {
  schemaVersion: number;
  id: string;
  title: string;
  mode: SessionMode;
  audioMode: AudioMode;
  sourceLanguage: string;
  targetLanguage: string;
  createdAtMs: number;
  endedAtMs: number;
  durationMs: number;
  segments: TranscriptSegment[];
  summary: MeetingSummary;
  incognito: boolean;
}

export interface PrivacySettings {
  schemaVersion: number;
  antiCaptureShield: boolean;
  concealedClipboard: boolean;
  clipboardAutoClearSec: number;
  neutralTitles: boolean;
  appLockEnabled: boolean;
  appLockPinHash: string | null;
  appLockSalt: string | null;
  autoUpdateCheckIdle: boolean;
  onboardingCompleted: boolean;
  defaultNativeLanguage: string;
  defaultTargetLanguage: string;
  defaultAudioMode: AudioMode;
  ttsSpeed: number;
  earbudDubbingDefault: boolean;
}

export const DEFAULT_PRIVACY_SETTINGS: PrivacySettings = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  antiCaptureShield: true,
  concealedClipboard: true,
  clipboardAutoClearSec: 60,
  neutralTitles: true,
  appLockEnabled: false,
  appLockPinHash: null,
  appLockSalt: null,
  autoUpdateCheckIdle: false,
  onboardingCompleted: false,
  defaultNativeLanguage: 'en',
  defaultTargetLanguage: 'en',
  defaultAudioMode: 'earbuds-loopback',
  ttsSpeed: 1.0,
  earbudDubbingDefault: false,
};

export type SafeModelFormat = 'gguf' | 'onnx' | 'safetensors' | 'native-os';
export type ModelCategory = 'stt' | 'llm' | 'translation' | 'tts';

export interface OfflineModelSpec {
  id: string;
  name: string;
  category: ModelCategory;
  tier: HardwareTier;
  format: SafeModelFormat;
  sizeBytes: number;
  ramRequiredMb: number;
  languagesCount: number;
  sha256: string;
  description: string;
  requiredByDefault?: boolean;
}

export interface InstalledModelRecord {
  modelId: string;
  installedAtMs: number;
  sizeBytes: number;
  verifiedSha256: string;
  storageBackend: 'opfs' | 'indexeddb' | 'native-vault' | 'native-os';
}

export interface StorageBreakdown {
  meetingsBytes: number;
  modelsBytes: number;
  voicesBytes: number;
  cacheBytes: number;
  totalBytes: number;
  meetingCount: number;
  installedModelCount: number;
  installedVoiceCount: number;
}

export interface WipeVerificationReport {
  verifiedZeroBytes: boolean;
  remainingBytes: number;
  keyDestroyed: boolean;
  meetingsCleared: number;
  modelsCleared: number;
  cachesCleared: boolean;
  completedAtMs: number;
}

export interface BridgePairingSession {
  active: boolean;
  mode: 'companion-viewer' | 'mic-offload';
  token: string;
  ephemeralPublicKeyFingerprint: string;
  sasCode: string;
  lanEndpoint: string;
  qrPayload: string;
  expiresAtMs: number;
  pendingDeviceName: string | null;
  connectedDeviceName: string | null;
  e2eCipher: 'X25519+AES-256-GCM';
}

export type ExportFormat = 'pdf' | 'docx' | 'md' | 'txt' | 'csv' | 'srt' | 'vtt';

export interface ExportArtifact {
  filename: string;
  mimeType: string;
  bytes: Uint8Array;
  format: ExportFormat;
}

export interface UpdateCheckResult {
  checkedAtMs: number;
  currentVersion: string;
  latestVersion: string;
  updateAvailable: boolean;
  channel: 'tauri-ed25519' | 'android-apk-sha256' | 'pwa-service-worker';
  releaseNotes: string;
  signatureVerified: boolean;
}
