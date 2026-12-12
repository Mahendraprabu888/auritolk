interface WakeLockSentinelLike {
  released: boolean;
  release(): Promise<void>;
}

/**
 * Keeps iPhone Safari PWA and Android screens awake during live meetings and
 * face-to-face Voice-to-Voice Interpreter sessions, releasing cleanly on stop.
 */
export class WakeLockManager {
  private sentinel: WakeLockSentinelLike | null = null;

  isActive(): boolean {
    return this.sentinel !== null && !this.sentinel.released;
  }

  async acquire(): Promise<boolean> {
    if (this.isActive()) return true;
    const nav =
      typeof navigator !== 'undefined'
        ? (navigator as Navigator & {
            wakeLock?: { request(type: 'screen'): Promise<WakeLockSentinelLike> };
          })
        : null;
    if (!nav?.wakeLock) return false;
    try {
      this.sentinel = await nav.wakeLock.request('screen');
      return true;
    } catch {
      this.sentinel = null;
      return false;
    }
  }

  async release(): Promise<void> {
    if (!this.sentinel) return;
    const current = this.sentinel;
    this.sentinel = null;
    try {
      if (!current.released) {
        await current.release();
      }
    } catch {
      // Ignore already-released sentinel
    }
  }
}
