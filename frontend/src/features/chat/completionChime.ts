const CHIME_KEY = 'bt:completion-chime';

export function isChimeEnabled(): boolean {
  try {
    const raw = localStorage.getItem(CHIME_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setChimeEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(CHIME_KEY, String(enabled));
  } catch {
    /* storage optional */
  }
}

export function playCompletionChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const notes = [1046.5, 1567.98]; // C6 -> G6
    notes.forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + idx * 0.09);
      gain.gain.setValueAtTime(0.0001, now + idx * 0.09);
      gain.gain.exponentialRampToValueAtTime(0.045, now + idx * 0.09 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.09 + 0.34);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.09);
      osc.stop(now + idx * 0.09 + 0.36);
    });

    window.setTimeout(() => {
      void ctx.close().catch(() => undefined);
    }, 650);
  } catch {
    /* autoplay policy or Web Audio unavailable */
  }
}
