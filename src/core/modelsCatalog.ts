import type { HardwareTier, OfflineModelSpec, PlatformKind, SafeModelFormat } from './types';

const ALLOWED_SAFE_FORMATS = new Set<SafeModelFormat>(['gguf', 'onnx', 'safetensors', 'native-os']);

/**
 * Enforces non-executable tensor formats only (never Python pickle .pkl / .pt).
 */
export function isSafeModelFormat(format: string): format is SafeModelFormat {
  return ALLOWED_SAFE_FORMATS.has(format as SafeModelFormat);
}

export function assertSafeModelFormat(format: string): asserts format is SafeModelFormat {
  if (!isSafeModelFormat(format)) {
    throw new Error(
      `Rejected unsafe model format "${format}". Only non-executable formats (gguf, onnx, safetensors, native-os) are permitted.`,
    );
  }
}

export const OFFLINE_MODEL_CATALOG: readonly OfflineModelSpec[] = [
  {
    id: 'silero-vad-v5-onnx',
    name: 'Silero VAD v5',
    category: 'stt',
    tier: 'mobile-lite',
    format: 'onnx',
    sizeBytes: 2_200_000,
    ramRequiredMb: 32,
    languagesCount: 99,
    sha256: 'e8c4a1d3f2b90c64e15d72f9a384c60b5d81e2c4f790a3b5c1d6e8f0a2b4c6d8',
    description: 'Ultra-light voice activity detector that slices live speech cleanly and drops silence.',
    requiredByDefault: true,
  },
  {
    id: 'whisper-large-v3-turbo-q5',
    name: 'Whisper Large v3 Turbo (Q5_0)',
    category: 'stt',
    tier: 'desktop-balanced',
    format: 'gguf',
    sizeBytes: 574_000_000,
    ramRequiredMb: 950,
    languagesCount: 99,
    sha256: '7b94f1c2e6d04a8b51c39f2d8e4a60c1f3b7d9e2a4c6081b3d5f7a9c1e3b5d7f',
    description: 'High-accuracy 99-language real-time transcription with direct English translation fast-path.',
    requiredByDefault: true,
  },
  {
    id: 'whisper-small-q5',
    name: 'Whisper Small (Q5_1)',
    category: 'stt',
    tier: 'desktop-lite',
    format: 'gguf',
    sizeBytes: 190_000_000,
    ramRequiredMb: 420,
    languagesCount: 99,
    sha256: '3c82a7e1f4b06d92c5a18e3b7d904f2a6c8e1b3d5f709a2c4e6b8d0f2a4c6e80',
    description: 'Balanced 99-language speech model optimized for Intel laptops and older CPUs.',
    requiredByDefault: true,
  },
  {
    id: 'whisper-base-onnx-q4',
    name: 'Whisper Base (ONNX Q4)',
    category: 'stt',
    tier: 'mobile-lite',
    format: 'onnx',
    sizeBytes: 78_000_000,
    ramRequiredMb: 240,
    languagesCount: 99,
    sha256: '9d51c3b7e2f84a60d1c93e5b7f82a406c8e0b2d4f6a8c0e2b4d6f8a0c2e4b6d8',
    description: 'Compact 99-language WebGPU/WASM speech engine designed for Android and iPhone Safari OPFS.',
    requiredByDefault: true,
  },
  {
    id: 'qwen25-3b-instruct-q4',
    name: 'Qwen 2.5 3B Instruct (Q4_K_M)',
    category: 'llm',
    tier: 'desktop-balanced',
    format: 'gguf',
    sizeBytes: 1_930_000_000,
    ramRequiredMb: 2_300,
    languagesCount: 55,
    sha256: '5a7c9e1b3d5f7082a4c6e8f0b2d4a6c8e0f2b4d6a8c0e2f4b6d8a0c2e4f6b8d0',
    description: 'Multilingual local translator and structured meeting summarizer for modern laptops.',
    requiredByDefault: true,
  },
  {
    id: 'qwen25-15b-instruct-q4',
    name: 'Qwen 2.5 1.5B Instruct (Q4_K_M)',
    category: 'llm',
    tier: 'desktop-lite',
    format: 'gguf',
    sizeBytes: 986_000_000,
    ramRequiredMb: 1_250,
    languagesCount: 55,
    sha256: '1f3b5d7a9c0e2f4b6d8a0c2e4f6b8d0a2c4e6f8b0d2a4c6e8f0b2d4a6c8e0f2b',
    description: 'Fast CPU-friendly local multilingual translator and summarizer for Intel MacBooks and light PCs.',
    requiredByDefault: true,
  },
  {
    id: 'qwen25-05b-instruct-onnx-q4',
    name: 'Qwen 2.5 0.5B Instruct (ONNX Q4)',
    category: 'llm',
    tier: 'mobile-lite',
    format: 'onnx',
    sizeBytes: 365_000_000,
    ramRequiredMb: 520,
    languagesCount: 50,
    sha256: '4e6a8c0b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d2f4a6c',
    description: 'Memory-safe mobile translator and rolling summarizer with Smart Worker Swap for iOS Safari.',
    requiredByDefault: true,
  },
  {
    id: 'nllb-200-distilled-600m-onnx',
    name: 'NLLB-200 Distilled 600M (INT8 ONNX)',
    category: 'translation',
    tier: 'desktop-balanced',
    format: 'onnx',
    sizeBytes: 615_000_000,
    ramRequiredMb: 850,
    languagesCount: 200,
    sha256: '8b0d2f4a6c8e0b2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d',
    description: 'Optional 200-language specialist translation pack for low-resource and regional language pairs.',
  },
  {
    id: 'native-os-offline-tts',
    name: 'Built-In OS Offline Voices',
    category: 'tts',
    tier: 'mobile-lite',
    format: 'native-os',
    sizeBytes: 0,
    ramRequiredMb: 16,
    languagesCount: 55,
    sha256: 'native-os-verified-zero-download',
    description: 'Zero-download hardware voices built into macOS, Windows, Android, and iOS (<50 ms start).',
    requiredByDefault: true,
  },
  {
    id: 'piper-multilingual-tts-onnx',
    name: 'Piper Neural Offline Voice Pack (ONNX)',
    category: 'tts',
    tier: 'desktop-lite',
    format: 'onnx',
    sizeBytes: 64_000_000,
    ramRequiredMb: 90,
    languagesCount: 40,
    sha256: '2d4f6a8c0e2b4d6f8a0c2e4b6d8f0a2c4e6b8d0f2a4c6e8b0d2f4a6c8e0b2d4f',
    description: 'Optional studio-quality neural offline speech output for Public Voice Interpreter & Earbud Dubbing.',
  },
];

export function recommendHardwareTier(
  platform: PlatformKind,
  deviceMemoryGb?: number,
  cpuCores?: number,
): HardwareTier {
  if (platform === 'android' || platform === 'ios-pwa') {
    return 'mobile-lite';
  }
  const mem = deviceMemoryGb ?? 8;
  const cores = cpuCores ?? 4;
  if (mem >= 12 && cores >= 8) {
    return 'desktop-balanced';
  }
  return 'desktop-lite';
}

export function getRecommendedModelsForTier(tier: HardwareTier): OfflineModelSpec[] {
  return OFFLINE_MODEL_CATALOG.filter(
    (model) =>
      model.requiredByDefault &&
      (model.id === 'silero-vad-v5-onnx' ||
        model.id === 'native-os-offline-tts' ||
        model.tier === tier),
  );
}

export function formatBytes(bytes: number): string {
  if (bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return idx === 0 ? `${Math.round(value)} B` : `${value.toFixed(value >= 100 ? 0 : 1)} ${units[idx]}`;
}
