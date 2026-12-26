import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { InstallService } from '../../core/pwa/install.service';

/** Offers to put the app on the home screen, on the sign-in screen. */
@Component({
  selector: 'app-install-card',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  styles: [`
    section{background:linear-gradient(160deg,var(--accent-tint),var(--bg-surface) 70%);border:1px solid var(--accent-border);border-radius:var(--radius-lg);padding:16px;display:grid;gap:14px;box-shadow:0 8px 24px rgb(46 48 128 / .1)}
    header{display:grid;grid-template-columns:auto 1fr auto;gap:12px;align-items:center}
    img{width:52px;height:52px;border-radius:12px;box-shadow:0 4px 10px rgb(46 48 128 / .25)}
    h2{margin:0;font-family:var(--font-display);font-size:1.1rem;line-height:1.25;color:var(--ink-primary)}
    p{margin:2px 0 0;font-size:13.5px;line-height:1.4;color:var(--ink-secondary)}
    .close{align-self:start;width:44px;height:44px;margin:-8px -8px 0 0;border:0;border-radius:50%;background:transparent;color:var(--ink-secondary);cursor:pointer;display:grid;place-items:center}
    .close:hover{background:var(--accent-tint);color:var(--accent-ink)}
    svg{width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
    .install{min-height:48px;width:100%;display:flex;align-items:center;justify-content:center;gap:8px;font-size:1rem}
    ol{list-style:none;margin:0;padding:0;display:grid;gap:8px;counter-reset:step}
    li{counter-increment:step;display:flex;align-items:center;gap:10px;padding:10px 12px;background:var(--bg-surface);border:1px solid var(--border-hairline);border-radius:10px;font-size:14px;color:var(--ink-primary)}
    li::before{content:counter(step);flex:none;width:24px;height:24px;border-radius:50%;display:grid;place-items:center;background:var(--accent-primary);color:#fff;font-size:12px;font-weight:700}
    li span{flex:1}
    li svg{color:var(--accent-primary)}
  `],
  template: `
    @if (install.available() && !install.dismissed()) {
      <section aria-labelledby="install-title">
        <header>
          <img src="/icons/icon-192.png" alt="" width="52" height="52">
          <div>
            @if (install.canPrompt()) {
              <h2 id="install-title">Install Hospitality OS</h2>
              <p>Opens full screen, one tap from your home screen.</p>
            } @else {
              <h2 id="install-title">Add to your home screen</h2>
              <p>Do this first, then sign in from the new icon.</p>
            }
          </div>
          <button type="button" class="close" aria-label="Not now" title="Not now" data-action="dismiss" (click)="install.dismiss()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
          </button>
        </header>
        @if (install.canPrompt()) {
          <button type="button" class="btn btn-primary install" data-action="install" (click)="install.install()">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 11l5 5 5-5M5 20h14"/></svg>Install app
          </button>
        } @else {
          <ol>
            <li><span>Tap <strong>Share</strong> in your browser</span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12M8 7l4-4 4 4M7 11H5v10h14V11h-2"/></svg></li>
            <li><span>Choose <strong>Add to Home Screen</strong></span>
              <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="4"/><path d="M12 8v8M8 12h8"/></svg></li>
          </ol>
        }
      </section>
    }
  `,
})
export class InstallCardComponent {
  readonly install = inject(InstallService);
}
