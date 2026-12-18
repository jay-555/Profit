import { OperationsHeaderComponent } from '../../shared/ui/operations-header.component';
import { Component, ChangeDetectionStrategy, inject } from '@angular/core';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { RouterLink } from '@angular/router';
import { OutletEditorComponent } from './outlet-editor.component';

@Component({
  selector: 'app-outlet-setup',
  standalone: true,
  imports: [OperationsHeaderComponent, RouterLink, OutletEditorComponent],
  changeDetection: ChangeDetectionStrategy.Eager,
  template: `
    <div class="ops-page">
      <nav aria-label="Breadcrumb"><a routerLink="/setup">Setup</a> / Outlets</nav>
      <app-operations-header outlet="Restaurant setup" heading="Outlet management"
        detail="Create locations and keep outlet names and codes up to date." />
      <section class="book-card">
        <h2>Configuration scope</h2>
        <p class="book-note">Choose the active outlet in the header before configuring its tables or tax policies. Editing an outlet here does not switch locations.</p>
        <div class="book-actions">
          <a routerLink="/setup/general">General setup</a>
          <a routerLink="/setup/tables">Tables and areas</a>
          <a routerLink="/setup/billing">Billing and taxes</a>
          <a routerLink="/setup/onboarding">Check setup progress</a>
        </div>
      </section>
      
      <app-outlet-editor (outletsChanged)="selection.reload()" />
    </div>
  `
})
export class OutletSetupComponent {
  readonly selection = inject(OutletSelectionService);
}
