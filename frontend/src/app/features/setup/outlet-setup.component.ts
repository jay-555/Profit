import { OutletContextSelectorComponent } from './outlet-context-selector.component';
import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { OutletEditorComponent } from './outlet-editor.component';

@Component({
  selector: 'app-outlet-setup',
  standalone: true,
  imports: [RouterLink, OutletEditorComponent, OutletContextSelectorComponent],
  template: `
    <div class="book-page">
      <nav aria-label="Breadcrumb"><a routerLink="/setup">Setup</a> / Outlets</nav>
      <header class="table-setup-head">
        <div>
          <h1 class="book-title">Outlet Management</h1>
          <p class="book-note">Manage locations belonging to your restaurant.</p>
        </div>
      </header>
      <section class="book-card">
        <h2>Configuration scope</h2>
        <p class="book-note">General Setup retains the existing restaurant and outlet details form. Tables currently use the first active outlet; selecting or editing an outlet here does not switch that context.</p>
        <a routerLink="/setup/general">Open General Setup</a>
      </section>
      <app-outlet-context-selector />
      <app-outlet-editor />
    </div>
  `
})
export class OutletSetupComponent {}
