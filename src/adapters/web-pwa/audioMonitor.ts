/**
 * Live Web Audio API microphone meter and local earbud test chime
 * used by Live Meeting Studio, Voice Interpreter, and the 10-second First-Run Audio Check.
 * Strictly RAM-only: audio frames are analyzed in memory and never written to disk.
 */
export class LiveAudioMonitor {
  private audioCtx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private rafId: number | null = null;
  private analyser: AnalyserNode | null = null;

  async startMicMonitor(onLevel: (rmsNormalized: number) => void): Promise<{ ok: boolean; error?: string }> {
    this.stopMicMonitor();
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return { ok: false, error: 'Microphone API unavailable in this browser context.' };
    }
    try {
      try {
        this.stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: false,
        });
      } catch (constraintErr) {
        const errName = constraintErr instanceof Error ? constraintErr.name : '';
        if (errName === 'OverconstrainedError' || errName === 'NotReadableError' || errName === 'TypeError') {
          // Fallback for Bluetooth earbuds / mobile WebViews that reject DSP constraints
          this.stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
        } else {
          throw constraintErr;
        }
      }

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      this.audioCtx = new AudioCtx();
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      const source = this.audioCtx.createMediaStreamSource(this.stream);
      this.analyser = this.audioCtx.createAnalyser();
      this.analyser.fftSize = 512;
      source.connect(this.analyser);

      const data = new Float32Array(this.analyser.fftSize);
      const tick = () => {
        if (!this.analyser) return;
        this.analyser.getFloatTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 1) {
          const sample = data[i] ?? 0;
          sumSq += sample * sample;
        }
        const rms = Math.sqrt(sumSq / data.length);
        onLevel(Math.min(1, rms * 5.5));
        this.rafId = requestAnimationFrame(tick);
      };
      this.rafId = requestAnimationFrame(tick);
      return { ok: true };
    } catch (err) {
      this.stopMicMonitor();
      const name = err instanceof Error ? err.name : '';
      const rawMessage = err instanceof Error ? err.message : 'Microphone permission denied.';
      if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
        return {
          ok: false,
          error: 'Microphone permission denied. Confirm Microphone is enabled in OS App Permissions and tap retry.',
        };
      }
      if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
        return {
          ok: false,
          error: 'No active microphone detected. Connect your earbuds or enable device mic.',
        };
      }
      return {
        ok: false,
        error: rawMessage || 'Microphone permission denied.',
      };
    }
  }

  stopMicMonitor(): void {
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
      this.audioCtx = null;
    }
    this.analyser = null;
  }

  /**
   * Plays a gentle local dual-tone chime into earbuds/speakers to verify output routing.
   */
  async playLocalEarbudTestChime(): Promise<boolean> {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    try {
      const ctx = new AudioCtx();
      if (ctx.state === 'suspended') {
        await ctx.resume();
      }
      const now = ctx.currentTime;
      const freqs = [523.25, 659.25]; // C5 -> E5 soft chime
      freqs.forEach((freq, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(freq, now + idx * 0.16);
        gain.gain.setValueAtTime(0.001, now + idx * 0.16);
        gain.gain.exponentialRampToValueAtTime(0.12, now + idx * 0.16 + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.001, now + idx * 0.16 + 0.28);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + idx * 0.16);
        osc.stop(now + idx * 0.16 + 0.3);
      });
      setTimeout(() => void ctx.close(), 700);
      return true;
    } catch {
      return false;
    }
  }
}
