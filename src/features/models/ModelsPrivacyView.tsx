import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  Download,
  Globe,
  HardDrive,
  Lock,
  RefreshCw,
  Shield,
  Trash2,
  Unlock,
} from 'lucide-react';
import type { PlatformCapabilities } from '../../adapters/platform';
import { getAndroidNativeBridge } from '../../adapters/web-pwa/antiEchoTts';
import {
  getCachedAndroidLanguagePacks,
  MLKIT_OFFLINE_LANGUAGE_PACKS,
  subscribeAndroidLanguagePacks,
} from '../../adapters/web-pwa/translator';
import { hashPin } from '../../adapters/web-pwa/vault';
import {
  OFFLINE_MODEL_CATALOG,
  formatBytes,
  recommendHardwareTier,
} from '../../core/modelsCatalog';
import type {
  InstalledModelRecord,
  OfflineModelSpec,
  PrivacySettings,
  StorageBreakdown,
  UpdateCheckResult,
  WipeVerificationReport,
} from '../../core/types';

interface ModelsPrivacyViewProps {
  capabilities: PlatformCapabilities;
  settings: PrivacySettings;
  installedModels: InstalledModelRecord[];
  storage: StorageBreakdown;
  recordingActive: boolean;
  onInstallModel: (model: OfflineModelSpec) => Promise<void>;
  onDeleteModel: (modelId: string) => Promise<void>;
  onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  onWipeEverything: () => Promise<WipeVerificationReport>;
  onCheckUpdates: () => Promise<UpdateCheckResult>;
  onLockNow: () => void;
  onRefreshStorage?: () => Promise<unknown>;
}

export function ModelsPrivacyView({
  capabilities,
  settings,
  installedModels,
  storage,
  recordingActive,
  onInstallModel,
  onDeleteModel,
  onUpdateSettings,
  onWipeEverything,
  onCheckUpdates,
  onLockNow,
  onRefreshStorage,
}: ModelsPrivacyViewProps) {
  const wipeDialogRef = useRef<HTMLDialogElement | null>(null);
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeReport, setWipeReport] = useState<WipeVerificationReport | null>(null);
  const [pinDraft, setPinDraft] = useState('');
  const [pinFeedback, setPinFeedback] = useState<string | null>(null);
  const [updateResult, setUpdateResult] = useState<UpdateCheckResult | null>(null);

  const androidBridge = getAndroidNativeBridge();
  const hasAndroidMlKit = Boolean(androidBridge?.downloadLanguagePack);
  const [downloadedPacks, setDownloadedPacks] = useState<string[]>(() =>
    getCachedAndroidLanguagePacks(),
  );
  const [packBusy, setPackBusy] = useState<Record<string, boolean>>({});
  const [packNotice, setPackNotice] = useState<string | null>(null);

  const installedIds = new Set(installedModels.map((m) => m.modelId));
  const deviceMemory =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;
  const cpuCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  const recommendedTier = recommendHardwareTier(capabilities.platform, deviceMemory, cpuCores);

  useEffect(() => {
    if (!hasAndroidMlKit) return;
    setDownloadedPacks(getCachedAndroidLanguagePacks());
    return subscribeAndroidLanguagePacks(
      (packs) => {
        setDownloadedPacks(packs);
        void onRefreshStorage?.();
      },
      (ev) => {
        setPackBusy((prev) => ({
          ...prev,
          [ev.langCode]: ev.status === 'downloading',
        }));
        if (ev.status === 'ready') {
          setPackNotice(`Downloaded offline translation pack (${ev.langCode.toUpperCase()}) — ready 100% offline.`);
        } else if (ev.status === 'deleted') {
          setPackNotice(`Removed offline translation pack (${ev.langCode.toUpperCase()}) cleanly.`);
        } else if (ev.status === 'error') {
          setPackNotice(ev.error || `Failed to update language pack (${ev.langCode.toUpperCase()}).`);
        }
      },
    );
  }, [hasAndroidMlKit, onRefreshStorage]);

  useEffect(() => {
    const dialog = wipeDialogRef.current;
    if (!dialog) return;
    if (wipeOpen && !dialog.open) {
      if (typeof dialog.showModal === 'function') dialog.showModal();
      else dialog.setAttribute('open', 'true');
    } else if (!wipeOpen && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [wipeOpen]);

  const handleEnablePin = async () => {
    if (pinDraft.trim().length < 4) {
      setPinFeedback('Enter at least 4 digits/characters for App Lock PIN.');
      return;
    }
    const { hash, salt } = await hashPin(pinDraft.trim());
    await onUpdateSettings({
      appLockEnabled: true,
      appLockPinHash: hash,
      appLockSalt: salt,
    });
    setPinDraft('');
    setPinFeedback('PBKDF2-SHA256 App Lock PIN enabled.');
  };

  const handleDisablePin = async () => {
    await onUpdateSettings({
      appLockEnabled: false,
      appLockPinHash: null,
      appLockSalt: null,
    });
    setPinFeedback('App Lock disabled.');
  };

  const handleConfirmWipe = async () => {
    const report = await onWipeEverything();
    setDownloadedPacks([]);
    setWipeReport(report);
    setWipeOpen(false);
  };

  const handleUpdateCheck = async () => {
    if (recordingActive) return;
    const res = await onCheckUpdates();
    setUpdateResult(res);
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="grid-2">
        <section className="card">
          <div className="card-header">
            <h1 className="card-title">
              <HardDrive size={18} /> Zero-Leftover Storage Inspector
            </h1>
            <span className="pill pill-accent">Total: {formatBytes(storage.totalBytes)}</span>
          </div>

          <div className="storage-bar" aria-label="Storage usage distribution">
            {storage.totalBytes > 0 && (
              <>
                <div
                  style={{
                    width: `${(storage.meetingsBytes / storage.totalBytes) * 100}%`,
                    background: 'var(--accent)',
                  }}
                  title={`Meetings: ${formatBytes(storage.meetingsBytes)}`}
                />
                <div
                  style={{
                    width: `${(storage.modelsBytes / storage.totalBytes) * 100}%`,
                    background: 'var(--accent-violet)',
                  }}
                  title={`AI Models: ${formatBytes(storage.modelsBytes)}`}
                />
                <div
                  style={{
                    width: `${(storage.voicesBytes / storage.totalBytes) * 100}%`,
                    background: 'var(--success)',
                  }}
                  title={`Voices: ${formatBytes(storage.voicesBytes)}`}
                />
                <div
                  style={{
                    width: `${(storage.cacheBytes / storage.totalBytes) * 100}%`,
                    background: 'var(--text-muted)',
                  }}
                  title={`Vault Metadata: ${formatBytes(storage.cacheBytes)}`}
                />
              </>
            )}
          </div>

          <div className="grid-2" style={{ fontSize: '0.85rem' }}>
            <div className="segment-card">
              <span className="muted">Encrypted Meetings ({storage.meetingCount})</span>
              <strong>{formatBytes(storage.meetingsBytes)}</strong>
            </div>
            <div className="segment-card">
              <span className="muted">Downloaded AI Packs ({storage.installedModelCount})</span>
              <strong>{formatBytes(storage.modelsBytes)}</strong>
            </div>
            <div className="segment-card">
              <span className="muted">Neural TTS Voices ({storage.installedVoiceCount})</span>
              <strong>{formatBytes(storage.voicesBytes)}</strong>
            </div>
            <div className="segment-card">
              <span className="muted">App Vault Metadata</span>
              <strong>{formatBytes(storage.cacheBytes)}</strong>
            </div>
          </div>

          <div className="control-row">
            <button
              type="button"
              className="btn btn-danger"
              onClick={() => setWipeOpen(true)}
            >
              <Trash2 size={15} /> Wipe Everything (Pre-Uninstall Clean)
            </button>
          </div>

          {wipeReport && (
            <div className="status-banner ok">
              <CheckCircle2 size={15} /> Verified: {formatBytes(wipeReport.remainingBytes)} remaining ·
              Master Key Destroyed ({wipeReport.meetingsCleared} meetings, {wipeReport.modelsCleared} models purged)
            </div>
          )}
        </section>

        <section className="card">
          <div className="card-header">
            <h2 className="card-title">
              <Shield size={18} /> Anti-Snooping Privacy &amp; Updates
            </h2>
            <span className="pill pill-ok">100% Offline</span>
          </div>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={settings.antiCaptureShield}
              onChange={(e) => void onUpdateSettings({ antiCaptureShield: e.target.checked })}
            />
            <span>
              <strong>Anti-Capture Shield</strong> (WDA_EXCLUDEFROMCAPTURE / NSWindow.sharingType / FLAG_SECURE / Blur Curtain)
            </span>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={settings.concealedClipboard}
              onChange={(e) => void onUpdateSettings({ concealedClipboard: e.target.checked })}
            />
            <span>
              <strong>Concealed Clipboard + 60s Auto-Clear</strong> (blocks clipboard sniffer apps)
            </span>
          </label>

          <label className="checkbox-row">
            <input
              type="checkbox"
              checked={settings.neutralTitles}
              onChange={(e) => void onUpdateSettings({ neutralTitles: e.target.checked })}
            />
            <span>
              <strong>Neutral Window &amp; Notification Titles</strong> (blocks Android notification listeners)
            </span>
          </label>

          <div className="segment-card">
            <div className="segment-meta">
              <strong>
                {settings.appLockEnabled ? <Lock size={14} /> : <Unlock size={14} />} App Lock (PIN / Biometric)
              </strong>
              <span className={`pill ${settings.appLockEnabled ? 'pill-ok' : ''}`}>
                {settings.appLockEnabled ? 'Protected' : 'Off'}
              </span>
            </div>
            {!settings.appLockEnabled ? (
              <div className="control-row">
                <input
                  type="password"
                  className="input"
                  placeholder="Set 4+ char PIN"
                  value={pinDraft}
                  onChange={(e) => setPinDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleEnablePin();
                    }
                  }}
                />
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void handleEnablePin()}>
                  Enable Lock
                </button>
              </div>
            ) : (
              <div className="control-row">
                <button type="button" className="btn btn-sm btn-primary" onClick={onLockNow}>
                  <Lock size={13} /> Lock App Now
                </button>
                <button type="button" className="btn btn-sm btn-danger" onClick={() => void handleDisablePin()}>
                  Disable Lock
                </button>
              </div>
            )}
            {pinFeedback && <span className="muted">{pinFeedback}</span>}
          </div>

          <div className="control-row">
            <button
              type="button"
              className="btn btn-sm"
              disabled={recordingActive}
              onClick={() => void handleUpdateCheck()}
              title="Disabled during active meetings so zero outbound traffic occurs"
            >
              <RefreshCw size={14} /> Check for Signed Updates ($0)
            </button>
            <span className="muted">Channel: {capabilities.updateChannel}</span>
          </div>
          {updateResult && (
            <p className="muted">
              v{updateResult.currentVersion} · {updateResult.releaseNotes}
            </p>
          )}
        </section>
      </div>

      {hasAndroidMlKit && (
        <section className="card">
          <div className="card-header">
            <div>
              <h2 className="card-title">
                <Globe size={18} /> On-Device Offline Translation Packs (Android ML Kit · $0)
              </h2>
              <p className="muted">
                Download language packs once (~30 MB each) to translate 100% offline in Airplane Mode. Delete any
                pack anytime or purge all with Wipe Everything.
              </p>
            </div>
            <span className="pill pill-ok">{downloadedPacks.length} Installed Offline</span>
          </div>
          {packNotice && <div className="status-banner accent">{packNotice}</div>}
          <div className="grid-3">
            {MLKIT_OFFLINE_LANGUAGE_PACKS.map((pack) => {
              const ready = downloadedPacks.includes(pack.code);
              const busy = Boolean(packBusy[pack.code]);
              return (
                <article key={pack.code} className={`segment-card ${ready ? 'pinned' : ''}`}>
                  <div className="segment-meta">
                    <strong style={{ color: 'var(--text)' }}>
                      {pack.name} ({pack.nativeName})
                    </strong>
                    <span className="pill">{formatBytes(pack.approxBytes)}</span>
                  </div>
                  <div className="segment-meta">
                    <span className={`pill ${ready ? 'pill-ok' : ''}`}>
                      {busy ? 'Downloading...' : ready ? 'Ready Offline' : 'Not Downloaded'}
                    </span>
                    {ready ? (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        disabled={busy}
                        onClick={() => {
                          setPackBusy((prev) => ({ ...prev, [pack.code]: true }));
                          androidBridge?.deleteLanguagePack?.(pack.code);
                        }}
                      >
                        <Trash2 size={13} /> Delete
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        disabled={busy}
                        onClick={() => {
                          setPackBusy((prev) => ({ ...prev, [pack.code]: true }));
                          androidBridge?.downloadLanguagePack?.(pack.code);
                        }}
                      >
                        <Download size={13} /> {busy ? 'Downloading...' : 'Download'}
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        </section>
      )}

      <section className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">
              <Cpu size={18} /> Offline AI Model Catalog (Safe Tensor Formats Only)
            </h2>
            <p className="muted">
              Recommended hardware tier for {capabilities.osLabel}: <strong>{recommendedTier}</strong>. Strictly
              GGUF/ONNX/Native OS — Python pickle formats are blocked.
            </p>
          </div>
        </div>

        <div className="grid-2">
          {OFFLINE_MODEL_CATALOG.map((model) => {
            const installed = installedIds.has(model.id);
            const isRecommended =
              model.tier === recommendedTier ||
              model.id === 'silero-vad-v5-onnx' ||
              model.id === 'native-os-offline-tts';
            return (
              <article key={model.id} className={`segment-card ${isRecommended ? 'pinned' : ''}`}>
                <div className="segment-meta">
                  <strong style={{ color: 'var(--text)' }}>{model.name}</strong>
                  <span className="pill-group">
                    <span className="pill">{model.format.toUpperCase()}</span>
                    <span className="pill">{formatBytes(model.sizeBytes)}</span>
                  </span>
                </div>
                <p className="muted">{model.description}</p>
                <div className="segment-meta">
                  <span>
                    {model.languagesCount} langs · ~{model.ramRequiredMb} MB RAM · SHA-256:{' '}
                    <code>{model.sha256.slice(0, 10)}...</code>
                  </span>
                  {installed ? (
                    model.format === 'native-os' ? (
                      <span className="pill pill-ok">Built-In Ready</span>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void onDeleteModel(model.id)}
                      >
                        <Trash2 size={13} /> Remove
                      </button>
                    )
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm btn-primary"
                      onClick={() => void onInstallModel(model)}
                    >
                      <Download size={13} /> Verify &amp; Add
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      </section>

      <dialog
        ref={wipeDialogRef}
        className="modal-dialog"
        aria-labelledby="wipe-dialog-title"
        onClick={(e) => {
          if (e.target === wipeDialogRef.current) setWipeOpen(false);
        }}
        onCancel={(e) => {
          e.preventDefault();
          setWipeOpen(false);
        }}
      >
        <h2 id="wipe-dialog-title" className="card-title" style={{ color: 'var(--danger)' }}>
          <Trash2 size={18} /> Wipe Everything (Zero-Leftover Cryptographic Erasure)
        </h2>
        <p className="muted" style={{ marginTop: 10 }}>
          This will permanently destroy the local AES-256-GCM Master Key, remove all{' '}
          <strong>{storage.meetingCount}</strong> encrypted meetings, remove all downloaded AI &amp; language packs (
          <strong>{formatBytes(storage.totalBytes)}</strong>), clear caches/OPFS, and verify <strong>0 B</strong>{' '}
          remains on this device.
        </p>
        <div className="card-header" style={{ marginTop: 18 }}>
          <button type="button" className="btn" onClick={() => setWipeOpen(false)}>
            Cancel
          </button>
          <button type="button" className="btn btn-danger" onClick={() => void handleConfirmWipe()}>
            Confirm Cryptographic Wipe (0 B)
          </button>
        </div>
      </dialog>
    </div>
  );
}
