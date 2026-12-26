import { Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { AuthService } from '../../core/auth/auth.service';
import { TillService } from '../../core/auth/till.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { environment } from '../../../environments/environment';

interface Till { id: string; name: string; outletId: string; outletName: string; idleMinutes: number; lastUsedAt: string | null; }

/** Sets this computer up as a shared till, and lists, changes or removes the others. */
@Component({
  selector: 'app-tills',
  standalone: true,
  imports: [FormsModule, DatePipe],
  styles: [`
    :host,form,label {display:grid;gap:.75rem;min-width:0}
    label {gap:.35rem;font-weight:600}
    article {display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:.75rem;padding:.85rem 0;border-bottom:1px solid var(--border-strong)}
    article div {display:grid;gap:.4rem;overflow-wrap:anywhere}
    article label {display:flex;align-items:center;gap:.5rem}
    article input {width:5rem}
    button {min-height:44px}
  `],
  template: `
    @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
    <section class="book-card">
      <h2>Use this computer as a till</h2>
      <p class="book-note">Staff of one outlet tap their name and enter their PIN here. You are signed out when you set it up.</p>
      @if (tills.till(); as here) { <p class="book-note">This computer is already the till “{{ here.name }}”.</p> }
      <form #form="ngForm" aria-label="Set up a till" (ngSubmit)="form.valid && setUp()">
        <label>Outlet<select class="desk-input" name="outlet" required [(ngModel)]="outletId" [disabled]="busy()">
          <option value="">Choose an outlet</option>
          @for (o of outlets(); track o.id) { <option [value]="o.id">{{ o.name }}</option> }
        </select></label>
        <label>Till name<input class="desk-input" name="name" required maxlength="60" [(ngModel)]="name" [disabled]="busy()"/></label>
        <label>Lock after idle minutes<input class="desk-input" type="number" name="idle" required min="1" max="60" [(ngModel)]="idleMinutes" [disabled]="busy()"/></label>
        <div class="book-actions"><button type="submit" class="book-primary" [disabled]="busy() || !form.valid">Set up this computer</button></div>
      </form>
    </section>
    <section class="book-card"><h2>Tills</h2>
      @for (till of rows(); track till.id) {
        <article>
          <div><strong>{{ till.name }} · {{ till.outletName }}</strong>
            <span>{{ till.lastUsedAt ? 'Last used ' + (till.lastUsedAt | date:'d MMM, h:mm a') : 'Not used yet' }}</span></div>
          <span class="book-actions">
            <label>Lock after<input class="desk-input" type="number" min="1" max="60" [name]="'idle-' + till.id" [(ngModel)]="till.idleMinutes" [disabled]="busy()"/>min</label>
            <button type="button" [disabled]="busy() || !(till.idleMinutes >= 1 && till.idleMinutes <= 60)" (click)="save(till)">Save</button>
            <button type="button" [disabled]="busy()" (click)="remove(till)">Remove</button>
          </span>
        </article>
      } @empty { <p class="book-note">No tills yet.</p> }
    </section>
  `
})
export class TillsComponent implements OnInit {
  readonly tills = inject(TillService);
  private readonly http = inject(HttpClient);
  private readonly auth = inject(AuthService);
  private readonly members = inject(TenantMembersService);
  private readonly confirm = inject(ConfirmService);
  private readonly url = environment.apiBaseUrl + '/tills';
  readonly outlets = signal<{ id: string; name: string }[]>([]);
  readonly rows = signal<Till[]>([]);
  readonly busy = signal(false);
  readonly error = signal('');
  outletId = '';
  name = '';
  idleMinutes = 5;

  async ngOnInit(): Promise<void> {
    await this.run(async () => {
      this.outlets.set(await this.members.availableOutlets());
      await this.load();
    });
  }

  private async load(): Promise<void> {
    this.rows.set(await firstValueFrom(this.http.get<Till[]>(this.url)));
  }

  private async run(work: () => Promise<void>): Promise<void> {
    this.busy.set(true);
    this.error.set('');
    try { await work(); }
    catch (error) { this.error.set(extractApiErrorMessage(error)); }
    finally { this.busy.set(false); }
  }

  async setUp(): Promise<void> {
    if (this.busy()) return;
    const outlet = this.outlets().find(o => o.id === this.outletId);
    if (!outlet || !await this.confirm.ask({
      title: 'Set up this computer as a till?',
      message: `You will be signed out. Anyone here will see the names of ${outlet.name} staff, and needs their PIN to sign in.`,
      confirmLabel: 'Set up and sign out'
    })) return;
    await this.run(async () => {
      const till = { name: this.name.trim(), idleMinutes: this.idleMinutes, outletId: outlet.id };
      const made = await firstValueFrom(this.http.post<{ id: string; token: string }>(this.url, till));
      this.tills.register({ ...till, ...made });
      await this.auth.logout();
    });
  }

  async save(till: Till): Promise<void> {
    await this.run(async () => {
      await firstValueFrom(this.http.put(`${this.url}/${till.id}`, { name: till.name, idleMinutes: till.idleMinutes }));
      await this.load();
    });
  }

  async remove(till: Till): Promise<void> {
    if (!await this.confirm.ask({ title: `Remove ${till.name}?`, message: 'Anyone signed in on it is signed out at once.', confirmLabel: 'Remove', tone: 'danger' })) return;
    await this.run(async () => {
      await firstValueFrom(this.http.delete(`${this.url}/${till.id}`));
      if (this.tills.till()?.id === till.id) this.tills.forget();
      await this.load();
    });
  }
}
