import { Injectable, signal } from '@angular/core';

const KEY = 'profit.staff.shared';

function read(): boolean | null {
  try {
    const value = localStorage.getItem(KEY);
    return value === null ? null : value === 'yes';
  } catch { return null; }
}

/**
 * Whether several people use this browser without it being a till. Then it doesn't remember who signed in with a PIN, and
 * it locks when nobody touches it. Null until someone has answered.
 */
@Injectable({ providedIn: 'root' })
export class SharedDeviceService {
  private readonly answer = signal(read());
  readonly shared = this.answer.asReadonly();

  constructor() {
    window.addEventListener('storage', event => { if (event.key === KEY) this.answer.set(read()); });
  }

  /** The answer to suggest: a phone is usually one person's, a restaurant's computer usually isn't. */
  suggestion(): boolean {
    return this.answer() ?? !window.matchMedia('(pointer: coarse)').matches;
  }

  set(shared: boolean): void {
    try { localStorage.setItem(KEY, shared ? 'yes' : 'no'); } catch { /* It still applies until this page is closed. */ }
    this.answer.set(shared);
  }
}
