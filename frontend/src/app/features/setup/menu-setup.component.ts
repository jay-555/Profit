import { Component } from '@angular/core';

@Component({
  selector: 'app-menu-setup',
  standalone: true,
  template: `
    <div class="book-page">
      <header class="table-setup-head">
        <div>
          <h1 class="book-title">Menu Setup</h1>
          <p class="book-note">Categories and dishes for this restaurant.</p>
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
