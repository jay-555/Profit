import { Injectable, signal } from '@angular/core';

export type ToastTone = 'success' | 'error' | 'info';

export interface Toast {
  id: number;
  tone: ToastTone;
  message: string;
}

/** Short, non-blocking feedback after an action. Errors stay until dismissed. */
@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();
  readonly toasts = signal<readonly Toast[]>([]);

  success(message: string): number {
    return this.show('success', message, 4000);
  }

  info(message: string, durationMs = 4000): number {
    return this.show('info', message, durationMs);
  }

  error(message: string): number {
    return this.show('error', message, 0);
  }

  dismiss(id: number): void {
    const timer = this.timers.get(id);
    if (timer) clearTimeout(timer);
    this.timers.delete(id);
    this.toasts.update((list) => list.filter((toast) => toast.id !== id));
  }

  private show(tone: ToastTone, message: string, durationMs: number): number {
    const text = message.trim();
    if (!text) return 0;
    const duplicate = this.toasts().find((toast) => toast.tone === tone && toast.message === text);
    if (duplicate) return duplicate.id;
    const id = this.nextId++;
    this.toasts.update((list) => [...list.slice(-3), { id, tone, message: text }]);
    if (durationMs > 0) this.timers.set(id, setTimeout(() => this.dismiss(id), durationMs));
    return id;
  }
}
