import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeftRight,
  BookOpen,
  Camera,
  Cpu,
  FileText,
  Languages,
  Lock,
  MoreHorizontal,
  Radio,
  RefreshCw,
  Shield,
  Wifi,
  X,
} from 'lucide-react';
import { registerAuriTolkSw, type SwController } from './pwa/registerSw';
import {
  DesktopTauriTtsAdapter,
  DesktopTauriVault,
  pushNativeFloatingCaption,
  subscribeNativeQuickActions,
  syncNativePrivacyShield,
  toggleNativeFloatingWindow,
} from './adapters/desktop-tauri/bridge';
import { detectPlatform, parseQuickActionRoute } from './adapters/platform';
import type { TtsAdapter, VaultAdapter } from './adapters/types';
import {
  AntiEchoGate,
  OfflineWebSpeechTtsAdapter,
  getAndroidNativeBridge,
} from './adapters/web-pwa/antiEchoTts';
import { OfflineFirstUpdaterAdapter } from './adapters/web-pwa/updater';
import { EncryptedWebVault } from './adapters/web-pwa/vault';
import { AppLockOverlay } from './components/AppLockOverlay';
import { FloatingCaptionsBar } from './components/FloatingCaptionsBar';
import {
  DEFAULT_PRIVACY_SETTINGS,
  type AppTab,
  type InstalledModelRecord,
  type MeetingSession,
  type OfflineModelSpec,
  type PrivacySettings,
  type StorageBreakdown,
  type TranscriptSegment,
  type WipeVerificationReport,
} from './core/types';
import { LanBridgeView } from './features/bridge/LanBridgeView';
import { CameraTranslateView } from './features/camera/CameraTranslateView';
import { GuidesView } from './features/guides/GuidesView';
import { OnboardingWizard } from './features/guides/OnboardingWizard';
import { HistoryView } from './features/history/HistoryView';
import { VoiceInterpreterView } from './features/interpreter/VoiceInterpreterView';
import { MeetingStudioView } from './features/meeting/MeetingStudioView';
import { ModelsPrivacyView } from './features/models/ModelsPrivacyView';
import { TextTranslateView } from './features/text/TextTranslateView';

const APP_VERSION = '0.4.0';

const NAV_ITEMS: Array<{ id: AppTab; label: string; shortLabel: string; icon: typeof Radio }> = [
  { id: 'interpreter', label: 'Voice Interpreter', shortLabel: 'Live', icon: ArrowLeftRight },
  { id: 'text', label: 'Text Translate', shortLabel: 'Text', icon: Languages },
  { id: 'camera', label: 'Camera Translate', shortLabel: 'Camera', icon: Camera },
  { id: 'meeting', label: 'Live Meeting', shortLabel: 'Meeting', icon: Radio },
  { id: 'history', label: 'History & Share', shortLabel: 'History', icon: FileText },
  { id: 'bridge', label: 'LAN QR Bridge', shortLabel: 'Bridge', icon: Wifi },
  { id: 'models', label: 'Models & Privacy', shortLabel: 'Privacy', icon: Cpu },
  { id: 'guides', label: 'Offline Guides', shortLabel: 'Guides', icon: BookOpen },
];

const PRIMARY_MOBILE_TAB_IDS: readonly AppTab[] = ['interpreter', 'text', 'camera', 'meeting'];
const MORE_MOBILE_TAB_IDS: readonly AppTab[] = ['history', 'bridge', 'models', 'guides'];

export function App() {
  const capabilities = useMemo(() => detectPlatform(), []);
  const vault: VaultAdapter = useMemo(
    () => (capabilities.isTauriNative ? new DesktopTauriVault() : new EncryptedWebVault()),
    [capabilities.isTauriNative],
  );
  const updater = useMemo(
    () =>
      new OfflineFirstUpdaterAdapter(
        'https://api.github.com/repos/Mahendraprabu888/auritolk/releases/latest',
      ),
    [],
  );
  const antiEchoGate = useMemo(() => new AntiEchoGate(200), []);
  const ttsAdapter: TtsAdapter = useMemo(
    () =>
      capabilities.isTauriNative &&
      (capabilities.platform === 'macos' || capabilities.platform === 'windows')
        ? new DesktopTauriTtsAdapter(antiEchoGate)
        : new OfflineWebSpeechTtsAdapter(antiEchoGate),
    [antiEchoGate, capabilities.isTauriNative, capabilities.platform],
  );

  const [activeTab, setActiveTab] = useState<AppTab>('meeting');
  const [settings, setSettings] = useState<PrivacySettings>(DEFAULT_PRIVACY_SETTINGS);
  const [meetings, setMeetings] = useState<MeetingSession[]>([]);
  const [installedModels, setInstalledModels] = useState<InstalledModelRecord[]>([]);
  const [storage, setStorage] = useState<StorageBreakdown>({
    meetingsBytes: 0,
    modelsBytes: 0,
    voicesBytes: 0,
    cacheBytes: 0,
    totalBytes: 0,
    meetingCount: 0,
    installedModelCount: 0,
    installedVoiceCount: 0,
  });

  const [wizardOpen, setWizardOpen] = useState(false);
  const [locked, setLocked] = useState(false);
  const [privacyBlurActive, setPrivacyBlurActive] = useState(false);
  const [floatingBarOpen, setFloatingBarOpen] = useState(false);
  const [latestCaption, setLatestCaption] = useState<TranscriptSegment | null>(null);
  const [meetingRecording, setMeetingRecording] = useState(false);
  const [liveRecording, setLiveRecording] = useState(false);
  const [moreDrawerOpen, setMoreDrawerOpen] = useState(false);
  const recordingActive = meetingRecording || liveRecording;

  const [meetingAutoStart, setMeetingAutoStart] = useState(0);
  const [interpreterAutoStart, setInterpreterAutoStart] = useState(0);
  const [bridgeScannerTrigger, setBridgeScannerTrigger] = useState(0);
  const [historyLatestTrigger, setHistoryLatestTrigger] = useState(0);

  const [pwaUpdateReady, setPwaUpdateReady] = useState(false);
  const swControllerRef = useRef<SwController | null>(null);

  const refreshVaultState = useCallback(async () => {
    const [loadedSettings, loadedMeetings, loadedModels, breakdown] = await Promise.all([
      vault.loadSettings(),
      vault.listMeetings(),
      vault.listInstalledModels(),
      vault.inspectStorage(),
    ]);
    setSettings(loadedSettings);
    setMeetings(loadedMeetings);
    setInstalledModels(loadedModels);
    setStorage(breakdown);
    return loadedSettings;
  }, [vault]);

  useEffect(() => {
    void refreshVaultState().then((loaded) => {
      if (loaded.appLockEnabled && loaded.appLockPinHash && loaded.appLockSalt) {
        setLocked(true);
      }
      if (!loaded.onboardingCompleted) {
        setWizardOpen(true);
      }
    });
  }, [refreshVaultState]);

  // Handle PWA Service Worker silent background update toast (web/iPhone PWA only; native Tauri bundles offline assets)
  useEffect(() => {
    if (capabilities.isTauriNative) return;
    swControllerRef.current = registerAuriTolkSw(() => setPwaUpdateReady(true));
  }, [capabilities.isTauriNative]);

  const applyQuickAction = useCallback((actionName: string) => {
    const route = parseQuickActionRoute(`?quick=${encodeURIComponent(actionName)}`);
    if (!route) return;
    setActiveTab(route.tab);
    if (route.tab === 'meeting' && route.autoStart) setMeetingAutoStart((c) => c + 1);
    if (route.tab === 'interpreter' && route.autoStart) setInterpreterAutoStart((c) => c + 1);
    if (route.tab === 'bridge' && route.openScanner) setBridgeScannerTrigger((c) => c + 1);
    if (route.tab === 'history' && route.openLatest) setHistoryLatestTrigger((c) => c + 1);
  }, []);

  // Resolve Widget & iPhone Shortcut deep links (/?quick=meeting|interpreter|bridge|latest) and Android Widget intents
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const urlRoute = parseQuickActionRoute(window.location.search);
    if (urlRoute) {
      setActiveTab(urlRoute.tab);
      if (urlRoute.tab === 'meeting' && urlRoute.autoStart) setMeetingAutoStart((c) => c + 1);
      if (urlRoute.tab === 'interpreter' && urlRoute.autoStart) setInterpreterAutoStart((c) => c + 1);
      if (urlRoute.tab === 'bridge' && urlRoute.openScanner) setBridgeScannerTrigger((c) => c + 1);
      if (urlRoute.tab === 'history' && urlRoute.openLatest) setHistoryLatestTrigger((c) => c + 1);
    }

    const pendingAndroidQuick = getAndroidNativeBridge()?.consumePendingQuickAction?.();
    if (pendingAndroidQuick) {
      applyQuickAction(pendingAndroidQuick);
    }

    const onAndroidQuick = (event: Event) => {
      const detail = (event as CustomEvent<string>).detail;
      if (typeof detail === 'string' && detail.trim()) {
        applyQuickAction(detail.trim());
      }
    };
    window.addEventListener('auritolk-quick-action', onAndroidQuick);
    return () => window.removeEventListener('auritolk-quick-action', onAndroidQuick);
  }, [applyQuickAction]);

  // Neutral Window Title & Native Desktop Anti-Capture Shield sync
  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (settings.neutralTitles) {
      document.title = recordingActive ? 'AuriTolk — Active' : 'AuriTolk';
    } else {
      document.title = `AuriTolk — ${NAV_ITEMS.find((i) => i.id === activeTab)?.label ?? 'Workspace'}`;
    }
    if (capabilities.isTauriNative) {
      void syncNativePrivacyShield(
        settings.antiCaptureShield,
        settings.neutralTitles && recordingActive,
      );
    }
  }, [settings.neutralTitles, settings.antiCaptureShield, recordingActive, activeTab, capabilities.isTauriNative]);

  // Listen to native macOS Menu Bar / Windows System Tray & Global Hotkey quick actions
  useEffect(() => {
    if (!capabilities.isTauriNative) return;
    let cleanup: (() => void) | null = null;
    void subscribeNativeQuickActions((action) => {
      if (action === 'meeting') {
        setActiveTab('meeting');
        setMeetingAutoStart((c) => c + 1);
      } else if (action === 'interpreter') {
        setActiveTab('interpreter');
        setInterpreterAutoStart((c) => c + 1);
      }
    }).then((unlisten) => {
      cleanup = unlisten;
    });
    return () => cleanup?.();
  }, [capabilities.isTauriNative]);

  // Mirror latest caption into the native Always-on-Top Floating Subtitles window when running on Desktop
  useEffect(() => {
    if (!capabilities.isTauriNative) return;
    void pushNativeFloatingCaption(latestCaption);
  }, [latestCaption, capabilities.isTauriNative]);

  // iOS / Web Privacy Blur Curtain when entering App Switcher or background tab
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const onVisibility = () => {
      if (settings.antiCaptureShield && document.visibilityState === 'hidden') {
        setPrivacyBlurActive(true);
      } else {
        setPrivacyBlurActive(false);
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [settings.antiCaptureShield]);

  // Global desktop quick shortcut: Cmd+Shift+M / Ctrl+Shift+M
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        setActiveTab('meeting');
        setMeetingAutoStart((c) => c + 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const handleUpdateSettings = async (patch: Partial<PrivacySettings>) => {
    const next: PrivacySettings = { ...settings, ...patch };
    setSettings(next);
    await vault.saveSettings(next);
    setStorage(await vault.inspectStorage());
  };

  const handleSessionSaved = async (session: MeetingSession) => {
    await vault.saveMeeting(session);
    await refreshVaultState();
  };

  const handleDeleteMeeting = async (id: string) => {
    await vault.deleteMeeting(id);
    await refreshVaultState();
  };

  const handleInstallModel = async (model: OfflineModelSpec) => {
    await vault.installModelRecord(model);
    await refreshVaultState();
  };

  const handleDeleteModel = async (modelId: string) => {
    await vault.deleteModelRecord(modelId);
    await refreshVaultState();
  };

  const handleWipeEverything = async (): Promise<WipeVerificationReport> => {
    getAndroidNativeBridge()?.wipeLanguagePacks?.();
    const report = await vault.wipeEverything();
    setLatestCaption(null);
    setLocked(false);
    await refreshVaultState();
    return report;
  };

  const installedModelIds = useMemo(
    () => new Set(installedModels.map((m) => m.modelId)),
    [installedModels],
  );

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="brand-row">
          <div className="brand-badge" aria-hidden="true">
            <Shield size={19} />
          </div>
          <div>
            <p className="brand-title">AuriTolk</p>
            <p className="brand-sub">100% Offline · v{APP_VERSION}</p>
          </div>
        </div>

        <nav className="nav-list">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                className="nav-btn"
                aria-current={activeTab === item.id ? 'page' : undefined}
                onClick={() => setActiveTab(item.id)}
              >
                <Icon size={17} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="sidebar-footer">
          <strong style={{ color: 'var(--text)' }}>{capabilities.osLabel}</strong>
          <span>Zero Cloud · AES-256-GCM Vault</span>
          <span>Hotkey: Cmd/Ctrl + Shift + M</span>
        </div>
      </aside>

      <main className="main-area">
        <div className="main-container">
          <header className="top-status-strip">
            <div className="pill-group">
              <span className="pill pill-ok">
                <Shield size={13} /> 100% Offline On-Device
              </span>
              {settings.antiCaptureShield && (
                <span className="pill pill-accent">Anti-Capture Shield ON</span>
              )}
              {recordingActive && <span className="pill pill-warn">Live Audio Active (RAM Only)</span>}
            </div>
            <div className="pill-group">
              {settings.appLockEnabled && (
                <button type="button" className="btn btn-sm" onClick={() => setLocked(true)}>
                  <Lock size={13} /> Lock
                </button>
              )}
              <span className="pill">
                {meetings.length === 1 ? '1 Encrypted Session' : `${meetings.length} Encrypted Sessions`}
              </span>
            </div>
          </header>

          {/* Keep Live Meeting Studio & Live Voice Translate mounted so tab switching never drops active sessions */}
          <div className="tab-panel" hidden={activeTab !== 'meeting'}>
            <MeetingStudioView
              capabilities={capabilities}
              settings={settings}
              ttsAdapter={ttsAdapter}
              antiEchoGate={antiEchoGate}
              autoStartTrigger={meetingAutoStart}
              floatingBarOpen={floatingBarOpen}
              onToggleFloatingBar={() => {
                const next = !floatingBarOpen;
                setFloatingBarOpen(next);
                if (capabilities.isTauriNative && capabilities.supportsFloatingOverlay) {
                  void toggleNativeFloatingWindow(next);
                }
              }}
              onLatestCaptionChange={setLatestCaption}
              onSessionSaved={handleSessionSaved}
              onRecordingStateChange={setMeetingRecording}
            />
          </div>

          <div className="tab-panel" hidden={activeTab !== 'interpreter'}>
            <VoiceInterpreterView
              settings={settings}
              ttsAdapter={ttsAdapter}
              antiEchoGate={antiEchoGate}
              autoStartTrigger={interpreterAutoStart}
              onUpdateSettings={handleUpdateSettings}
              onSessionSaved={handleSessionSaved}
              onRecordingStateChange={setLiveRecording}
            />
          </div>

          {activeTab === 'text' && (
            <TextTranslateView
              settings={settings}
              ttsAdapter={ttsAdapter}
              onSessionSaved={handleSessionSaved}
            />
          )}

          {activeTab === 'camera' && (
            <CameraTranslateView
              settings={settings}
              ttsAdapter={ttsAdapter}
              onSessionSaved={handleSessionSaved}
            />
          )}

          {activeTab === 'history' && (
            <HistoryView
              meetings={meetings}
              settings={settings}
              autoSelectLatestTrigger={historyLatestTrigger}
              onDeleteMeeting={handleDeleteMeeting}
            />
          )}

          {activeTab === 'bridge' && (
            <LanBridgeView autoFocusScannerTrigger={bridgeScannerTrigger} />
          )}

          {activeTab === 'models' && (
            <ModelsPrivacyView
              capabilities={capabilities}
              settings={settings}
              installedModels={installedModels}
              storage={storage}
              recordingActive={recordingActive}
              onInstallModel={handleInstallModel}
              onDeleteModel={handleDeleteModel}
              onUpdateSettings={handleUpdateSettings}
              onWipeEverything={handleWipeEverything}
              onCheckUpdates={() => updater.checkForUpdates(APP_VERSION)}
              onLockNow={() => setLocked(true)}
              onRefreshStorage={refreshVaultState}
            />
          )}

          {activeTab === 'guides' && (
            <GuidesView
              capabilities={capabilities}
              onRerunWizard={() => setWizardOpen(true)}
            />
          )}
        </div>
      </main>

      <nav className="bottom-nav" aria-label="Mobile navigation">
        {PRIMARY_MOBILE_TAB_IDS.map((tabId) => {
          const item = NAV_ITEMS.find((n) => n.id === tabId)!;
          const Icon = item.icon;
          return (
            <button
              key={item.id}
              type="button"
              className="bottom-nav-btn"
              aria-current={activeTab === item.id ? 'page' : undefined}
              onClick={() => {
                setMoreDrawerOpen(false);
                setActiveTab(item.id);
              }}
            >
              <Icon size={18} />
              <span>{item.shortLabel}</span>
            </button>
          );
        })}
        <button
          type="button"
          className="bottom-nav-btn"
          aria-expanded={moreDrawerOpen}
          aria-current={MORE_MOBILE_TAB_IDS.includes(activeTab) ? 'page' : undefined}
          onClick={() => setMoreDrawerOpen((open) => !open)}
        >
          <MoreHorizontal size={18} />
          <span>More</span>
        </button>
      </nav>

      {moreDrawerOpen && (
        <div
          className="more-drawer-backdrop"
          role="presentation"
          onClick={() => setMoreDrawerOpen(false)}
        >
          <div
            className="more-drawer"
            role="dialog"
            aria-label="More AuriTolk tools"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="segment-meta" style={{ marginBottom: 10 }}>
              <strong style={{ fontSize: '0.95rem' }}>More Tools &amp; Privacy</strong>
              <button
                type="button"
                className="btn btn-sm"
                aria-label="Close more menu"
                onClick={() => setMoreDrawerOpen(false)}
              >
                <X size={14} /> Close
              </button>
            </div>
            <div className="more-drawer-grid">
              {MORE_MOBILE_TAB_IDS.map((tabId) => {
                const item = NAV_ITEMS.find((n) => n.id === tabId)!;
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`more-drawer-item ${activeTab === item.id ? 'active' : ''}`}
                    onClick={() => {
                      setActiveTab(item.id);
                      setMoreDrawerOpen(false);
                    }}
                  >
                    <Icon size={18} />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <FloatingCaptionsBar
        open={floatingBarOpen}
        antiCaptureEnabled={settings.antiCaptureShield}
        latestSegment={latestCaption}
        onClose={() => setFloatingBarOpen(false)}
      />

      <OnboardingWizard
        open={wizardOpen}
        capabilities={capabilities}
        settings={settings}
        installedModelIds={installedModelIds}
        onUpdateSettings={handleUpdateSettings}
        onInstallModel={handleInstallModel}
        onComplete={async () => {
          await handleUpdateSettings({ onboardingCompleted: true });
          setWizardOpen(false);
        }}
        onClose={() => setWizardOpen(false)}
      />

      {locked && settings.appLockPinHash && settings.appLockSalt && (
        <AppLockOverlay
          expectedHash={settings.appLockPinHash}
          salt={settings.appLockSalt}
          onUnlock={() => setLocked(false)}
        />
      )}

      {privacyBlurActive && (
        <div className="privacy-curtain" aria-hidden="true">
          <div>
            <Shield size={42} color="#38bdf8" />
            <h2>AuriTolk Privacy Shield</h2>
            <p className="muted">Content hidden while in background or App Switcher.</p>
          </div>
        </div>
      )}

      {pwaUpdateReady && (
        <div className="update-toast" role="status">
          <RefreshCw size={16} color="#38bdf8" />
          <span>New AuriTolk update ready (cached models preserved).</span>
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={() => void swControllerRef.current?.applyUpdate()}
          >
            Tap to Reload
          </button>
        </div>
      )}
    </div>
  );
}
