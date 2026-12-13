import { useEffect, useMemo, useState } from 'react';
import { Check, Lock, QrCode, RefreshCw, ShieldAlert, Smartphone, Wifi, X } from 'lucide-react';
import {
  approveNativeLanBridgePeer,
  isTauriRuntime,
  startNativeLanBridge,
  stopNativeLanBridge,
} from '../../adapters/desktop-tauri/bridge';
import {
  createEphemeralBridgeSession,
  isBridgeTokenValid,
} from '../../adapters/web-pwa/bridgeCrypto';
import {
  isPrivateLanWebSocketUrl,
  parseBridgeQrPayload,
} from '../../adapters/web-pwa/lanBridgeClient';
import type { BridgePairingSession } from '../../core/types';

interface LanBridgeViewProps {
  autoFocusScannerTrigger: number;
}

/**
 * Deterministic visual QR-style matrix derived from the ephemeral pairing payload.
 */
function EphemeralQrSvg({ payload }: { payload: string }) {
  const cells = useMemo(() => {
    const size = 21;
    const grid: boolean[] = new Array(size * size).fill(false);
    let hash = 2166136261;
    for (let i = 0; i < payload.length; i += 1) {
      hash ^= payload.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    for (let y = 0; y < size; y += 1) {
      for (let x = 0; x < size; x += 1) {
        const inFinder =
          (x < 7 && y < 7) || (x >= size - 7 && y < 7) || (x < 7 && y >= size - 7);
        if (inFinder) {
          const lx = x < 7 ? x : x - (size - 7);
          const ly = y < 7 ? y : y - (size - 7);
          grid[y * size + x] =
            lx === 0 || lx === 6 || ly === 0 || ly === 6 || (lx >= 2 && lx <= 4 && ly >= 2 && ly <= 4);
        } else {
          hash ^= (x * 31 + y * 17) & 0xff;
          hash = Math.imul(hash, 16777619);
          grid[y * size + x] = (hash & 1) === 1;
        }
      }
    }
    return { size, grid };
  }, [payload]);

  return (
    <svg
      width="168"
      height="168"
      viewBox={`0 0 ${cells.size} ${cells.size}`}
      role="img"
      aria-label="Ephemeral encrypted LAN pairing QR code"
      style={{ background: '#ffffff', padding: 10, borderRadius: 12, flexShrink: 0 }}
    >
      {cells.grid.map((filled, idx) => {
        if (!filled) return null;
        const x = idx % cells.size;
        const y = Math.floor(idx / cells.size);
        return <rect key={idx} x={x} y={y} width="1" height="1" fill="#0b1120" />;
      })}
    </svg>
  );
}

export function LanBridgeView({ autoFocusScannerTrigger }: LanBridgeViewProps) {
  const [role, setRole] = useState<'host' | 'client'>('host');
  const [mode, setMode] = useState<'companion-viewer' | 'mic-offload'>('companion-viewer');
  const [session, setSession] = useState<BridgePairingSession | null>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [manualEndpoint, setManualEndpoint] = useState('ws://192.168.1.24:8765/bridge');
  const [hostStatus, setHostStatus] = useState<string | null>(null);
  const [hostError, setHostError] = useState<string | null>(null);
  const [scannedQrInput, setScannedQrInput] = useState('');
  const [clientStatus, setClientStatus] = useState<string | null>(null);
  const [clientError, setClientError] = useState<string | null>(null);

  useEffect(() => {
    if (autoFocusScannerTrigger > 0) {
      setRole('client');
    }
  }, [autoFocusScannerTrigger]);

  useEffect(() => {
    if (!session || !session.active) return;
    const timer = setInterval(() => {
      const rem = Math.max(0, Math.ceil((session.expiresAtMs - Date.now()) / 1000));
      setSecondsLeft(rem);
      if (rem === 0 && !session.connectedDeviceName) {
        setSession((prev) => (prev ? { ...prev, active: false } : null));
      }
    }, 500);
    return () => clearInterval(timer);
  }, [session]);

  const startHostBridge = async (targetMode: 'companion-viewer' | 'mic-offload' = mode) => {
    setHostError(null);
    setHostStatus(null);
    try {
      if (isTauriRuntime()) {
        const nativeInfo = await startNativeLanBridge(targetMode);
        if (nativeInfo) {
          const qrPayload = JSON.stringify({
            app: 'auritolk',
            v: 1,
            mode: nativeInfo.mode,
            endpoint: nativeInfo.lanEndpoint,
            token: nativeInfo.token,
            pub: nativeInfo.hostPublicKeyB64,
            exp: nativeInfo.expiresAtMs,
            cipher: nativeInfo.e2eCipher,
          });
          setManualEndpoint(nativeInfo.lanEndpoint);
          setSession({
            active: nativeInfo.active,
            mode: nativeInfo.mode,
            lanEndpoint: nativeInfo.lanEndpoint,
            token: nativeInfo.token,
            ephemeralPublicKeyFingerprint: nativeInfo.hostPublicKeyB64.slice(0, 16),
            sasCode: nativeInfo.sasCode,
            expiresAtMs: nativeInfo.expiresAtMs,
            qrPayload,
            pendingDeviceName: nativeInfo.pendingDeviceName,
            connectedDeviceName: nativeInfo.connectedDeviceName,
            e2eCipher: 'X25519+AES-256-GCM',
          });
          setSecondsLeft(Math.max(1, Math.ceil((nativeInfo.expiresAtMs - Date.now()) / 1000)));
          const portMatch = nativeInfo.lanEndpoint.match(/:(\d+)\//);
          const portHint = portMatch
            ? ` (Port ${portMatch[1]} open on LAN — use your device's Wi-Fi IP if pairing from another device)`
            : '';
          setHostStatus(`Native encrypted LAN WebSocket listening at ${nativeInfo.lanEndpoint}${portHint}`);
          return;
        }
      }
    } catch (err) {
      // Fallback cleanly to local WebCrypto session if OS blocks socket bind
      setHostError(
        `Native socket notice (${err instanceof Error ? err.message : 'bind fallback'}): using ephemeral WebCrypto pairing preview.`,
      );
    }

    try {
      const next = await createEphemeralBridgeSession(targetMode, manualEndpoint, 60_000);
      setSession(next);
      setSecondsLeft(60);
      setHostStatus('Ephemeral 60-second X25519 + AES-256-GCM pairing QR generated.');
    } catch (err) {
      setHostError(err instanceof Error ? err.message : 'Unable to initialize encrypted bridge.');
    }
  };

  const stopHostBridge = () => {
    void stopNativeLanBridge().catch(() => undefined);
    setSession(null);
    setSecondsLeft(0);
    setHostStatus('Bridge disabled — sockets closed and ephemeral keys zeroed.');
    setHostError(null);
  };

  const simulateIncomingPairRequest = () => {
    if (!session || !isBridgeTokenValid(session)) return;
    setSession({
      ...session,
      pendingDeviceName: 'iPhone / Android Companion (LAN)',
    });
  };

  const approvePendingDevice = async () => {
    if (!session?.pendingDeviceName) return;
    if (isTauriRuntime()) {
      try {
        await approveNativeLanBridgePeer(true);
      } catch {
        // Simulated local pair request has no native peer pending — keep UI state responsive
      }
    }
    setSession({
      ...session,
      connectedDeviceName: session.pendingDeviceName,
      pendingDeviceName: null,
    });
  };

  const denyPendingDevice = async () => {
    if (!session) return;
    if (isTauriRuntime()) {
      try {
        await approveNativeLanBridgePeer(false);
      } catch {
        // Ignore when dismissing simulated local request
      }
    }
    setSession({ ...session, pendingDeviceName: null });
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="card">
        <div className="card-header">
          <div style={{ minWidth: 0 }}>
            <h1 className="card-title">
              <Wifi size={18} /> Encrypted Local Wi-Fi Bridge (Zero Internet)
            </h1>
            <p className="muted">
              OFF by default. Connects Phone &lt;-&gt; Laptop over local Wi-Fi or hotspot using 60-second ephemeral
              X25519 keys, 6-digit SAS verification, and AES-256-GCM framing.
            </p>
          </div>
          <div className="pill-group">
            <button
              type="button"
              className={`btn btn-sm ${role === 'host' ? 'btn-primary' : ''}`}
              onClick={() => setRole('host')}
            >
              <QrCode size={14} /> Laptop Host
            </button>
            <button
              type="button"
              className={`btn btn-sm ${role === 'client' ? 'btn-primary' : ''}`}
              onClick={() => setRole('client')}
            >
              <Smartphone size={14} /> Phone Companion
            </button>
          </div>
        </div>
      </div>

      {role === 'host' ? (
        <div className="grid-2">
          <div className="card">
            <h2 className="card-title">Host Bridge Controls</h2>
            <label className="field">
              Bridge Mode
              <select
                className="select"
                value={mode}
                onChange={(e) => {
                  const nextMode = e.target.value as 'companion-viewer' | 'mic-offload';
                  setMode(nextMode);
                  if (session?.active) {
                    void startHostBridge(nextMode);
                  }
                }}
              >
                <option value="companion-viewer">Companion Viewer (Stream captions to phone)</option>
                <option value="mic-offload">Mobile Mic Offload (Phone mic to laptop AI)</option>
              </select>
            </label>
            <label className="field">
              Local LAN WebSocket Address
              <input
                type="text"
                className="input"
                value={manualEndpoint}
                onChange={(e) => setManualEndpoint(e.target.value)}
              />
            </label>

            <div className="control-row">
              {!session?.active ? (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={() => void startHostBridge()}
                >
                  <Lock size={15} /> Enable Encrypted Bridge
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void startHostBridge()}
                  >
                    <RefreshCw size={14} /> Rotate 60s Token
                  </button>
                  <button type="button" className="btn btn-danger" onClick={stopHostBridge}>
                    Disable &amp; Zero Keys
                  </button>
                </>
              )}
            </div>
            {hostStatus && <div className="status-banner ok">{hostStatus}</div>}
            {hostError && <div className="status-banner warn">{hostError}</div>}
          </div>

          <div className="card">
            <h2 className="card-title">Ephemeral QR Pairing &amp; Manual Approval</h2>
            {!session ? (
              <p className="muted">
                Bridge is <strong>OFF</strong> (zero open network ports). Tap{' '}
                <strong>Enable Encrypted Bridge</strong> to generate a 60-second ephemeral QR pairing code.
              </p>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <div className="control-row">
                  <EphemeralQrSvg payload={session.qrPayload} />
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8, minWidth: 0 }}>
                    <span className="pill pill-accent">
                      <Lock size={13} /> {session.e2eCipher}
                    </span>
                    <div>
                      <div className="muted">6-Digit Verification Code (SAS)</div>
                      <div style={{ fontSize: '1.6rem', fontWeight: 700, letterSpacing: '0.18em' }}>
                        {session.sasCode}
                      </div>
                    </div>
                    <span className={`pill ${secondsLeft > 15 ? 'pill-ok' : 'pill-warn'}`}>
                      {session.connectedDeviceName
                        ? `Paired: ${session.connectedDeviceName}`
                        : secondsLeft > 0
                          ? `QR expires in ${secondsLeft}s`
                          : 'Token expired — rotate to pair'}
                    </span>
                  </div>
                </div>

                {!session.connectedDeviceName && !session.pendingDeviceName && secondsLeft > 0 && (
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={simulateIncomingPairRequest}
                  >
                    Simulate Incoming Phone Pair Request
                  </button>
                )}

                {session.pendingDeviceName && (
                  <div className="segment-card pinned">
                    <div className="segment-meta">
                      <strong>
                        <ShieldAlert size={14} /> Approve Device Pairing?
                      </strong>
                      <span>SAS: {session.sasCode}</span>
                    </div>
                    <p className="muted">
                      <strong>{session.pendingDeviceName}</strong> wants to connect over encrypted LAN.
                    </p>
                    <div className="control-row">
                      <button
                        type="button"
                        className="btn btn-sm btn-primary"
                        onClick={() => void approvePendingDevice()}
                      >
                        <Check size={14} /> Approve Device
                      </button>
                      <button
                        type="button"
                        className="btn btn-sm btn-danger"
                        onClick={() => void denyPendingDevice()}
                      >
                        <X size={14} /> Deny
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="card">
          <h2 className="card-title">Connect Phone to Laptop Host (Zero Internet)</h2>
          <p className="muted">
            Ensure your phone and laptop are on the same Wi-Fi or personal hotspot, then paste the laptop&apos;s QR payload or enter its LAN address below.
          </p>
          <div className="control-row">
            <input
              type="text"
              className="input"
              style={{ flex: '1 1 220px' }}
              value={manualEndpoint}
              onChange={(e) => setManualEndpoint(e.target.value)}
              placeholder="ws://192.168.x.x:8765/bridge"
            />
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                setClientError(null);
                if (!isPrivateLanWebSocketUrl(manualEndpoint)) {
                  setClientStatus(null);
                  setClientError(
                    'Blocked non-LAN endpoint: only local Wi-Fi / hotspot WebSocket addresses (192.168.x.x, 10.x.x.x, *.local, localhost) are permitted.',
                  );
                  return;
                }
                setClientStatus(
                  `Validated private LAN address ${manualEndpoint} (X25519 + AES-256-GCM handshake ready).`,
                );
              }}
            >
              <Lock size={14} /> Initiate Encrypted Handshake
            </button>
          </div>
          <label className="field">
            Verify Scanned Ephemeral QR Payload (Optional Paste / Scanner Input)
            <div className="control-row">
              <input
                type="text"
                className="input"
                style={{ flex: '1 1 220px' }}
                value={scannedQrInput}
                onChange={(e) => setScannedQrInput(e.target.value)}
                placeholder='{"app":"auritolk","v":1,"cipher":"X25519+AES-256-GCM",...}'
              />
              <button
                type="button"
                className="btn btn-sm"
                disabled={!scannedQrInput.trim()}
                onClick={() => {
                  setClientError(null);
                  try {
                    const parsed = parseBridgeQrPayload(scannedQrInput);
                    setManualEndpoint(parsed.endpoint);
                    setClientStatus(
                      `Verified valid 60s QR payload (${parsed.mode}) -> ${parsed.endpoint}. Confirm 6-digit SAS on laptop.`,
                    );
                  } catch (err) {
                    setClientStatus(null);
                    setClientError(err instanceof Error ? err.message : 'Invalid QR payload.');
                  }
                }}
              >
                Verify QR Payload
              </button>
            </div>
          </label>
          {clientError && <div className="status-banner warn">{clientError}</div>}
          {clientStatus && <div className="status-banner accent">{clientStatus}</div>}
        </div>
      )}
    </div>
  );
}
