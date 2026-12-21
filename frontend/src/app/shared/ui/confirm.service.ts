import { Injectable, signal } from '@angular/core';

export interface ConfirmOptions {
  title: string;
  message?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Use 'danger' for destructive actions such as delete or deactivate. */
  tone?: 'default' | 'danger';
}

export interface ConfirmRequest extends Required<ConfirmOptions> {
  id: number;
}

/** In-app replacement for window.confirm. Resolves true only when the user confirms. */
@Injectable({ providedIn: 'root' })
export class ConfirmService {
  private nextId = 1;
  private resolver: ((value: boolean) => void) | null = null;
  readonly request = signal<ConfirmRequest | null>(null);

  ask(options: ConfirmOptions): Promise<boolean> {
    this.settle(false);
    this.request.set({
      id: this.nextId++,
      title: options.title,
      message: options.message ?? '',
      confirmLabel: options.confirmLabel ?? 'Confirm',
      cancelLabel: options.cancelLabel ?? 'Cancel',
      tone: options.tone ?? 'default'
    });
    return new Promise<boolean>((resolve) => (this.resolver = resolve));
  }

  settle(confirmed: boolean): void {
    const resolve = this.resolver;
    this.resolver = null;
    this.request.set(null);
    resolve?.(confirmed);
  }
}
