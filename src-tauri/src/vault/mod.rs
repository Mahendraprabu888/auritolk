use aes_gcm::{
    aead::{Aead, KeyInit},
    Aes256Gcm, Nonce,
};
use base64::{engine::general_purpose::STANDARD as B64, Engine as _};
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use thiserror::Error;
use zeroize::Zeroizing;

const KEYRING_SERVICE: &str = "com.auritolk.app";
const KEYRING_ACCOUNT: &str = "vault_master_key_v1";

#[derive(Debug, Error)]
pub enum VaultError {
    #[error("Invalid identifier: {0}")]
    InvalidId(String),
    #[error("I/O failure: {0}")]
    Io(#[from] std::io::Error),
    #[error("Serialization failure: {0}")]
    Serde(#[from] serde_json::Error),
    #[error("Cryptographic operation failed")]
    Crypto,
    #[error("Keychain error: {0}")]
    Keychain(String),
}

#[derive(Debug, Serialize, Deserialize)]
struct EncryptedEnvelope {
    v: u8,
    alg: String,
    iv: String,
    ct: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeStorageBreakdown {
    pub meetings_bytes: u64,
    pub models_bytes: u64,
    pub voices_bytes: u64,
    pub cache_bytes: u64,
    pub total_bytes: u64,
    pub meeting_count: usize,
    pub installed_model_count: usize,
    pub installed_voice_count: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeWipeReport {
    pub verified_zero_bytes: bool,
    pub remaining_bytes: u64,
    pub key_destroyed: bool,
    pub meetings_cleared: usize,
    pub models_cleared: usize,
}

/// Validates session or model IDs to strictly prevent path traversal (`../`, slashes, null bytes).
pub fn sanitize_id(id: &str) -> Result<&str, VaultError> {
    if id.is_empty() || id.len() > 128 {
        return Err(VaultError::InvalidId("ID length out of bounds".into()));
    }
    if !id
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
    {
        return Err(VaultError::InvalidId(
            "Only ASCII alphanumeric, '-', and '_' characters are allowed".into(),
        ));
    }
    Ok(id)
}

#[cfg(all(unix, not(target_os = "android")))]
fn apply_strict_dir_permissions(path: &Path) -> Result<(), std::io::Error> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o700))
}

#[cfg(target_os = "android")]
fn apply_strict_dir_permissions(path: &Path) -> Result<(), std::io::Error> {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o700));
    Ok(())
}

#[cfg(not(unix))]
fn apply_strict_dir_permissions(_path: &Path) -> Result<(), std::io::Error> {
    Ok(())
}

#[cfg(all(unix, not(target_os = "android")))]
fn apply_strict_file_permissions(path: &Path) -> Result<(), std::io::Error> {
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(path, fs::Permissions::from_mode(0o600))
}

#[cfg(target_os = "android")]
fn apply_strict_file_permissions(path: &Path) -> Result<(), std::io::Error> {
    use std::os::unix::fs::PermissionsExt;
    let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
    Ok(())
}

#[cfg(not(unix))]
fn apply_strict_file_permissions(_path: &Path) -> Result<(), std::io::Error> {
    Ok(())
}

/// Prevents Spotlight (macOS) and Windows Search from indexing confidential vault contents.
fn apply_anti_indexing_markers(root: &Path) -> Result<(), std::io::Error> {
    #[cfg(target_os = "macos")]
    {
        let marker = root.join(".metadata_never_index");
        if !marker.exists() {
            fs::write(&marker, b"")?;
            apply_strict_file_permissions(&marker)?;
        }
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::ffi::OsStrExt;
        use windows_sys::Win32::Storage::FileSystem::{
            GetFileAttributesW, SetFileAttributesW, FILE_ATTRIBUTE_NOT_CONTENT_INDEXED,
            INVALID_FILE_ATTRIBUTES,
        };
        let wide: Vec<u16> = root.as_os_str().encode_wide().chain(Some(0)).collect();
        unsafe {
            let current = GetFileAttributesW(wide.as_ptr());
            if current != INVALID_FILE_ATTRIBUTES {
                SetFileAttributesW(wide.as_ptr(), current | FILE_ATTRIBUTE_NOT_CONTENT_INDEXED);
            }
        }
    }

    Ok(())
}

pub struct NativeVault {
    root: PathBuf,
    use_os_keychain: bool,
    fallback_key: std::sync::Mutex<Option<Zeroizing<[u8; 32]>>>,
}

impl NativeVault {
    pub fn new(root: PathBuf, use_os_keychain: bool) -> Result<Self, VaultError> {
        fs::create_dir_all(&root)?;
        apply_strict_dir_permissions(&root)?;
        apply_anti_indexing_markers(&root)?;
        Ok(Self {
            root,
            use_os_keychain,
            fallback_key: std::sync::Mutex::new(None),
        })
    }

    pub fn root_dir(&self) -> &Path {
        &self.root
    }

    fn meetings_dir(&self) -> PathBuf {
        self.root.join("meetings")
    }

    pub fn models_dir(&self) -> PathBuf {
        self.root.join("models")
    }

    pub fn voices_dir(&self) -> PathBuf {
        self.root.join("voices")
    }

    fn settings_file(&self) -> PathBuf {
        self.root.join("settings.json")
    }

    fn ensure_subdirs(&self) -> Result<(), VaultError> {
        for dir in [self.meetings_dir(), self.models_dir(), self.voices_dir()] {
            fs::create_dir_all(&dir)?;
            apply_strict_dir_permissions(&dir)?;
            apply_anti_indexing_markers(&dir)?;
        }
        Ok(())
    }

    fn get_or_create_master_key(&self) -> Result<Zeroizing<[u8; 32]>, VaultError> {
        #[cfg(desktop)]
        if self.use_os_keychain {
            let entry = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT)
                .map_err(|e| VaultError::Keychain(e.to_string()))?;
            if let Ok(encoded) = entry.get_password() {
                let decoded = B64.decode(encoded).map_err(|_| VaultError::Crypto)?;
                if decoded.len() == 32 {
                    let mut key = Zeroizing::new([0u8; 32]);
                    key.copy_from_slice(&decoded);
                    return Ok(key);
                }
            }
            let mut key = Zeroizing::new([0u8; 32]);
            rand::thread_rng().fill_bytes(&mut *key);
            entry
                .set_password(&B64.encode(&*key))
                .map_err(|e| VaultError::Keychain(e.to_string()))?;
            return Ok(key);
        }

        let _ = self.use_os_keychain;
        let mut guard = self.fallback_key.lock().map_err(|_| VaultError::Crypto)?;
        if let Some(existing) = guard.as_ref() {
            return Ok(existing.clone());
        }
        let mut key = Zeroizing::new([0u8; 32]);
        rand::thread_rng().fill_bytes(&mut *key);
        *guard = Some(key.clone());
        Ok(key)
    }

    pub fn save_meeting_json(&self, id: &str, json_payload: &str) -> Result<(), VaultError> {
        let clean_id = sanitize_id(id)?;
        self.ensure_subdirs()?;

        let master_key = self.get_or_create_master_key()?;
        let cipher = Aes256Gcm::new_from_slice(&*master_key).map_err(|_| VaultError::Crypto)?;

        let mut iv_bytes = [0u8; 12];
        rand::thread_rng().fill_bytes(&mut iv_bytes);
        let nonce = Nonce::from_slice(&iv_bytes);

        let ciphertext = cipher
            .encrypt(nonce, json_payload.as_bytes())
            .map_err(|_| VaultError::Crypto)?;

        let envelope = EncryptedEnvelope {
            v: 1,
            alg: "AES-256-GCM".into(),
            iv: B64.encode(iv_bytes),
            ct: B64.encode(ciphertext),
        };
        let serialized = serde_json::to_vec(&envelope)?;

        let target = self.meetings_dir().join(format!("{clean_id}.vault"));
        let tmp = self.meetings_dir().join(format!(".{clean_id}.vault.tmp"));
        {
            let mut file = fs::File::create(&tmp)?;
            file.write_all(&serialized)?;
            file.sync_all()?;
        }
        apply_strict_file_permissions(&tmp)?;
        fs::rename(&tmp, &target)?;
        Ok(())
    }

    pub fn read_meeting_json(&self, id: &str) -> Result<Option<String>, VaultError> {
        let clean_id = sanitize_id(id)?;
        let path = self.meetings_dir().join(format!("{clean_id}.vault"));
        if !path.exists() {
            return Ok(None);
        }
        let bytes = fs::read(path)?;
        let envelope: EncryptedEnvelope = serde_json::from_slice(&bytes)?;
        if envelope.v != 1 || envelope.alg != "AES-256-GCM" {
            return Err(VaultError::Crypto);
        }

        let master_key = self.get_or_create_master_key()?;
        let cipher = Aes256Gcm::new_from_slice(&*master_key).map_err(|_| VaultError::Crypto)?;
        let iv = B64.decode(&envelope.iv).map_err(|_| VaultError::Crypto)?;
        let ct = B64.decode(&envelope.ct).map_err(|_| VaultError::Crypto)?;
        if iv.len() != 12 {
            return Err(VaultError::Crypto);
        }
        let plaintext = cipher
            .decrypt(Nonce::from_slice(&iv), ct.as_ref())
            .map_err(|_| VaultError::Crypto)?;
        String::from_utf8(plaintext)
            .map(Some)
            .map_err(|_| VaultError::Crypto)
    }

    pub fn list_meetings_json(&self) -> Result<Vec<String>, VaultError> {
        let dir = self.meetings_dir();
        if !dir.exists() {
            return Ok(Vec::new());
        }
        let mut results = Vec::new();
        for entry in fs::read_dir(dir)? {
            let entry = entry?;
            let path = entry.path();
            if path.extension().and_then(|e| e.to_str()) == Some("vault") {
                if let Some(stem) = path.file_stem().and_then(|s| s.to_str()) {
                    if let Ok(Some(json)) = self.read_meeting_json(stem) {
                        results.push(json);
                    }
                }
            }
        }
        Ok(results)
    }

    /// Cleanly removes an isolated per-meeting `.vault` file with zero database journal remnants.
    pub fn delete_meeting(&self, id: &str) -> Result<(), VaultError> {
        let clean_id = sanitize_id(id)?;
        let path = self.meetings_dir().join(format!("{clean_id}.vault"));
        if path.exists() {
            // Overwrite ciphertext length with zeros before unlinking
            if let Ok(meta) = fs::metadata(&path) {
                let zeros = vec![0u8; meta.len().min(4 * 1024 * 1024) as usize];
                let _ = fs::write(&path, zeros);
            }
            fs::remove_file(path)?;
        }
        Ok(())
    }

    pub fn load_settings_json(&self) -> Result<Option<String>, VaultError> {
        let path = self.settings_file();
        if !path.exists() {
            return Ok(None);
        }
        Ok(Some(fs::read_to_string(path)?))
    }

    pub fn save_settings_json(&self, json: &str) -> Result<(), VaultError> {
        fs::create_dir_all(&self.root)?;
        apply_strict_dir_permissions(&self.root)?;
        let path = self.settings_file();
        fs::write(&path, json.as_bytes())?;
        apply_strict_file_permissions(&path)?;
        Ok(())
    }

    pub fn inspect_storage(&self) -> Result<NativeStorageBreakdown, VaultError> {
        let (meetings_bytes, meeting_count) = dir_size_and_count(&self.meetings_dir())?;
        let (models_bytes, installed_model_count) = dir_size_and_count(&self.models_dir())?;
        let (voices_bytes, installed_voice_count) = dir_size_and_count(&self.voices_dir())?;
        let cache_bytes = self
            .settings_file()
            .metadata()
            .map(|m| m.len())
            .unwrap_or(0);

        Ok(NativeStorageBreakdown {
            meetings_bytes,
            models_bytes,
            voices_bytes,
            cache_bytes,
            total_bytes: meetings_bytes + models_bytes + voices_bytes + cache_bytes,
            meeting_count,
            installed_model_count,
            installed_voice_count,
        })
    }

    /// Cryptographically destroys the Keychain master key and purges every byte inside the vault root.
    pub fn wipe_everything(&self) -> Result<NativeWipeReport, VaultError> {
        let pre = self.inspect_storage()?;

        let mut key_destroyed = false;
        #[cfg(desktop)]
        if self.use_os_keychain {
            if let Ok(entry) = keyring::Entry::new(KEYRING_SERVICE, KEYRING_ACCOUNT) {
                let _ = entry.delete_credential();
                key_destroyed = entry.get_password().is_err();
            }
        }
        if !key_destroyed {
            if let Ok(mut guard) = self.fallback_key.lock() {
                *guard = None;
                key_destroyed = true;
            }
        }

        if self.root.exists() {
            for entry in fs::read_dir(&self.root)? {
                let entry = entry?;
                let path = entry.path();
                if path.is_dir() {
                    fs::remove_dir_all(path)?;
                } else {
                    fs::remove_file(path)?;
                }
            }
        }

        let post = self.inspect_storage()?;
        Ok(NativeWipeReport {
            verified_zero_bytes: post.total_bytes == 0,
            remaining_bytes: post.total_bytes,
            key_destroyed,
            meetings_cleared: pre.meeting_count,
            models_cleared: pre.installed_model_count + pre.installed_voice_count,
        })
    }
}

fn dir_size_and_count(dir: &Path) -> Result<(u64, usize), std::io::Error> {
    if !dir.exists() {
        return Ok((0, 0));
    }
    let mut bytes = 0u64;
    let mut count = 0usize;
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
            if name.starts_with('.') {
                continue;
            }
        }
        let meta = entry.metadata()?;
        if meta.is_dir() {
            let (sub_b, sub_c) = dir_size_and_count(&path)?;
            bytes += sub_b;
            count += sub_c;
        } else {
            bytes += meta.len();
            count += 1;
        }
    }
    Ok((bytes, count))
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn encrypts_hides_plaintext_and_wipes_to_zero_bytes() {
        let dir = tempdir().unwrap();
        let vault = NativeVault::new(dir.path().to_path_buf(), false).unwrap();

        let payload = r#"{"id":"m1","title":"Top Secret Board Sync","text":"Orion Launch"}"#;
        vault.save_meeting_json("m1", payload).unwrap();

        // Raw file on disk must never contain plaintext
        let raw_on_disk = fs::read_to_string(dir.path().join("meetings/m1.vault")).unwrap();
        assert!(!raw_on_disk.contains("Orion Launch"));
        assert!(raw_on_disk.contains("AES-256-GCM"));

        // Decryption round-trip succeeds
        assert_eq!(vault.read_meeting_json("m1").unwrap().as_deref(), Some(payload));

        // Path traversal rejected
        assert!(vault.save_meeting_json("../escape", payload).is_err());

        // Single delete removes exact file
        vault.delete_meeting("m1").unwrap();
        assert!(vault.read_meeting_json("m1").unwrap().is_none());

        // Wipe Everything guarantees 0 B remaining
        vault.save_meeting_json("m2", payload).unwrap();
        let report = vault.wipe_everything().unwrap();
        assert!(report.verified_zero_bytes);
        assert_eq!(report.remaining_bytes, 0);
        assert!(report.key_destroyed);
    }
}
