import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';

@Component({
  selector: 'app-unauthorized',
  standalone: true,
  imports: [RouterLink],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div style="max-width: 480px; margin: 4rem auto; padding: 0 1rem;">
      <div class="card">
        <h2 style="margin-top: 0;">Access Denied</h2>
        <p>You do not have permission to view this page or perform this action.</p>
        <a class="btn btn-primary" routerLink="/">Back to Dashboard</a>
      </div>
    </div>
  `
})
export class UnauthorizedComponent {}
