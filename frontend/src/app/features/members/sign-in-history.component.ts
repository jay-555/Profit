import { Component, OnInit, inject, signal } from '@angular/core';
import { HttpClient, HttpParams } from '@angular/common/http';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { firstValueFrom } from 'rxjs';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { environment } from '../../../environments/environment';

interface Entry {
  at: string; memberId: string; name: string | null; kind: string; method: string;
  device: string | null; outlet: string | null; by: string | null;
}

const WHAT: Record<string, string> = {
  signed_in: 'Signed in',
  wrong_pin: 'Wrong PIN',
  locked: 'PIN locked after wrong tries',
  approval_wrong: 'Wrong PIN at an approval',
  approval_locked: 'Approvals locked after wrong tries',
  signed_out_everywhere: 'Signed out everywhere',
  signed_out: 'Signed out everywhere',
  pin_registered: 'PIN account created',
  pin_reset: 'PIN reset',
  pin_changed: 'Changed their PIN',
  pin_unlocked: 'PIN unlocked',
  device_removed: 'Device removed',
  device_code_issued: 'New device code issued',
  code_changed: 'Employee ID changed',
  mobile_changed: 'Mobile number changed'
};

const HOW = new Map([['pin', 'PIN on their own device'], ['till', 'Till'], ['password', 'Email and password']]);

/** Who signed in, when and where, plus wrong tries, lockouts and changes to how people sign in. */
@Component({
  selector: 'app-sign-in-history',
  standalone: true,
  imports: [FormsModule, DatePipe],
  styles: [`
    :host,label {display:grid;gap:.75rem;min-width:0}
    label {gap:.35rem;font-weight:600;max-width:20rem}
    article {display:grid;gap:.25rem;padding:.7rem 0;border-bottom:1px solid var(--border-strong);overflow-wrap:anywhere}
    article.warn strong {color:var(--status-danger-ink)}
  `],
  template: `
    @if (error()) { <p role="alert" class="desk-alert is-error">{{ error() }}</p> }
    <section class="book-card">
      <h2>Sign-in history</h2>
      <p class="book-note">The last 90 days, newest first. Wrong email passwords are in the activity log instead.</p>
      <label>Person<select class="desk-input" name="person" [ngModel]="person()" (ngModelChange)="choose($event)">
        <option value="">Everyone</option>
        @for (p of people(); track p.id) { <option [value]="p.id">{{ p.name }}</option> }
      </select></label>
      @for (entry of rows(); track $index) {
        <article [class.warn]="warns(entry)">
          <strong>{{ entry.name }} · {{ what(entry) }}</strong>
          <span>{{ entry.at | date:'d MMM, h:mm a' }}{{ details(entry) }}</span>
        </article>
      } @empty { @if (!loading()) { <p class="book-note">Nothing recorded yet.</p> } }
      @if (loading()) { <p class="book-note" role="status">Loading…</p> }
    </section>
  `
})
export class SignInHistoryComponent implements OnInit {
  private readonly http = inject(HttpClient);
  readonly rows = signal<Entry[]>([]);
  readonly people = signal<{ id: string; name: string }[]>([]);
  readonly person = signal('');
  readonly loading = signal(false);
  readonly error = signal('');
  private request = 0;

  ngOnInit(): Promise<void> {
    return this.load();
  }

  choose(person: string): Promise<void> {
    this.person.set(person);
    return this.load();
  }

  what(entry: Entry): string {
    return WHAT[entry.kind] ?? entry.kind;
  }

  warns(entry: Entry): boolean {
    return /wrong|locked/.test(entry.kind);
  }

  details(entry: Entry): string {
    // An email sign-in recorded without a password is a passkey.
    const how = entry.kind === 'signed_in' && entry.method === 'account' ? 'Passkey' : HOW.get(entry.method);
    return [how, entry.device, entry.outlet, entry.by ? 'by ' + entry.by : '']
      .filter((part, i, all) => part && all.indexOf(part) === i).map(part => ' · ' + part).join('');
  }

  private async load(): Promise<void> {
    const request = ++this.request;
    this.loading.set(true);
    this.error.set('');
    try {
      const params = this.person() ? new HttpParams().set('memberId', this.person()) : new HttpParams();
      const rows = await firstValueFrom(this.http.get<Entry[]>(environment.apiBaseUrl + '/sign-ins', { params }));
      if (request !== this.request) return;
      this.rows.set(rows);
      if (!this.person()) {
        this.people.set([...new Map(rows.map(r => [r.memberId, { id: r.memberId, name: r.name ?? 'Unnamed' }])).values()]
          .sort((a, b) => a.name.localeCompare(b.name)));
      }
    } catch (error) {
      if (request === this.request) { this.rows.set([]); this.error.set(extractApiErrorMessage(error)); }
    } finally {
      if (request === this.request) this.loading.set(false);
    }
  }
}
