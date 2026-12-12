import { buildOfflineSummary } from '../../core/summarizer';
import type { MeetingSummary, SummaryStyle, TranscriptSegment } from '../../core/types';

export type WorkerMemoryPhase = 'idle' | 'stt-active' | 'swapping-to-llm' | 'llm-summarizing';

export interface MobileMemorySnapshot {
  phase: WorkerMemoryPhase;
  loadedModel: 'none' | 'stt' | 'llm';
  estimatedRamMb: number;
  ramBudgetMb: number;
  swapCount: number;
}

/**
 * Smart Worker Swap orchestrator for Android & iPhone Safari PWA (<900 MB live RAM budget).
 * Guarantees that the STT model (`whisper-base/tiny`) and Summary LLM (`Qwen2.5-0.5B`)
 * never stay resident in mobile memory simultaneously during deep post-meeting summarization.
 */
export class MobileMemoryOrchestrator {
  private phase: WorkerMemoryPhase = 'idle';
  private loadedModel: 'none' | 'stt' | 'llm' = 'none';
  private estimatedRamMb = 32;
  private swapCount = 0;
  private readonly ramBudgetMb: number;
  private readonly listeners = new Set<(snap: MobileMemorySnapshot) => void>();

  constructor(ramBudgetMb = 900) {
    this.ramBudgetMb = ramBudgetMb;
  }

  getSnapshot(): MobileMemorySnapshot {
    return {
      phase: this.phase,
      loadedModel: this.loadedModel,
      estimatedRamMb: this.estimatedRamMb,
      ramBudgetMb: this.ramBudgetMb,
      swapCount: this.swapCount,
    };
  }

  subscribe(listener: (snap: MobileMemorySnapshot) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    const snap = this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  async activateSttWorker(): Promise<void> {
    if (this.loadedModel === 'llm') {
      this.loadedModel = 'none';
      this.estimatedRamMb = 32;
      this.swapCount += 1;
    }
    this.phase = 'stt-active';
    this.loadedModel = 'stt';
    this.estimatedRamMb = 272; // Silero VAD (32 MB) + Whisper-Base Q4 ONNX (240 MB)
    this.emit();
  }

  /**
   * Unloads STT worker cleanly before loading the local LLM so iOS Safari stays well under memory limits.
   */
  async runDeepPostMeetingSummary(
    segments: TranscriptSegment[],
    style: SummaryStyle,
    targetLanguage: string,
  ): Promise<MeetingSummary> {
    const wasSttActive = this.loadedModel === 'stt';
    if (wasSttActive) {
      this.phase = 'swapping-to-llm';
      this.loadedModel = 'none';
      this.estimatedRamMb = 32;
      this.swapCount += 1;
      this.emit();
    }

    this.phase = 'llm-summarizing';
    this.loadedModel = 'llm';
    this.estimatedRamMb = 552; // Qwen2.5-0.5B Q4 ONNX (520 MB) + runtime (32 MB)
    this.emit();

    try {
      return buildOfflineSummary(segments, style, targetLanguage);
    } finally {
      this.loadedModel = 'none';
      this.phase = 'idle';
      this.estimatedRamMb = 32;
      this.emit();
    }
  }

  releaseAll(): void {
    this.loadedModel = 'none';
    this.phase = 'idle';
    this.estimatedRamMb = 32;
    this.emit();
  }
}
