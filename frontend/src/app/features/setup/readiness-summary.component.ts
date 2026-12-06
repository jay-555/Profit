import { Component, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { SetupReadinessService } from './setup-readiness.service';
@Component({
 selector:'app-readiness-summary', standalone:true, imports:[RouterLink], providers:[SetupReadinessService],
 template:`<section class="ops-panel" aria-label="Restaurant configuration">
 <h2 class="ops-panel-title">Setup readiness</h2>
 <p class="ops-panel-sub">{{ state.outlet.selected()?.name || 'Select an outlet in the header' }}</p>
 @if (state.loading()) { <p role="status">Checking saved configuration…</p> }
 @else {
 <p role="status">{{ state.completed() }} of {{ state.steps().length }} basic checks complete</p>
 <progress [value]="state.percent()" max="100" aria-label="Basic setup checks"></progress>
 @if (state.next(); as next) { <p>{{ next.status === 'unknown' ? 'Check or retry: ' : 'Recommended next: ' }}<a [routerLink]="next.route">{{ next.title }}</a></p> }
 @else { <p>Basic configuration checks complete.</p> }
 }
 <p class="ops-panel-sub">Not a certification of operational or security readiness.</p>
 <a routerLink="/setup/onboarding">View setup guide</a>
 <button type="button" (click)="state.refresh()" [disabled]="state.loading()">Refresh</button>
 </section>`,styles:[`progress{width:100%;accent-color:var(--accent-primary)}button{margin-inline-start:1rem}`]
})
export class ReadinessSummaryComponent { readonly state = inject(SetupReadinessService); }
