import { Component, effect, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TenantService } from '../../core/tenant/tenant.service';
import { AuthService } from '../../core/auth/auth.service';

interface OutletChoice { id: string; tenantId: string; name: string; isActive: boolean; }

@Component({
  selector: 'app-outlet-context-selector',
  standalone: true,
  template: `
    <section class="book-card desk-form">
      <h2>Outlet selection preview</h2>
      <p class="book-note">This selection is validated by the server. Existing tables, General Setup and billing still use their current configuration until outlet scoping is enabled.</p>
      @if (loading()) { <p role="status">Loading outlets…</p> }
      @if (error()) { <p role="alert">{{ error() }}</p> }
      @if (!loading() && !choices().length && !error()) { <p>No active outlets available.</p> }
      @if (choices().length) {
        <label for="context-outlet">Outlet</label>
        <select id="context-outlet" class="desk-input" [value]="selected()?.id ?? ''" [disabled]="loading()" (change)="choose($any($event.target).value)">
          <option value="">Select an outlet</option>
          @for (item of choices(); track item.id) { <option [value]="item.id">{{ item.name }}</option> }
        </select>
      }
      @if (selected(); as item) { <p role="status">Validated outlet: {{ item.name }}</p> }
      <div class="book-actions"><button type="button" class="book-primary" [disabled]="loading()" (click)="reload()">Refresh outlets</button></div>
    </section>
  `
})
export class OutletContextSelectorComponent {
  private readonly http = inject(HttpClient);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly url = environment.apiBaseUrl + '/tenants/current/outlet-context';
  private generation = 0;
  readonly choices = signal<OutletChoice[]>([]);
  readonly selected = signal<OutletChoice | null>(null);
  readonly loading = signal(false);
  readonly error = signal('');
  constructor() {
    effect(() => {
      const tenant = this.tenant.activeTenantId();
      const user = this.auth.user()?.id;
      void this.load(tenant, user);
    });
  }
  private key(tenant: string, user: string) { return 'hos_outlet_' + user + '_' + tenant; }
  private read(key: string) { try { return sessionStorage.getItem(key); } catch { return null; } }
  private write(key: string, id: string) { try { if (id) sessionStorage.setItem(key, id); else sessionStorage.removeItem(key); } catch {} }
  reload() { void this.load(this.tenant.activeTenantId(), this.auth.user()?.id); }
  private async load(tenant: string | null, user: string | undefined) {
    const generation = ++this.generation;
    this.choices.set([]); this.selected.set(null); this.error.set(''); this.loading.set(false);
    if (!tenant || !user) return;
    this.loading.set(true);
    try {
      const items = await firstValueFrom(this.http.get<OutletChoice[]>(this.url + '/available'));
      if (!this.current(generation, tenant, user)) return;
      this.choices.set(items.filter(o => o.tenantId === tenant && o.isActive));
      const saved = this.read(this.key(tenant, user));
      const id = this.choices().find(o => o.id === saved)?.id ?? (this.choices().length === 1 ? this.choices()[0].id : '');
      this.write(this.key(tenant, user), '');
      if (id) await this.choose(id);
    } catch { if (this.current(generation, tenant, user)) this.error.set('Unable to load outlets. Please retry.'); }
    finally { if (this.current(generation, tenant, user)) this.loading.set(false); }
  }
  private current(generation: number, tenant: string, user: string) {
    return generation === this.generation && tenant === this.tenant.activeTenantId() && user === this.auth.user()?.id;
  }
  async choose(id: string) {
    const tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    const generation = ++this.generation;
    this.selected.set(null); this.error.set(''); this.loading.set(false);
    if (!tenant || !user) return;
    this.write(this.key(tenant, user), '');
    if (!this.choices().some(o => o.id === id)) return;
    this.loading.set(true);
    try {
      const item = await firstValueFrom(this.http.get<OutletChoice>(this.url, { headers: { 'X-Outlet-Id': id } }));
      if (!this.current(generation, tenant, user)) return;
      if (item.id !== id || item.tenantId !== tenant || !item.isActive) throw new Error('Invalid outlet');
      this.selected.set(item); this.write(this.key(tenant, user), id);
    } catch { if (this.current(generation, tenant, user)) this.error.set('Unable to validate outlet. Refresh and try again.'); }
    finally { if (this.current(generation, tenant, user)) this.loading.set(false); }
  }
}
