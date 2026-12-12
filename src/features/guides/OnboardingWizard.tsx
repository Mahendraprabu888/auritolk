import { useEffect, useRef, useState } from 'react';
import { CheckCircle2, Headphones, Mic, ShieldCheck, Sparkles, Volume2 } from 'lucide-react';
import { LiveAudioMonitor } from '../../adapters/web-pwa/audioMonitor';
import type { PlatformCapabilities } from '../../adapters/platform';
import { SUPPORTED_LANGUAGES } from '../../core/languages';
import {
  formatBytes,
  getRecommendedModelsForTier,
  recommendHardwareTier,
} from '../../core/modelsCatalog';
import type { OfflineModelSpec, PrivacySettings } from '../../core/types';

interface OnboardingWizardProps {
  open: boolean;
  capabilities: PlatformCapabilities;
  settings: PrivacySettings;
  installedModelIds: Set<string>;
  onUpdateSettings: (patch: Partial<PrivacySettings>) => Promise<void>;
  onInstallModel: (model: OfflineModelSpec) => Promise<void>;
  onComplete: () => Promise<void>;
  onClose: () => void;
}

export function OnboardingWizard({
  open,
  capabilities,
  settings,
  installedModelIds,
  onUpdateSettings,
  onInstallModel,
  onComplete,
  onClose,
}: OnboardingWizardProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const monitorRef = useRef<LiveAudioMonitor | null>(null);
  const [step, setStep] = useState(1);
  const [micLevel, setMicLevel] = useState(0);
  const [micActive, setMicActive] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);
  const [chimePlayed, setChimePlayed] = useState(false);
  const [installingPack, setInstallingPack] = useState(false);

  const deviceMemory =
    typeof navigator !== 'undefined'
      ? (navigator as unknown as { deviceMemory?: number }).deviceMemory
      : undefined;
  const cpuCores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency : undefined;
  const tier = recommendHardwareTier(capabilities.platform, deviceMemory, cpuCores);
  const recommendedModels = getRecommendedModelsForTier(tier);

  useEffect(() => {
    if (open) {
      setStep(1);
      setChimePlayed(false);
      setMicError(null);
    }
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', 'true');
      }
    } else if (!open && dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
    }
  }, [open]);

  useEffect(() => {
    return () => {
      monitorRef.current?.stopMicMonitor();
    };
  }, []);

  if (!open) return null;

  const startAudioCheck = async () => {
    setMicError(null);
    if (!monitorRef.current) {
      monitorRef.current = new LiveAudioMonitor();
    }
    const res = await monitorRef.current.startMicMonitor((lvl) => setMicLevel(lvl));
    if (res.ok) {
      setMicActive(true);
    } else {
      setMicError(res.error ?? 'Unable to open microphone.');
    }
  };

  const stopAudioCheck = () => {
    monitorRef.current?.stopMicMonitor();
    setMicActive(false);
    setMicLevel(0);
  };

  const playEarbudChime = async () => {
    if (!monitorRef.current) {
      monitorRef.current = new LiveAudioMonitor();
    }
    const ok = await monitorRef.current.playLocalEarbudTestChime();
    setChimePlayed(ok);
  };

  const installRecommendedPack = async () => {
    setInstallingPack(true);
    try {
      for (const model of recommendedModels) {
        if (!installedModelIds.has(model.id)) {
          await onInstallModel(model);
        }
      }
    } finally {
      setInstallingPack(false);
    }
  };

  const finishWizard = async () => {
    stopAudioCheck();
    await onComplete();
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal-dialog"
      aria-labelledby="wizard-title"
      onClick={(e) => {
        if (e.target === dialogRef.current) {
          stopAudioCheck();
          onClose();
        }
      }}
      onCancel={(e) => {
        e.preventDefault();
        stopAudioCheck();
        onClose();
      }}
    >
      <div className="card-header" style={{ marginBottom: 14 }}>
        <h2 id="wizard-title" className="card-title">
          <Sparkles size={18} /> AuriTolk First-Run Setup ({step}/4)
        </h2>
        <span className="pill pill-accent">{capabilities.osLabel}</span>
      </div>

      {step === 1 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <p className="muted">
            Choose your preferred languages and privacy shield defaults. Everything stays 100% offline on this device.
          </p>
          <div className="grid-2">
            <label className="field">
              Your Native Language
              <select
                className="select"
                value={settings.defaultNativeLanguage}
                onChange={(e) => void onUpdateSettings({ defaultNativeLanguage: e.target.value })}
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </label>
            <label className="field">
              Default Translation Target
              <select
                className="select"
                value={settings.defaultTargetLanguage}
                onChange={(e) => void onUpdateSettings({ defaultTargetLanguage: e.target.value })}
              >
                {SUPPORTED_LANGUAGES.map((l) => (
                  <option key={l.code} value={l.code}>
                    {l.name} ({l.nativeName})
                  </option>
                ))}
              </select>
            </label>
          </div>
          <label className="control-row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.antiCaptureShield}
              onChange={(e) => void onUpdateSettings({ antiCaptureShield: e.target.checked })}
            />
            <span>
              <strong>Anti-Capture Privacy Shield</strong> — hides AuriTolk from screen-recorders &amp; snooping apps
            </span>
          </label>
          <label className="control-row" style={{ cursor: 'pointer' }}>
            <input
              type="checkbox"
              checked={settings.neutralTitles}
              onChange={(e) => void onUpdateSettings({ neutralTitles: e.target.checked })}
            />
            <span>
              <strong>Neutral Window &amp; Notification Titles</strong> — prevents other apps from reading meeting topics
            </span>
          </label>
        </div>
      )}

      {step === 2 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <h3 className="card-title">
            <ShieldCheck size={16} /> OS-Specific Audio &amp; Install Permissions
          </h3>
          {capabilities.platform === 'ios-pwa' && !capabilities.isStandalonePwa ? (
            <div className="segment-card pinned">
              <strong>Install AuriTolk on iPhone ($0, Never Expires):</strong>
              <p className="muted">
                Tap Safari&apos;s <strong>Share</strong> icon, then tap <strong>Add to Home Screen</strong>. Launching
                from your Home Screen unlocks persistent offline OPFS model storage and 1-tap iOS Shortcut widgets.
              </p>
            </div>
          ) : (
            <p className="muted">
              Detected <strong>{capabilities.osLabel}</strong>. Follow these one-time OS checks:
            </p>
          )}
          <ul style={{ margin: 0, paddingLeft: 18, display: 'flex', flexDirection: 'column', gap: 6, fontSize: '0.88rem' }}>
            {capabilities.supportsSystemLoopback ? (
              <>
                <li>Grant <strong>Microphone</strong> access so AuriTolk captures your voice (Channel A).</li>
                <li>
                  For <strong>Bluetooth Earbuds / Wired Earphones</strong>: grant System Audio Loopback
                  (macOS <em>Screen &amp; System Audio Recording</em> or Windows <em>WASAPI Loopback</em>) to capture
                  remote voices on Channel B.
                </li>
              </>
            ) : (
              <>
                <li>Allow <strong>Microphone</strong> permission when prompted for speaker &amp; face-to-face interpreting.</li>
                <li>
                  For calls on earbuds, use the zero-internet <strong>LAN QR Bridge</strong> tab to pair with your laptop.
                </li>
              </>
            )}
          </ul>
        </div>
      )}

      {step === 3 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div className="card-header">
            <h3 className="card-title">Recommended Offline Model Pack</h3>
            <span className="pill pill-ok">Tier: {tier}</span>
          </div>
          <p className="muted">
            Safe non-executable formats only (GGUF/ONNX/Native OS) with SHA-256 verification. Can be deleted cleanly anytime.
          </p>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {recommendedModels.map((model) => {
              const isInstalled = installedModelIds.has(model.id);
              return (
                <div key={model.id} className="segment-card">
                  <div className="segment-meta">
                    <strong>{model.name}</strong>
                    <span>
                      {formatBytes(model.sizeBytes)} · {model.format.toUpperCase()} ·{' '}
                      {isInstalled ? 'Ready' : 'Pending'}
                    </span>
                  </div>
                  <p className="muted">{model.description}</p>
                </div>
              );
            })}
          </div>
          <button
            type="button"
            className="btn btn-primary"
            disabled={installingPack}
            onClick={() => void installRecommendedPack()}
          >
            <CheckCircle2 size={16} />
            {installingPack ? 'Verifying & Registering Offline Pack...' : 'Install Recommended Offline Pack'}
          </button>
        </div>
      )}

      {step === 4 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <h3 className="card-title">
            <Headphones size={16} /> 10-Second Live Mic &amp; Earbud Check
          </h3>
          <p className="muted">
            Play the soft chime to confirm your earbuds or speakers, then test your microphone bar before your first real meeting.
          </p>
          <div className="control-row">
            <button type="button" className="btn" onClick={() => void playEarbudChime()}>
              <Volume2 size={16} /> Play Earbud Test Chime
            </button>
            {chimePlayed && <span className="pill pill-ok">Earbud output chime played</span>}
          </div>
          <div className="control-row">
            {!micActive ? (
              <button type="button" className="btn btn-primary" onClick={() => void startAudioCheck()}>
                <Mic size={16} /> Start Live Mic Check
              </button>
            ) : (
              <button type="button" className="btn btn-danger" onClick={stopAudioCheck}>
                Stop Mic Check
              </button>
            )}
            <div className="meter-track" aria-label="Live microphone level">
              <div className="meter-fill" style={{ width: `${Math.round(micLevel * 100)}%` }} />
            </div>
            <span className="muted">{micActive ? 'Listening (RAM only)...' : 'Idle'}</span>
          </div>
          {micError && <span className="pill pill-warn">{micError}</span>}
        </div>
      )}

      <div className="card-header" style={{ marginTop: 20 }}>
        <button
          type="button"
          className="btn"
          onClick={() => {
            stopAudioCheck();
            if (step > 1) setStep(step - 1);
            else onClose();
          }}
        >
          {step > 1 ? 'Back' : 'Skip for Now'}
        </button>
        {step < 4 ? (
          <button type="button" className="btn btn-primary" onClick={() => setStep(step + 1)}>
            Next Step
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={() => void finishWizard()}>
            Finish &amp; Open AuriTolk
          </button>
        )}
      </div>
    </dialog>
  );
}
