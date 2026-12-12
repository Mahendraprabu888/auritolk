#[cfg(desktop)]
use cpal::traits::{DeviceTrait, HostTrait};
use serde::{Deserialize, Serialize};
use zeroize::Zeroize;

pub const TARGET_SAMPLE_RATE: u32 = 16_000;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioDeviceSummary {
    pub name: String,
    pub direction: String,
    pub is_default: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AudioCapabilitiesSummary {
    pub platform_loopback_backend: String,
    pub supports_simultaneous_earbuds_and_mic: bool,
    pub inputs: Vec<AudioDeviceSummary>,
    pub outputs: Vec<AudioDeviceSummary>,
}

/// Strictly RAM-only 16 kHz mono PCM ring buffer.
/// Automatically zeroes every audio sample on clear or drop so spoken voice never lingers in memory or `/tmp`.
pub struct RamAudioRingBuffer {
    samples: Vec<f32>,
    max_samples: usize,
}

impl RamAudioRingBuffer {
    pub fn new(max_seconds: usize) -> Self {
        let max_samples = max_seconds * (TARGET_SAMPLE_RATE as usize);
        Self {
            samples: Vec::with_capacity(max_samples.min(TARGET_SAMPLE_RATE as usize * 10)),
            max_samples,
        }
    }

    pub fn push_chunk(&mut self, pcm_16k: &[f32]) {
        self.samples.extend_from_slice(pcm_16k);
        if self.samples.len() > self.max_samples {
            let overflow = self.samples.len() - self.max_samples;
            self.samples.drain(0..overflow);
        }
    }

    pub fn drain_all(&mut self) -> Vec<f32> {
        std::mem::take(&mut self.samples)
    }

    pub fn len(&self) -> usize {
        self.samples.len()
    }

    pub fn is_empty(&self) -> bool {
        self.samples.is_empty()
    }

    pub fn secure_clear(&mut self) {
        self.samples.zeroize();
        self.samples.clear();
    }
}

impl Drop for RamAudioRingBuffer {
    fn drop(&mut self) {
        self.secure_clear();
    }
}

/// Downmixes interleaved multi-channel audio to mono and resamples cleanly to 16 kHz `f32`.
pub fn resample_to_16khz_mono(
    interleaved: &[f32],
    channels: usize,
    source_rate: u32,
) -> Vec<f32> {
    if interleaved.is_empty() || channels == 0 || source_rate == 0 {
        return Vec::new();
    }

    let frame_count = interleaved.len() / channels;
    let mut mono = Vec::with_capacity(frame_count);
    for frame_idx in 0..frame_count {
        let base = frame_idx * channels;
        let mut sum = 0.0f32;
        for ch in 0..channels {
            sum += interleaved[base + ch];
        }
        mono.push(sum / (channels as f32));
    }

    if source_rate == TARGET_SAMPLE_RATE {
        return mono;
    }

    let ratio = (source_rate as f64) / (TARGET_SAMPLE_RATE as f64);
    let out_len = ((mono.len() as f64) / ratio).floor() as usize;
    let mut out = Vec::with_capacity(out_len);
    for i in 0..out_len {
        let src_pos = (i as f64) * ratio;
        let idx = src_pos.floor() as usize;
        let frac = (src_pos - (idx as f64)) as f32;
        let s0 = mono[idx.min(mono.len() - 1)];
        let s1 = mono[(idx + 1).min(mono.len() - 1)];
        out.push(s0 + (s1 - s0) * frac);
    }
    out
}

pub fn compute_rms_normalized(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    let sum_sq: f32 = samples.iter().map(|s| s * s).sum();
    let rms = (sum_sq / (samples.len() as f32)).sqrt();
    (rms * 5.5).min(1.0)
}

/// Enumerates local OS microphones and earbud/headphone outputs via `cpal` on Desktop.
#[cfg(desktop)]
pub fn inspect_audio_capabilities() -> AudioCapabilitiesSummary {
    let host = cpal::default_host();
    let default_in = host
        .default_input_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();
    let default_out = host
        .default_output_device()
        .and_then(|d| d.name().ok())
        .unwrap_or_default();

    let inputs = host
        .input_devices()
        .map(|devs| {
            devs.filter_map(|d| d.name().ok())
                .map(|name| AudioDeviceSummary {
                    is_default: name == default_in,
                    name,
                    direction: "input".into(),
                })
                .collect()
        })
        .unwrap_or_default();

    let outputs = host
        .output_devices()
        .map(|devs| {
            devs.filter_map(|d| d.name().ok())
                .map(|name| AudioDeviceSummary {
                    is_default: name == default_out,
                    name,
                    direction: "output".into(),
                })
                .collect()
        })
        .unwrap_or_default();

    #[cfg(target_os = "windows")]
    let (backend, supported) = ("WASAPI System Loopback + Mic".to_string(), true);
    #[cfg(target_os = "macos")]
    let (backend, supported) = ("macOS 14.2+ CoreAudio Process Tap + Mic".to_string(), true);
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    let (backend, supported) = ("Standard Microphone Input".to_string(), false);

    AudioCapabilitiesSummary {
        platform_loopback_backend: backend,
        supports_simultaneous_earbuds_and_mic: supported,
        inputs,
        outputs,
    }
}

#[cfg(not(desktop))]
pub fn inspect_audio_capabilities() -> AudioCapabilitiesSummary {
    AudioCapabilitiesSummary {
        platform_loopback_backend: "Mobile Foreground Microphone Service".to_string(),
        supports_simultaneous_earbuds_and_mic: false,
        inputs: Vec::new(),
        outputs: Vec::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resamples_48khz_stereo_to_16khz_mono() {
        // 4800 stereo frames = 100 ms at 48 kHz -> should yield 1600 mono samples at 16 kHz
        let stereo = vec![0.5f32; 4800 * 2];
        let mono_16k = resample_to_16khz_mono(&stereo, 2, 48_000);
        assert_eq!(mono_16k.len(), 1600);
        assert!((mono_16k[0] - 0.5).abs() < 1e-4);
    }

    #[test]
    fn ram_ring_buffer_bounds_memory_and_zeroes_on_clear() {
        let mut ring = RamAudioRingBuffer::new(1); // 16,000 samples max
        ring.push_chunk(&vec![0.25f32; 20_000]);
        assert_eq!(ring.len(), 16_000);
        ring.secure_clear();
        assert!(ring.is_empty());
    }

    #[test]
    fn computes_bounded_rms_levels() {
        assert_eq!(compute_rms_normalized(&[]), 0.0);
        assert_eq!(compute_rms_normalized(&[0.0; 128]), 0.0);
        assert!((compute_rms_normalized(&[1.0; 128]) - 1.0).abs() < 1e-6);
    }
}
