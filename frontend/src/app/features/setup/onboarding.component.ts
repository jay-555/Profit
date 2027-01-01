import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SetupReadinessService } from './setup-readiness.service';
@Component({
  selector:'app-onboarding', standalone:true, imports:[RouterLink, OperationsHeaderComponent], providers:[SetupReadinessService],
  template:`
  <div class="ops-page">
    <app-operations-header heading="Set up your restaurant"
      [outlet]="outlet.selected()?.name || 'Restaurant setup'"
      detail="Review saved settings for each location before opening for service."
      action="Refresh progress" [disabled]="loading()" (refresh)="refresh()" />
    <section class="book-card" aria-label="Setup progress">
      <h2>Setup progress</h2>
      <label>Review outlet
        <select class="desk-input" [value]="outlet.selected()?.id || ''"
          [disabled]="outlet.loading() || outlet.blocked()" (change)="outlet.choose($any($event.target).value)">
          <option value="" disabled>Select an outlet</option>
          @for (choice of outlet.choices(); track choice.id) {
            <option [value]="choice.id" [selected]="choice.id === outlet.selected()?.id">{{ choice.name }}</option>
          }
        </select>
      </label>
      <p class="book-note">This changes the active outlet throughout the workspace.</p>
      @if (outlet.error()) { <p role="alert">{{ outlet.error() }}</p> }
      <p role="status">{{ loading() ? 'Checking configuration…' : completed() + ' of ' + steps().length + ' checks complete' }}</p>
      <progress [value]="percent()" max="100" aria-label="Configuration checks completed"></progress>
      @if (!loading()) {
        <p role="status">{{ state.readiness() === 'complete' ? 'Basic configuration complete' : state.readiness() === 'unknown' ? 'Some configuration checks could not be verified' : 'Configuration needs attention' }}</p>
        @if (!outlet.selected()) {
          <p class="book-note">Choose an outlet in the header to check its tables.</p>
        }
        @if (state.outlet.selected() && state.next(); as next) {
          <p>Recommended next step: <a [routerLink]="next.route">{{ next.title }}</a></p>
        }
      }
      <p class="book-note">Configuration checks are not a production readiness or security certification.</p>

    </section>
    <section class="book-card steps" aria-label="Setup steps">
      @for (step of steps(); track step.title; let i = $index) {
        <article><span class="number">{{ i + 1 }}</span><div><h3>{{ step.title }}</h3><small>{{ step.scope || 'Restaurant-wide' }}</small><p class="book-note">{{ step.description }}</p><span>{{ step.status === 'complete' ? 'Complete' : step.status === 'incomplete' ? 'Needs setup' : 'Not verified' }}</span></div><a [routerLink]="step.route" [attr.aria-label]="'Configure ' + step.title">{{ step.status === 'complete' ? 'Review' : 'Configure' }}</a></article>
      }
    </section>
    <section class="book-card">
      <h2>Prepare the team</h2>
      <p class="book-note">Invite staff, assign their outlets and check their duties before the first shift.</p>
      <div class="book-actions">
        <a routerLink="/members">Manage team</a>
        <a routerLink="/settings/roles">Review roles</a>
        <a routerLink="/setup">All setup sections</a>
      </div>
    </section>
  </div>`,
  changeDetection: ChangeDetectionStrategy.Eager,
  styles:[`progress{width:100%;accent-color:var(--accent-primary)} .steps article{display:grid;grid-template-columns:2rem minmax(0,1fr) auto;gap:1rem;align-items:center;padding:1rem 0;border-bottom:1px solid var(--border-subtle)} .steps h3,.steps p{margin:0 0 .4rem}.number{font-weight:600}.steps a{color:var(--accent-ink);padding:.75rem 0}@media(max-width:520px){.steps article{grid-template-columns:2rem minmax(0,1fr)}.steps a{grid-column:2}}`]
})
export class OnboardingComponent {
  readonly state = inject(SetupReadinessService);
  readonly outlet = this.state.outlet;
  readonly steps = this.state.steps;
  readonly loading = this.state.loading;
  readonly percent = this.state.percent;
  readonly completed = this.state.completed;
  refresh(): Promise<void> { return this.state.refresh(); }
}
