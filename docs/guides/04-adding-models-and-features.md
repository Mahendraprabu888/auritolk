# 04 — Adding Offline AI Models, Voices & Features

## 1. Security Rule for All Offline Models
AuriTolk enforces **non-executable tensor formats only** (`gguf`, `onnx`, `safetensors`, `native-os`) via `assertSafeModelFormat()` in `src/core/modelsCatalog.ts`.
- **Never** add Python `pickle` formats (`.pkl`, `.pt`, `.ckpt`) — pickle files can execute arbitrary code on load.
- Every downloadable model entry **must** include an exact lowercase **SHA-256** checksum verified before the model is registered or loaded.

## 2. Adding a New Offline Model (Whisper / LLM / NLLB / Piper TTS)
1. Compute the exact SHA-256 hash of the verified `.gguf` or `.onnx` file:
   ```bash
   shasum -a 256 /path/to/model.gguf
   ```
2. Add an `OfflineModelSpec` entry in `src/core/modelsCatalog.ts` specifying:
   - `id`, `name`, `category` (`'stt' | 'llm' | 'translation' | 'tts'`)
   - `tier` (`'desktop-balanced' | 'desktop-lite' | 'mobile-lite'`)
   - `format` (`'gguf' | 'onnx' | 'safetensors'`)
   - `sizeBytes`, `ramRequiredMb`, `languagesCount`, and `sha256`.
3. Add a unit test ensuring `isSafeModelFormat(spec.format)` passes and the catalog remains consistent.

## 3. Adding New Languages or Summary Templates
- **Languages:** Append a `LanguageOption` entry (`code`, `name`, `nativeName`, `bcp47`, optional `rtl`) to `SUPPORTED_LANGUAGES` in `src/core/languages.ts`. It automatically appears across Live Meeting Studio, Voice Interpreter, Onboarding Wizard, and all 7 exporters.
- **Summary Styles:** Extend `SummaryStyle` in `src/core/types.ts` and update `buildOfflineSummary()` in `src/core/summarizer.ts` (and the Phase 2/3 LLM prompt template).
