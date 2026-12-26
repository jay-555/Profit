import { DestroyRef, Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import { environment } from '../../../environments/environment';
import { TenantService } from './tenant.service';
import { AuthService } from '../auth/auth.service';
import { Permission } from '../models/rbac.models';
interface OutletChoice {
  id: string;
  tenantId: string;
  name: string;
  isActive: boolean;
  outletRole?: string;
  permissions?: Permission[];
}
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
  /** Name of the outlet being opened, so the wait can say where the user is going. */
  readonly opening = signal('');
  readonly error = signal('');
  private readonly membershipRole = computed(() => this.tenant.activeTenant()?.role);
  private readonly pending = signal<{key:string; id:string}|null>(null);
  readonly pendingSwitch = computed(() => !!this.pending() && this.blocked());

  constructor() {
    const sync = (event: StorageEvent) => {
      const tenant=this.tenant.activeTenantId(), user=this.auth.user()?.id;
      if (!tenant || !user || !event.newValue || event.key !== this.key(tenant,user)) return;
      this.pending.set({key:event.key,id:event.newValue});
    };
    window.addEventListener('storage',sync);
    inject(DestroyRef).onDestroy(()=>window.removeEventListener('storage',sync));
    effect(() => {
      const request=this.pending();
      if (!request || this.loading() || this.blocked()) return;
      const tenant=this.tenant.activeTenantId(), user=this.auth.user()?.id;
      untracked(()=>{
        this.pending.set(null);
        if (!tenant || !user || request.key!==this.key(tenant,user) || request.id===this.selected()?.id) return;
        if (this.choices().some(item=>item.id===request.id)) void this.choose(request.id,true);
        else this.reload();
      });
    });
    effect(() => {
      const tenant = this.tenant.activeTenantId();
      const user = this.auth.user()?.id;
      const role = this.membershipRole();
      untracked(() => void this.load(tenant, user, role));
    });
  }
  /** A shared till belongs to one outlet, so whoever signs in on it is never asked. */
  private usable(items: OutletChoice[], tenant: string): OutletChoice[] {
    const till = this.auth.tillOutletId?.();
    return items.filter(o => o.tenantId === tenant && o.isActive && (!till || o.id === till));
  }
  private key(tenant: string, user: string) { return 'hos_outlet_' + user + '_' + tenant; }
  private read(key: string) { try { return localStorage.getItem(key); } catch { return null; } }
  private write(key: string, id: string) { try { if (id) localStorage.setItem(key, id); else localStorage.removeItem(key); } catch {} }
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
      const allowed = this.usable(items, tenant);
      this.choices.set(allowed);
      this.loaded.set(true);
      if (previous && !allowed.some(o => o.id === previous)) {
        this.replaceSelection(null);
        this.tenant.resetOutletAccess?.();
        this.write(this.key(tenant, user), '');
        this.error.set('Your access to the selected outlet has changed.');
        return true;
      }
      if (previous) {
        const verified=await firstValueFrom(this.http.get<OutletChoice>(this.url,{headers:{'X-Outlet-Id':previous}}));
        if (!this.current(generation,tenant,user)) return false;
        if (verified.id!==previous || verified.tenantId!==tenant || !verified.isActive)
          throw new HttpErrorResponse({status:403});
        const prior=this.selected();
        if (prior?.name!==verified.name || prior.outletRole!==verified.outletRole ||
            JSON.stringify(prior.permissions)!==JSON.stringify(verified.permissions)) this.replaceSelection(verified);
        this.tenant.setOutletAccess?.(verified.outletRole ?? null,verified.permissions ?? null);
      }
      return false;
    } catch (error) {
      if (this.current(generation, tenant, user) && error instanceof HttpErrorResponse && [401,403].includes(error.status)) {
        this.replaceSelection(null); this.tenant.resetOutletAccess?.(); this.choices.set([]); this.loaded.set(false);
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
    const previous = this.selected();
    const sameTenant = !!previous && previous.tenantId === tenant;
    if (!sameTenant) {
      this.opening.set('');
      this.loaded.set(false);
      this.choices.set([]);
      this.replaceSelection(null);
      this.tenant.resetOutletAccess?.();
    }
    this.error.set('');
    this.loading.set(false);
    if (!tenant || !user || !role) return;
    this.loading.set(true);
    try {
      const items = await firstValueFrom(this.http.get<OutletChoice[]>(this.url + '/available'));
      if (!this.current(generation, tenant, user)) return;
      const allowed = this.usable(items, tenant);
      this.choices.set(allowed);
      this.loaded.set(true);
      const saved = this.read(this.key(tenant, user));
      const id = allowed.find(outlet => outlet.id === saved)?.id ?? this.defaultOutlet(allowed, role)?.id;
      if (!id) {
        this.replaceSelection(null);
        this.tenant.resetOutletAccess?.();
        return;
      }
      await this.choose(id, true);
    } catch { if (this.current(generation, tenant, user)) this.error.set('Unable to load outlets. Please retry.'); }
    finally { if (this.current(generation, tenant, user)) this.loading.set(false); }
  }
  /** Staff with several outlets choose once, so their orders cannot start in the wrong kitchen. */
  private defaultOutlet(allowed: OutletChoice[], role: string): OutletChoice | undefined {
    return allowed.length === 1 || role === 'owner' || role === 'admin' ? allowed[0] : undefined;
  }
  private current(generation: number, tenant: string, user: string) {
    return generation === this.generation && tenant === this.tenant.activeTenantId() && user === this.auth.user()?.id && this.requestRole === this.tenant.activeTenant()?.role;
  }
  async choose(id: string, restoring = false) {
    if ((!restoring && (this.blocked() || this.loading())) || !this.choices().some(outlet => outlet.id === id)) return;
    const tenant = this.tenant.activeTenantId(), user = this.auth.user()?.id;
    this.requestRole = this.tenant.activeTenant()?.role;
    const generation = ++this.generation;
    const previous = this.selected();
    this.error.set('');
    if (!tenant || !user) return;
    this.opening.set(this.choices().find(outlet => outlet.id === id)?.name ?? '');
    this.loading.set(true);
    try {
      const item = await firstValueFrom(this.http.get<OutletChoice>(this.url, { headers: { 'X-Outlet-Id': id } }));
      if (!this.current(generation, tenant, user)) return;
      if (item.id !== id || item.tenantId !== tenant || !item.isActive) throw new Error('Invalid outlet');
      this.replaceSelection(item);
      this.tenant.setOutletAccess?.(item.outletRole ?? null, item.permissions ?? null);
      if (!restoring || !this.pending()) this.write(this.key(tenant, user), id);
    } catch (error) {
      if (!this.current(generation, tenant, user)) return;
      const denied = error instanceof HttpErrorResponse && [401, 403].includes(error.status);
      const invalid = error instanceof Error && error.message === 'Invalid outlet';
      if ((denied || invalid) && (!previous || previous.id === id)) {
        this.replaceSelection(null);
        this.tenant.resetOutletAccess?.();
        this.choices.set([]);
        this.loaded.set(false);
      }
      this.error.set('Unable to validate outlet. Refresh and try again.');
    }
    finally { if (this.current(generation, tenant, user)) this.loading.set(false); }
  }
}
