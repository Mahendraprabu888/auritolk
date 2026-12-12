use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use hkdf::Hkdf;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::Sha256;
use std::sync::{Arc, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};
use thiserror::Error;
use tokio::net::TcpListener;
use tokio::sync::oneshot;
use x25519_dalek::{PublicKey, StaticSecret};
use zeroize::Zeroizing;

#[derive(Debug, Error)]
pub enum BridgeError {
    #[error("Bridge is currently disabled")]
    Disabled,
    #[error("Pairing token expired (60s TTL exceeded)")]
    TokenExpired,
    #[error("Pairing token mismatch")]
    InvalidToken,
    #[error("Peer device was denied by host")]
    PeerDenied,
    #[error("Cryptographic operation failed (tampered or invalid frame)")]
    CryptoFailed,
    #[error("Replay counter violation detected")]
    ReplayDetected,
    #[error("Network bind error: {0}")]
    Network(String),
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "kebab-case")]
pub enum BridgeMode {
    CompanionViewer,
    MicOffload,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HostBridgeInfo {
    pub active: bool,
    pub mode: BridgeMode,
    pub lan_endpoint: String,
    pub token: String,
    pub host_public_key_b64: String,
    pub sas_code: String,
    pub expires_at_ms: u64,
    pub pending_device_name: Option<String>,
    pub connected_device_name: Option<String>,
    pub e2e_cipher: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EncryptedBridgeFrame {
    pub seq: u64,
    pub iv_b64: String,
    pub ct_b64: String,
}

/// Authenticated E2E session key derived via X25519 + HKDF-SHA256.
/// Automatically zeroizes key bytes on drop.
pub struct BridgeTunnelCipher {
    session_key: Zeroizing<[u8; 32]>,
    sas_code: String,
    tx_seq: u64,
    rx_max_seq: u64,
}

impl BridgeTunnelCipher {
    /// Derives a symmetric AES-256-GCM key and 6-digit Short Authentication String (SAS)
    /// from an X25519 shared secret + one-time pairing token transcript.
    pub fn derive_from_x25519(
        local_secret: &StaticSecret,
        remote_public: &PublicKey,
        pairing_token: &str,
    ) -> Result<Self, BridgeError> {
        let shared = local_secret.diffie_hellman(remote_public);
        let hk = Hkdf::<Sha256>::new(Some(pairing_token.as_bytes()), shared.as_bytes());

        let mut okm = Zeroizing::new([0u8; 36]);
        hk.expand(b"auritolk-lan-bridge-v1", &mut *okm)
            .map_err(|_| BridgeError::CryptoFailed)?;

        let mut key = Zeroizing::new([0u8; 32]);
        key.copy_from_slice(&okm[0..32]);

        let sas_num = u32::from_be_bytes([okm[32], okm[33], okm[34], okm[35]]) % 1_000_000;
        let sas_code = format!("{sas_num:06}");

        Ok(Self {
            session_key: key,
            sas_code,
            tx_seq: 0,
            rx_max_seq: 0,
        })
    }

    pub fn sas_code(&self) -> &str {
        &self.sas_code
    }

    /// Encrypts an audio/caption payload with monotonic replay sequence counter.
    pub fn seal(&mut self, plaintext: &[u8]) -> Result<EncryptedBridgeFrame, BridgeError> {
        self.tx_seq = self.tx_seq.checked_add(1).ok_or(BridgeError::CryptoFailed)?;
        let cipher =
            Aes256Gcm::new_from_slice(&*self.session_key).map_err(|_| BridgeError::CryptoFailed)?;

        let mut iv = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut iv);
        // Bind sequence number into nonce prefix to guarantee uniqueness + replay checks
        iv[0..8].copy_from_slice(&self.tx_seq.to_be_bytes());

        let ct = cipher
            .encrypt(Nonce::from_slice(&iv), plaintext)
            .map_err(|_| BridgeError::CryptoFailed)?;

        Ok(EncryptedBridgeFrame {
            seq: self.tx_seq,
            iv_b64: B64.encode(iv),
            ct_b64: B64.encode(ct),
        })
    }

    /// Decrypts and authenticates an incoming frame, rejecting tampered bytes or replayed sequence IDs.
    pub fn open(&mut self, frame: &EncryptedBridgeFrame) -> Result<Vec<u8>, BridgeError> {
        if frame.seq <= self.rx_max_seq {
            return Err(BridgeError::ReplayDetected);
        }
        let iv = B64
            .decode(&frame.iv_b64)
            .map_err(|_| BridgeError::CryptoFailed)?;
        let ct = B64
            .decode(&frame.ct_b64)
            .map_err(|_| BridgeError::CryptoFailed)?;
        if iv.len() != 12 {
            return Err(BridgeError::CryptoFailed);
        }
        // Verify nonce prefix matches declared sequence number
        if &iv[0..8] != &frame.seq.to_be_bytes() {
            return Err(BridgeError::CryptoFailed);
        }

        let cipher =
            Aes256Gcm::new_from_slice(&*self.session_key).map_err(|_| BridgeError::CryptoFailed)?;
        let pt = cipher
            .decrypt(Nonce::from_slice(&iv), ct.as_ref())
            .map_err(|_| BridgeError::CryptoFailed)?;

        self.rx_max_seq = frame.seq;
        Ok(pt)
    }
}

struct ActiveBridgeSession {
    info: HostBridgeInfo,
    host_secret: StaticSecret,
    tunnel: Option<BridgeTunnelCipher>,
    shutdown_tx: Option<oneshot::Sender<()>>,
}

/// Manages the ephemeral Local Wi-Fi WebSocket Bridge.
/// Strictly OFF by default (zero open sockets until explicitly started by the user).
#[derive(Clone, Default)]
pub struct LanBridgeManager {
    inner: Arc<Mutex<Option<ActiveBridgeSession>>>,
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

impl LanBridgeManager {
    pub fn new() -> Self {
        Self {
            inner: Arc::new(Mutex::new(None)),
        }
    }

    /// Starts an ephemeral LAN WebSocket listener on port 0 (OS-assigned free port) or 8765
    /// with a 60-second pairing token and fresh X25519 keypair.
    pub async fn start_host(&self, mode: BridgeMode, ttl_ms: u64) -> Result<HostBridgeInfo, BridgeError> {
        self.stop_host();

        let listener = TcpListener::bind("0.0.0.0:0")
            .await
            .map_err(|e| BridgeError::Network(e.to_string()))?;
        let bound_port = listener
            .local_addr()
            .map_err(|e| BridgeError::Network(e.to_string()))?
            .port();

        let (shutdown_tx, mut shutdown_rx) = oneshot::channel::<()>();

        // Background accept loop terminates cleanly the instant stop_host() sends shutdown signal
        tokio::spawn(async move {
            loop {
                tokio::select! {
                    _ = &mut shutdown_rx => {
                        break;
                    }
                    accepted = listener.accept() => {
                        if let Ok((stream, _peer)) = accepted {
                            tokio::spawn(async move {
                                let _ = tokio_tungstenite::accept_async(stream).await;
                            });
                        }
                    }
                }
            }
        });

        let host_secret = StaticSecret::random_from_rng(rand::thread_rng());
        let host_pub = PublicKey::from(&host_secret);

        let mut token_bytes = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut token_bytes);
        let token: String = token_bytes.iter().map(|b| format!("{b:02x}")).collect();

        let mut preview_sas_bytes = [0u8; 4];
        rand::thread_rng().fill_bytes(&mut preview_sas_bytes);
        let preview_sas = format!("{:06}", u32::from_be_bytes(preview_sas_bytes) % 1_000_000);

        let info = HostBridgeInfo {
            active: true,
            mode,
            lan_endpoint: format!("ws://127.0.0.1:{bound_port}/bridge"),
            token,
            host_public_key_b64: B64.encode(host_pub.as_bytes()),
            sas_code: preview_sas,
            expires_at_ms: now_ms().saturating_add(ttl_ms),
            pending_device_name: None,
            connected_device_name: None,
            e2e_cipher: "X25519+AES-256-GCM".into(),
        };

        let mut guard = self.inner.lock().map_err(|_| BridgeError::Disabled)?;
        *guard = Some(ActiveBridgeSession {
            info: info.clone(),
            host_secret,
            tunnel: None,
            shutdown_tx: Some(shutdown_tx),
        });

        Ok(info)
    }

    /// Processes a peer handshake request: enforces 60s expiry, token match, and parks peer
    /// in `pending_device_name` until the laptop user explicitly clicks Approve.
    pub fn request_peer_handshake(
        &self,
        device_name: &str,
        presented_token: &str,
        peer_public_key_b64: &str,
        current_time_ms: u64,
    ) -> Result<HostBridgeInfo, BridgeError> {
        let mut guard = self.inner.lock().map_err(|_| BridgeError::Disabled)?;
        let active = guard.as_mut().ok_or(BridgeError::Disabled)?;

        if current_time_ms >= active.info.expires_at_ms {
            return Err(BridgeError::TokenExpired);
        }
        if active.info.token != presented_token {
            return Err(BridgeError::InvalidToken);
        }

        let peer_bytes = B64
            .decode(peer_public_key_b64)
            .map_err(|_| BridgeError::CryptoFailed)?;
        if peer_bytes.len() != 32 {
            return Err(BridgeError::CryptoFailed);
        }
        let mut arr = [0u8; 32];
        arr.copy_from_slice(&peer_bytes);
        let peer_pub = PublicKey::from(arr);

        let tunnel =
            BridgeTunnelCipher::derive_from_x25519(&active.host_secret, &peer_pub, presented_token)?;
        active.info.sas_code = tunnel.sas_code().to_string();
        active.info.pending_device_name = Some(device_name.to_string());
        active.tunnel = Some(tunnel);

        Ok(active.info.clone())
    }

    pub fn approve_pending_peer(&self, approve: bool) -> Result<HostBridgeInfo, BridgeError> {
        let mut guard = self.inner.lock().map_err(|_| BridgeError::Disabled)?;
        let active = guard.as_mut().ok_or(BridgeError::Disabled)?;

        if !approve {
            active.info.pending_device_name = None;
            active.tunnel = None;
            return Err(BridgeError::PeerDenied);
        }

        if let Some(pending) = active.info.pending_device_name.take() {
            active.info.connected_device_name = Some(pending);
        }
        Ok(active.info.clone())
    }

    /// Closes sockets and zeroizes ephemeral X25519 & AES-256-GCM session keys immediately.
    pub fn stop_host(&self) {
        if let Ok(mut guard) = self.inner.lock() {
            if let Some(mut active) = guard.take() {
                if let Some(tx) = active.shutdown_tx.take() {
                    let _ = tx.send(());
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn x25519_handshake_derives_matching_sas_and_rejects_tampering_or_replay() {
        let host_sec = StaticSecret::random_from_rng(rand::thread_rng());
        let host_pub = PublicKey::from(&host_sec);
        let phone_sec = StaticSecret::random_from_rng(rand::thread_rng());
        let phone_pub = PublicKey::from(&phone_sec);

        let token = "ephemeral-token-60s";
        let mut host_tunnel =
            BridgeTunnelCipher::derive_from_x25519(&host_sec, &phone_pub, token).unwrap();
        let mut phone_tunnel =
            BridgeTunnelCipher::derive_from_x25519(&phone_sec, &host_pub, token).unwrap();

        // Both peers derive the exact same 6-digit SAS code
        assert_eq!(host_tunnel.sas_code(), phone_tunnel.sas_code());
        assert_eq!(host_tunnel.sas_code().len(), 6);

        // Encrypt & decrypt caption frame cleanly
        let frame = host_tunnel
            .seal(b"Translated caption: Security audit passed.")
            .unwrap();
        let opened = phone_tunnel.open(&frame).unwrap();
        assert_eq!(opened, b"Translated caption: Security audit passed.");

        // Replaying the same sequence frame is cryptographically blocked
        assert!(matches!(
            phone_tunnel.open(&frame),
            Err(BridgeError::ReplayDetected)
        ));

        // Tampering with ciphertext is cryptographically rejected
        let mut tampered = host_tunnel.seal(b"Action item #1").unwrap();
        tampered.ct_b64 = B64.encode(b"tampered-ciphertext-bytes");
        assert!(matches!(
            phone_tunnel.open(&tampered),
            Err(BridgeError::CryptoFailed)
        ));
    }

    #[tokio::test]
    async fn enforces_60s_expiry_and_manual_approval_or_denial() {
        let mgr = LanBridgeManager::new();
        let info = mgr.start_host(BridgeMode::CompanionViewer, 60_000).await.unwrap();

        let phone_sec = StaticSecret::random_from_rng(rand::thread_rng());
        let phone_pub_b64 = B64.encode(PublicKey::from(&phone_sec).as_bytes());

        // Expired token rejected
        assert!(matches!(
            mgr.request_peer_handshake("Phone", &info.token, &phone_pub_b64, info.expires_at_ms + 1),
            Err(BridgeError::TokenExpired)
        ));

        // Valid token parks device awaiting manual approval
        let parked = mgr
            .request_peer_handshake("iPhone Companion", &info.token, &phone_pub_b64, info.expires_at_ms - 5_000)
            .unwrap();
        assert_eq!(parked.pending_device_name.as_deref(), Some("iPhone Companion"));
        assert!(parked.connected_device_name.is_none());

        // Manual denial rejects cleanly
        assert!(matches!(mgr.approve_pending_peer(false), Err(BridgeError::PeerDenied)));

        // Re-handshake & approve succeeds
        mgr.request_peer_handshake("iPhone Companion", &info.token, &phone_pub_b64, info.expires_at_ms - 4_000)
            .unwrap();
        let paired = mgr.approve_pending_peer(true).unwrap();
        assert_eq!(paired.connected_device_name.as_deref(), Some("iPhone Companion"));

        mgr.stop_host();
    }
}
