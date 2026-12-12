import type {
  InstalledModelRecord,
  MeetingSession,
  OfflineModelSpec,
  PrivacySettings,
  StorageBreakdown,
  UpdateCheckResult,
  WipeVerificationReport,
} from '../core/types';

export interface VaultAdapter {
  saveMeeting(session: MeetingSession): Promise<void>;
  listMeetings(): Promise<MeetingSession[]>;
  getMeeting(id: string): Promise<MeetingSession | null>;
  deleteMeeting(id: string): Promise<void>;
  loadSettings(): Promise<PrivacySettings>;
  saveSettings(settings: PrivacySettings): Promise<void>;
  listInstalledModels(): Promise<InstalledModelRecord[]>;
  installModelRecord(model: OfflineModelSpec): Promise<InstalledModelRecord>;
  deleteModelRecord(modelId: string): Promise<void>;
  inspectStorage(): Promise<StorageBreakdown>;
  wipeEverything(): Promise<WipeVerificationReport>;
}

export interface TtsSpeakOptions {
  text: string;
  languageCode: string;
  rate?: number;
  onStart?: () => void;
  onEnd?: () => void;
}

export interface TtsAdapter {
  isSupported(): boolean;
  speak(options: TtsSpeakOptions): Promise<void>;
  stop(): void;
}

export interface UpdaterAdapter {
  checkForUpdates(currentVersion: string): Promise<UpdateCheckResult>;
}
