import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { AppUpdateService } from '../../core/pwa/app-update.service';

/** Says a new version is ready and lets the person choose when to reload. */
@Component({
  selector: 'app-update-banner',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    div{position:fixed;z-index:1100;top:.5rem;left:50%;transform:translateX(-50%);width:max-content;max-width:calc(100% - 1rem);display:flex;align-items:center;gap:.5rem;padding:.5rem .75rem;border-radius:10px;border:1px solid var(--accent-border);background:#fff;box-shadow:0 6px 20px rgb(23 25 51 / .2)}
    button{min-height:40px}
  `],
  template: `
    @if (update.ready() && !later()) {
      <div role="status">
        <span>A new version is ready.</span>
        <button type="button" class="btn btn-primary" data-action="reload" (click)="update.reload()">Reload</button>
        <button type="button" class="btn btn-secondary" data-action="later" (click)="later.set(true)">Later</button>
      </div>
    }
  `,
})
export class UpdateBannerComponent {
  readonly update = inject(AppUpdateService);
  readonly later = signal(false);
}
