use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

/// Thread-safe Rust Anti-Echo Mic Gate.
/// Keeps microphone ingestion muted during offline spoken TTS playback + 200 ms acoustic tail guard.
#[derive(Clone, Default)]
pub struct NativeAntiEchoGate {
    muted: Arc<AtomicBool>,
}

impl NativeAntiEchoGate {
    pub fn new() -> Self {
        Self {
            muted: Arc::new(AtomicBool::new(false)),
        }
    }

    pub fn is_muted(&self) -> bool {
        self.muted.load(Ordering::SeqCst)
    }

    pub fn set_muted(&self, value: bool) {
        self.muted.store(value, Ordering::SeqCst);
    }
}

/// Speaks translated text 100% offline using native OS voices with zero shell interpolation.
pub fn speak_native_offline(
    text: &str,
    rate: f32,
    gate: NativeAntiEchoGate,
) -> Result<(), String> {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return Ok(());
    }

    let clamped_rate = rate.clamp(0.7, 1.5);
    gate.set_muted(true);

    let result = (|| -> Result<(), String> {
        #[cfg(target_os = "macos")]
        {
            let wpm = (180.0 * clamped_rate).round() as u32;
            let status = Command::new("/usr/bin/say")
                .arg("-r")
                .arg(wpm.to_string())
                .arg("--")
                .arg(trimmed)
                .status()
                .map_err(|e| format!("macOS offline TTS failed: {e}"))?;
            if !status.success() {
                return Err("macOS say exited with non-zero status".into());
            }
        }

        #[cfg(target_os = "windows")]
        {
            // Pass text safely via environment variable (never interpolated into PowerShell script text)
            let rate_delta = ((clamped_rate - 1.0) * 6.0).round() as i32;
            let ps_script = format!(
                "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; $s.Rate = {}; $s.Speak($env:AURITOLK_TTS_TEXT);",
                rate_delta.clamp(-4, 4)
            );
            let status = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", &ps_script])
                .env("AURITOLK_TTS_TEXT", trimmed)
                .status()
                .map_err(|e| format!("Windows offline TTS failed: {e}"))?;
            if !status.success() {
                return Err("Windows SpeechSynthesizer exited with non-zero status".into());
            }
        }

        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = clamped_rate;
        }

        Ok(())
    })();

    // Hold 200 ms acoustic tail guard before releasing microphone gate
    std::thread::sleep(Duration::from_millis(200));
    gate.set_muted(false);
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn anti_echo_gate_toggles_atomically() {
        let gate = NativeAntiEchoGate::new();
        assert!(!gate.is_muted());
        gate.set_muted(true);
        assert!(gate.is_muted());
        gate.set_muted(false);
        assert!(!gate.is_muted());
    }
}
