import { buildOfflineSummary } from '../core/summarizer';
import type { SummaryStyle, TranscriptSegment } from '../core/types';

type WorkerRequest =
  | { id: string; type: 'VAD_RMS'; samples: Float32Array }
  | { id: string; type: 'SUMMARIZE'; segments: TranscriptSegment[]; style: SummaryStyle; language: string }
  | { id: string; type: 'UNLOAD_MODEL' };

self.addEventListener('message', (event: MessageEvent<WorkerRequest>) => {
  const msg = event.data;
  if (msg.type === 'VAD_RMS') {
    let sumSq = 0;
    for (let i = 0; i < msg.samples.length; i += 1) {
      const s = msg.samples[i] ?? 0;
      sumSq += s * s;
    }
    const rms = msg.samples.length > 0 ? Math.sqrt(sumSq / msg.samples.length) : 0;
    self.postMessage({ id: msg.id, type: 'VAD_RMS_RESULT', rms, isSpeech: rms >= 0.015 });
    return;
  }

  if (msg.type === 'SUMMARIZE') {
    const summary = buildOfflineSummary(msg.segments, msg.style, msg.language);
    self.postMessage({ id: msg.id, type: 'SUMMARIZE_RESULT', summary });
    return;
  }

  if (msg.type === 'UNLOAD_MODEL') {
    self.postMessage({ id: msg.id, type: 'UNLOADED' });
  }
});
