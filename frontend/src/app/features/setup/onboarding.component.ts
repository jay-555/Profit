import { Component, inject, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SetupReadinessService } from './setup-readiness.service';
@Component({
  selector:'app-onboarding', standalone:true, imports:[RouterLink], providers:[SetupReadinessService],
  template:`
  <div class="book-page">
    <header><h1 class="book-title">Set up your restaurant</h1><p class="book-note">Follow these steps using your existing configuration pages. Progress is checked from saved data.</p></header>
    <section class="book-card" aria-label="Setup progress">
      <h2>{{ outlet.selected()?.name || 'Select an outlet in the header' }}</h2>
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
      <button type="button" class="book-primary" (click)="refresh()" [disabled]="loading()">Refresh progress</button>
    </section>
    <section class="book-card steps" aria-label="Setup steps">
      @for (step of steps(); track step.route; let i = $index) {
        <article><span class="number">{{ i + 1 }}</span><div><h3>{{ step.title }}</h3><small>{{ i === 2 ? 'Selected outlet' : i === 1 ? 'Workspace' : 'Restaurant-wide' }} · {{ i === 2 ? 'Required for dine-in' : 'Basic configuration' }}</small><p class="book-note">{{ step.description }}</p><span>{{ step.status === 'complete' ? 'Complete' : step.status === 'incomplete' ? 'Needs setup' : 'Not verified' }}</span></div>@if (i !== 1) { <a [routerLink]="step.route">Configure</a> }</article>
      }
    </section>
    <a routerLink="/setup">All setup sections</a>
    <a routerLink="/">Return to dashboard</a>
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
