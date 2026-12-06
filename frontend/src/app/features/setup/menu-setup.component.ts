import { Component } from '@angular/core';

@Component({
  selector: 'app-menu-setup',
  standalone: true,
  template: `
    <div class="book-page">
      <header class="table-setup-head">
        <div class="setup-page-title">
          <span class="setup-page-mark" aria-hidden="true">
            <svg viewBox="0 0 24 24"><path d="M6 4h12v16H6z" /><path d="M9 8h6M9 12h6M9 16h4" /></svg>
          </span>
          <div>
            <h1 class="book-title">Menu Setup</h1>
            <p class="book-note">Categories and dishes for this restaurant.</p>
          </div>
        </div>
      </header>

      <section class="book-card">
        <h2>No menu yet</h2>
        <p class="book-note">Dishes are not on the menu yet. Categories and prices will be added here.</p>
      </section>
    </div>
  `
})
export class MenuSetupComponent {}
