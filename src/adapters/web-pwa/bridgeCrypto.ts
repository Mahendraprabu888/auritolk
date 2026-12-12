import type { BridgePairingSession } from '../../core/types';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Generates an ephemeral 60-second Local Wi-Fi Bridge pairing token, key fingerprint,
 * and 6-digit Short Authentication String (SAS) verification code.
 * In Phase 2/3, the Rust Tauri backend binds this session over local LAN WebSocket.
 */
export async function createEphemeralBridgeSession(
  mode: 'companion-viewer' | 'mic-offload',
  lanEndpoint = 'ws://192.168.1.24:8765/bridge',
  ttlMs = 60_000,
): Promise<BridgePairingSession> {
  const tokenBytes = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(16)));
  const pubKeyBytes = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(32)));
  const sasBytes = crypto.getRandomValues(new Uint8Array(new ArrayBuffer(4)));

  const token = toHex(tokenBytes);
  const pubFingerprint = toHex(pubKeyBytes).slice(0, 16).toUpperCase();
  const sasNumber =
    (((sasBytes[0] ?? 0) << 24) |
      ((sasBytes[1] ?? 0) << 16) |
      ((sasBytes[2] ?? 0) << 8) |
      (sasBytes[3] ?? 0)) >>>
    0;
  const sasCode = String(sasNumber % 1_000_000).padStart(6, '0');
  const expiresAtMs = Date.now() + ttlMs;

  const qrPayload = JSON.stringify({
    app: 'auritolk',
    v: 1,
    cipher: 'X25519+AES-256-GCM',
    endpoint: lanEndpoint,
    mode,
    token,
    fp: pubFingerprint,
    exp: expiresAtMs,
  });

  return {
    active: true,
    mode,
    token,
    ephemeralPublicKeyFingerprint: pubFingerprint,
    sasCode,
    lanEndpoint,
    qrPayload,
    expiresAtMs,
    pendingDeviceName: null,
    connectedDeviceName: null,
    e2eCipher: 'X25519+AES-256-GCM',
  };
}

export function isBridgeTokenValid(session: BridgePairingSession, nowMs = Date.now()): boolean {
  return session.active && nowMs < session.expiresAtMs;
}
