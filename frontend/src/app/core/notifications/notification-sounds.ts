import { Injectable, signal } from '@angular/core';

/** One note: pitch in Hz, then when it starts and how long it lasts, in seconds. */
type Note = readonly [frequency: number, start: number, length: number];
export type SoundName = 'order' | 'kitchen' | 'ready' | 'cancel' | 'billing' | 'soft';

/** Each sound is recognisable without looking: a doorbell means a customer is waiting, rising means collect, falling means stop. */
export const SOUNDS: Record<SoundName, { level: number; notes: readonly Note[] }> = {
  order: { level: 0.5, notes: [[988, 0, 0.28], [784, 0.3, 0.45], [988, 0.85, 0.28], [784, 1.15, 0.45]] },
  kitchen: { level: 0.4, notes: [[660, 0, 0.14], [660, 0.2, 0.14]] },
  ready: { level: 0.4, notes: [[660, 0, 0.13], [880, 0.15, 0.13], [1320, 0.3, 0.3]] },
  cancel: { level: 0.4, notes: [[520, 0, 0.2], [390, 0.24, 0.35]] },
  billing: { level: 0.35, notes: [[880, 0, 0.1], [880, 0.14, 0.1], [1175, 0.28, 0.2]] },
  soft: { level: 0.2, notes: [[740, 0, 0.25]] }
};

/**
 * Plays the alert sounds from tones made in the browser, so there are no files to download. Browsers stay silent until
 * the person has touched the page, so the first tap or key press unlocks sound and {@link blocked} says when it hasn't.
 */
@Injectable({ providedIn: 'root' })
export class NotificationSounds {
  private context: AudioContext | null = null;
  readonly blocked = signal(false);

  constructor() {
    const unlock = () => void this.unlock();
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('keydown', unlock);
  }

  async unlock(): Promise<void> {
    const context = this.audio();
    if (!context) return;
    if (context.state !== 'running') await context.resume().catch(() => undefined);
    this.blocked.set(context.state !== 'running');
  }

  play(name: SoundName, volume: number): void {
    const context = this.audio();
    if (!context || volume <= 0) return;
    if (context.state !== 'running') { this.blocked.set(true); return; }
    this.blocked.set(false);
    const { level, notes } = SOUNDS[name];
    for (const [frequency, start, length] of notes) {
      const at = context.currentTime + start;
      const tone = context.createOscillator();
      const gain = context.createGain();
      tone.type = 'triangle';
      tone.frequency.value = frequency;
      // A short fade in and out stops the click a bare tone makes.
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(level * (volume / 100), at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + length);
      tone.connect(gain); gain.connect(context.destination);
      tone.start(at); tone.stop(at + length);
    }
  }

  private audio(): AudioContext | null {
    try { return this.context ??= new AudioContext(); } catch { return null; }
  }
}
