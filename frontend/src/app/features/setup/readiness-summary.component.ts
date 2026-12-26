import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SetupReadinessService } from './setup-readiness.service';

@Component({
  selector: 'app-readiness-summary',
  standalone: true,
  imports: [RouterLink],
  providers: [SetupReadinessService],
  template: `
    <section class="book-card readiness" aria-labelledby="readiness-title">
      <header class="readiness-head">
        <div>
          <h2 id="readiness-title">Setup readiness</h2>
          @if (state.outlet.selected(); as outlet) {
            <p class="book-note">{{ outlet.name }}</p>
          }
        </div>
        <div class="book-actions">
          <a routerLink="/setup/onboarding">View setup guide</a>
          <button type="button" (click)="state.refresh()" [disabled]="state.loading()">Refresh</button>
        </div>
      </header>
      @if (state.loading()) {
        <p class="book-note" role="status">Checking saved configuration…</p>
      } @else {
        <p class="book-note" role="status"><strong>{{ state.completed() }} of {{ state.steps().length }}</strong> setup checks complete</p>
        <progress [value]="state.percent()" max="100" aria-label="Setup checks complete"></progress>
        @if (!state.outlet.selected()) {
          <p class="book-note">Choose an outlet to check its tables, menu and tax policies.</p>
        }
        @if (state.outlet.selected() && state.next(); as next) {
          <p class="book-note">{{ next.status === 'unknown' ? 'Could not verify' : 'Recommended next step' }} · <a [routerLink]="next.route">{{ next.title }}</a></p>
        }
      }
    </section>
  `,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles: [`
    .readiness { display: grid; gap: 10px; }
    .readiness-head { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 10px; }
    .readiness-head h2 { margin: 0; }
    .readiness-head .book-note { margin-top: 4px; }
    progress { width: 100%; height: 8px; accent-color: var(--accent-primary); }
    .readiness a { overflow-wrap: anywhere; }
  `]
})
export class ReadinessSummaryComponent {
  readonly state = inject(SetupReadinessService);
}
