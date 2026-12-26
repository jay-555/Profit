import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { InstallService } from '../../core/pwa/install.service';

/** Offers to put the app on the home screen, on the sign-in screen. */
@Component({
  selector: 'app-install-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    section{border:1px solid var(--accent-border);background:var(--accent-tint);color:var(--accent-ink);border-radius:10px;padding:.75rem 1rem;margin:0 0 1rem}
    p{margin:0 0 .5rem}
    div{display:flex;gap:.5rem;flex-wrap:wrap}
    button{min-height:44px}
  `],
  template: `
    @if (install.available() && !install.dismissed()) {
      <section aria-label="Install the app">
        @if (install.canPrompt()) {
          <p>Add this app to your home screen to open it like any other app.</p>
        } @else {
          <p><strong>Add this app to your home screen first, then sign in from its icon.</strong> Tap Share, then Add to Home Screen.</p>
        }
        <div>
          @if (install.canPrompt()) { <button type="button" class="btn btn-primary" data-action="install" (click)="install.install()">Install app</button> }
          <button type="button" class="btn btn-secondary" data-action="dismiss" (click)="install.dismiss()">Not now</button>
        </div>
      </section>
    }
  `,
})
export class InstallCardComponent {
  readonly install = inject(InstallService);
}
