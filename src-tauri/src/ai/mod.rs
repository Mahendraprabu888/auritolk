use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::File;
use std::io::{BufReader, Read};
use std::path::Path;
use thiserror::Error;

const ALLOWED_EXTENSIONS: [&str; 3] = ["gguf", "onnx", "safetensors"];

#[derive(Debug, Error)]
pub enum AiError {
    #[error("Rejected unsafe model format '{0}'. Only non-executable tensor files (.gguf, .onnx, .safetensors) are permitted.")]
    UnsafeFormat(String),
    #[error("SHA-256 verification failed: expected {expected}, got {actual}")]
    ChecksumMismatch { expected: String, actual: String },
    #[error("I/O error: {0}")]
    Io(#[from] std::io::Error),
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NativeAiStatus {
    pub accelerator: String,
    pub cpu_cores: usize,
    pub installed_model_files: Vec<String>,
    pub ready_for_local_inference: bool,
}

/// Strictly blocks Python pickle (`.pkl`, `.pt`, `.ckpt`, `.bin`) arbitrary-code-execution formats.
pub fn validate_safe_model_path(path: &Path) -> Result<(), AiError> {
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();
    if !ALLOWED_EXTENSIONS.contains(&ext.as_str()) {
        return Err(AiError::UnsafeFormat(ext));
    }
    Ok(())
}

/// Streams a model file in 64 KiB chunks to compute SHA-256 without loading gigabytes into RAM.
pub fn verify_model_sha256(path: &Path, expected_hex: &str) -> Result<String, AiError> {
    validate_safe_model_path(path)?;
    let file = File::open(path)?;
    let mut reader = BufReader::with_capacity(64 * 1024, file);
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    loop {
        let read = reader.read(&mut buf)?;
        if read == 0 {
            break;
        }
        hasher.update(&buf[..read]);
    }
    let actual: String = hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    if !actual.eq_ignore_ascii_case(expected_hex.trim()) {
        return Err(AiError::ChecksumMismatch {
            expected: expected_hex.to_ascii_lowercase(),
            actual,
        });
    }
    Ok(actual)
}

/// Dynamic Voice Activity Detection (VAD) chunker for 16 kHz PCM speech frames.
/// Emits utterances of 1.5–5.0 seconds on natural speech pauses while dropping silence.
pub struct VadSpeechChunker {
    energy_threshold: f32,
    min_speech_samples: usize,
    max_speech_samples: usize,
    silence_tail_samples: usize,
    active_buffer: Vec<f32>,
    trailing_silence: usize,
}

impl VadSpeechChunker {
    pub fn new(sample_rate: usize) -> Self {
        Self {
            energy_threshold: 0.015,
            min_speech_samples: sample_rate * 3 / 2, // 1.5 s
            max_speech_samples: sample_rate * 5,     // 5.0 s
            silence_tail_samples: sample_rate / 2,   // 0.5 s pause boundary
            active_buffer: Vec::new(),
            trailing_silence: 0,
        }
    }

    pub fn push_frame(&mut self, frame: &[f32]) -> Option<Vec<f32>> {
        if frame.is_empty() {
            return None;
        }
        let rms = (frame.iter().map(|s| s * s).sum::<f32>() / (frame.len() as f32)).sqrt();
        let is_speech = rms >= self.energy_threshold;

        if is_speech {
            self.active_buffer.extend_from_slice(frame);
            self.trailing_silence = 0;
            if self.active_buffer.len() >= self.max_speech_samples {
                return Some(std::mem::take(&mut self.active_buffer));
            }
        } else if !self.active_buffer.is_empty() {
            self.trailing_silence += frame.len();
            if self.trailing_silence >= self.silence_tail_samples {
                self.trailing_silence = 0;
                if self.active_buffer.len() >= self.min_speech_samples {
                    return Some(std::mem::take(&mut self.active_buffer));
                }
                self.active_buffer.clear();
            }
        }
        None
    }
}

pub fn inspect_native_ai_status(models_dir: &Path) -> NativeAiStatus {
    #[cfg(all(target_os = "macos", target_arch = "aarch64"))]
    let accelerator = "Apple Silicon Metal GPU".to_string();
    #[cfg(all(target_os = "macos", target_arch = "x86_64"))]
    let accelerator = "macOS Intel x86_64 AVX2 CPU".to_string();
    #[cfg(target_os = "windows")]
    let accelerator = "Windows Vulkan / AVX2 CPU".to_string();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let accelerator = "Native CPU".to_string();

    let cpu_cores = std::thread::available_parallelism()
        .map(|n| n.get())
        .unwrap_or(4);

    let mut installed_model_files = Vec::new();
    if let Ok(entries) = std::fs::read_dir(models_dir) {
        for entry in entries.flatten() {
            let path = entry.path();
            if validate_safe_model_path(&path).is_ok() {
                if let Some(name) = path.file_name().and_then(|n| n.to_str()) {
                    installed_model_files.push(name.to_string());
                }
            }
        }
    }

    NativeAiStatus {
        accelerator,
        cpu_cores,
        ready_for_local_inference: !installed_model_files.is_empty(),
        installed_model_files,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;
    use tempfile::tempdir;

    #[test]
    fn blocks_pickle_models_and_verifies_safe_sha256() {
        let dir = tempdir().unwrap();
        let unsafe_path = dir.path().join("malicious.pkl");
        assert!(validate_safe_model_path(&unsafe_path).is_err());

        let safe_path = dir.path().join("whisper-small.gguf");
        let mut f = File::create(&safe_path).unwrap();
        f.write_all(b"auritolk-verified-gguf-tensor").unwrap();

        let expected = format!(
            "{:x}",
            Sha256::digest(b"auritolk-verified-gguf-tensor")
        );
        assert!(verify_model_sha256(&safe_path, &expected).is_ok());
        assert!(verify_model_sha256(&safe_path, "0000deadbeef").is_err());
    }

    #[test]
    fn vad_chunker_emits_speech_on_natural_pause() {
        let mut vad = VadSpeechChunker::new(16_000);
        let speech_frame = vec![0.1f32; 8_000]; // 0.5 s speech
        let silence_frame = vec![0.0f32; 8_000]; // 0.5 s silence

        assert!(vad.push_frame(&speech_frame).is_none());
        assert!(vad.push_frame(&speech_frame).is_none());
        assert!(vad.push_frame(&speech_frame).is_none()); // 1.5 s accumulated
        let emitted = vad.push_frame(&silence_frame);
        assert!(emitted.is_some());
        assert_eq!(emitted.unwrap().len(), 24_000);
    }
}
