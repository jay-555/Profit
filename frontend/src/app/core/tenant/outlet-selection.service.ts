import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TenantService } from './tenant.service';
import { AuthService } from '../auth/auth.service';
interface OutletChoice { id: string; tenantId: string; name: string; isActive: boolean; }
@Injectable({ providedIn: 'root' })
export class OutletSelectionService {
  private readonly http = inject(HttpClient);
  private readonly tenant = inject(TenantService);
  private readonly auth = inject(AuthService);
  private readonly url = environment.apiBaseUrl + '/tenants/current/outlet-context';
  private generation = 0;
  private requestRole: string | undefined;
  private readonly blockers = signal<(() => boolean)[]>([]);
  readonly blocked = computed(() => this.blockers().some(check => check()));
  registerBlocker(check: () => boolean): () => void {
    this.blockers.update(items => [...items, check]);
    return () => this.blockers.update(items => items.filter(item => item !== check));
  }
  readonly loaded = signal(false);
  readonly choices = signal<OutletChoice[]>([]);
  readonly selected = signal<OutletChoice | null>(null);
  private readonly _selectionRevision = signal(0);
  readonly selectionRevision = this._selectionRevision.asReadonly();
  private replaceSelection(next: OutletChoice | null): void {
    const previous = this.selected();
    if (previous?.id !== next?.id || previous?.tenantId !== next?.tenantId || previous?.isActive !== next?.isActive)
      this._selectionRevision.update(n => n + 1);
    this.selected.set(next);
  }
  readonly loading = signal(false);
  readonly error = signal('');
  constructor() {
    effect(() => {
      const tenant = this.tenant.activeTenantId();
      const user = this.auth.user()?.id;
      const role = this.tenant.activeTenant()?.role;
      untracked(() => void this.load(tenant, user, role));
    });
  }
  private key(tenant: string, user: string) { return 'hos_outlet_' + user + '_' + tenant; }
  private read(key: string) { try { return sessionStorage.getItem(key); } catch { return null; } }
  private write(key: string, id: string) { try { if (id) sessionStorage.setItem(key, id); else sessionStorage.removeItem(key); } catch {} }
  reload() { if (this.blocked() || this.loading()) return; void this.load(this.tenant.activeTenantId(), this.auth.user()?.id, this.tenant.activeTenant()?.role); }
  // Security refresh deliberately ignores dirty-form blockers; revocation is not a voluntary switch.
  async revalidate(): Promise<boolean> {
    const tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    const role = this.tenant.activeTenant()?.role;
    if (!tenant || !user || !role || this.loading()) return false;
    const previous = this.selected()?.id;
    const generation = ++this.generation;
    this.requestRole = role;
    this.loading.set(true);
    try {
      const items = await firstValueFrom(this.http.get<OutletChoice[]>(this.url + '/available'));
      if (!this.current(generation, tenant, user)) return false;
      const allowed = items.filter(o => o.tenantId === tenant && o.isActive);
      this.choices.set(allowed);
      this.loaded.set(true);
      if (previous && !allowed.some(o => o.id === previous)) {
        this.replaceSelection(null);
        this.write(this.key(tenant, user), '');
        this.error.set('Your access to the selected outlet has changed.');
        return true;
      }
      return false;
    } catch (error) {
      if (this.current(generation, tenant, user) && error instanceof HttpErrorResponse && [401,403].includes(error.status)) {
        this.replaceSelection(null); this.choices.set([]); this.loaded.set(false);
        this.write(this.key(tenant,user),'');
        this.error.set('Your outlet access could not be authorized.');
        return true;
      }
      // Network failure is not evidence of revocation.
      return false;
    } finally {
      if (this.current(generation, tenant, user)) this.loading.set(false);
    }
  }
  private async load(tenant: string | null, user: string | undefined, role: string | undefined) {
    const generation = ++this.generation;
    this.requestRole = role;
    this.loaded.set(false); this.choices.set([]); this.replaceSelection(null); this.error.set(''); this.loading.set(false);
    if (!tenant || !user || !role) return;
    this.loading.set(true);
    try {
      const items = await firstValueFrom(this.http.get<OutletChoice[]>(this.url + '/available'));
      if (!this.current(generation, tenant, user)) return;
      this.choices.set(items.filter(o => o.tenantId === tenant && o.isActive));
      this.loaded.set(true);
      const saved = this.read(this.key(tenant, user));
      const id = this.choices().find(outlet => outlet.id === saved)?.id ?? this.choices()[0]?.id;
      this.write(this.key(tenant, user), '');
      if (id) await this.choose(id, true);
    } catch { if (this.current(generation, tenant, user)) this.error.set('Unable to load outlets. Please retry.'); }
    finally { if (this.current(generation, tenant, user)) this.loading.set(false); }
  }
  private current(generation: number, tenant: string, user: string) {
    return generation === this.generation && tenant === this.tenant.activeTenantId() && user === this.auth.user()?.id && this.requestRole === this.tenant.activeTenant()?.role;
  }
  async choose(id: string, restoring = false) {
    if ((!restoring && (this.blocked() || this.loading())) || !this.choices().some(outlet => outlet.id === id)) return;
    const tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    this.requestRole = this.tenant.activeTenant()?.role;
    const generation = ++this.generation;
    this.replaceSelection(null); this.error.set(''); this.loading.set(false);
    if (!tenant || !user) return;
    this.write(this.key(tenant, user), '');
    this.loading.set(true);
    try {
      const item = await firstValueFrom(this.http.get<OutletChoice>(this.url, { headers: { 'X-Outlet-Id': id } }));
      if (!this.current(generation, tenant, user)) return;
      if (item.id !== id || item.tenantId !== tenant || !item.isActive) throw new Error('Invalid outlet');
      this.replaceSelection(item); this.write(this.key(tenant, user), id);
    } catch { if (this.current(generation, tenant, user)) { this.choices.set([]); this.loaded.set(false); this.error.set('Unable to validate outlet. Refresh and try again.'); } }
    finally { if (this.current(generation, tenant, user)) this.loading.set(false); }
  }
}
