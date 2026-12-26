import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { extractApiErrorMessage, SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';

export interface CashfreeOAuthState {
  configured: boolean;
  environment: string;
  connected: boolean;
  merchantId: string | null;
  expiresAt: string | null;
}

export interface CashfreeOnboardingState {
  configured: boolean;
  environment: string;
  merchantId: string | null;
  status: 'not_started' | 'creating' | 'pending_kyc' | 'under_review' | 'active' | 'rejected' | 'unknown';
  rawStatus: string | null;
  lastSyncedAt: string | null;
}

export interface OutletPolicy {
  version: number;
  inherit: boolean;
  cash: boolean;
  upi: boolean;
  debitCard: boolean;
  creditCard: boolean;
  bankTransfer: boolean;
  online: boolean;
  gateway?: 'cashfree' | 'razorpay';
  payee: string;
  terminal: string;
}

@Component({
  selector: 'app-outlet-payments',
  standalone: true,
  styles: [`
    .choices {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr));gap:.65rem}
    .choices label {display:flex;align-items:center;gap:.65rem;min-height:48px;padding:.75rem;border:1px solid #d5dae3;border-radius:10px}
    .choices label:has(:checked) {background:#f1f4ff;border-color:#929ce8;color:#282f6e}
    .choices input {width:18px;height:18px;flex:none}
    :host {display:grid;gap:1rem;min-width:0}
    .account,.heading {display:flex;flex-wrap:wrap;align-items:center;gap:.75rem}
    .account {justify-content:space-between;gap:1rem}
    .summary {flex:1 1 21rem;min-width:0;display:grid;gap:.5rem}
    .summary h2,.summary p {margin:0}
    .status {font-size:.8rem;font-weight:600;border-radius:1rem;padding:.25rem .65rem;background:#fff2d6;color:#764600}
    .connected {background:#def5e8;color:#155b39}
    .account button {min-height:44px}
    .merchant-link {display:grid;gap:.65rem;flex:1 0 100%;min-width:0;border-top:1px solid #d5dae3;padding-top:1rem}
    .merchant-link label {display:grid;gap:.4rem}
    .merchant-link input {min-width:0;width:100%;box-sizing:border-box}
    .merchant-link p,.gateway-note {margin:0;overflow-wrap:anywhere}
    .gateway-note {flex:1 0 100%}
    @media(max-width:540px){.account .book-actions,.account button{width:100%}}
  `],
  template: `
    <section class="book-card account" aria-labelledby="razorpay-title">
      <div class="summary">
        <p class="book-kicker">Payment gateway · All outlets</p>
        <div class="heading">
          <h2 id="razorpay-title">Razorpay</h2>
          <span role="status" class="status" [class.connected]="connected()">{{ status() }}</span>
        </div>
        <p>Accept UPI, cards, wallets and net banking through Razorpay Checkout.</p>
        <p id="razorpay-help" class="book-note">{{ help() }}</p>
      </div>
      <div class="book-actions">
        @if (failed()) {
          <button type="button" (click)="retry()" [disabled]="busy() || dirty()">Retry</button>
        }
        <button type="button" [class.book-primary]="!connected()" aria-describedby="razorpay-help"
          [disabled]="!canManage()" (click)="manage()">{{ connected() ? 'Disconnect' : direct() ? 'Verify & connect test account' : 'Connect Razorpay' }}</button>
      </div>
    </section>
    <section class="book-card account" aria-labelledby="cashfree-title">
      <div class="summary">
        <p class="book-kicker">Partner Sandbox</p>
        <div class="heading">
          <h2 id="cashfree-title">Cashfree</h2>
          <span role="status" class="status" [class.connected]="cashfreeOAuth()?.connected || cashfree()?.status === 'active'">{{ cashfreeStatusLabel() }}</span>
        </div>
        <p>Choose an existing test merchant or start onboarding. This connection applies to all outlets in this restaurant.</p>
        <p id="cashfree-help" class="book-note">{{ cashfreeHelp() }}</p>
        @if (cashfreeStorage() === false) {
          <p class="book-note">Cashfree checkout is unavailable until sandbox payment storage is enabled in the development API.</p>
        }
      </div>
      <div class="book-actions">
        @if (cashfree()?.configured && cashfree()?.status !== 'active' && !cashfreeOAuth()?.connected && !linkOpen()) {
          <button type="button" class="book-primary" [disabled]="cashfreeBusy() || busy() || cashfreeChecking()"
            (click)="linkOpen.set(true); cashfreeNote.set('')">Link existing merchant</button>
        }
        @if (cashfreeOAuth(); as oauth) {
          @if (oauth.connected || (oauth.configured && cashfree()?.status !== 'active')) {
            <button type="button" aria-describedby="cashfree-help"
              [disabled]="cashfreeBusy() || busy() || dirty() || linkOpen()" (click)="manageCashfreeOAuth()">
              {{ oauth.connected ? 'Disconnect Cashfree' : oauth.expiresAt ? 'Reconnect with OAuth' : 'Connect with OAuth' }}
            </button>
          }
        }
        @if (!linkOpen() && cashfree(); as cf) {
          @if (!cashfreeOAuth()?.connected && cf.configured && (cf.status === 'not_started' || cf.status === 'creating')) {
            <button type="button" aria-describedby="cashfree-help"
              [disabled]="cashfreeBusy() || busy()" (click)="startCashfree()">Start onboarding</button>
          } @else if (!cashfreeOAuth()?.connected && cf.configured && cf.status !== 'active') {
            <button type="button" aria-describedby="cashfree-help"
              [disabled]="cashfreeBusy() || busy()" (click)="continueCashfreeKyc()">Continue KYC</button>
          }
          @if (!cashfreeOAuth()?.connected && cf.configured && cf.status !== 'not_started' && cf.status !== 'creating') {
            <button type="button" [disabled]="cashfreeBusy() || busy()" (click)="refreshCashfree()">Refresh status</button>
          }
          @if (cashfreeKycUrl(); as kycUrl) {
            <a [href]="kycUrl" target="_blank" rel="noopener noreferrer">Open Cashfree KYC</a>
          }
        }
      </div>
      @if (linkOpen()) {
        <div class="merchant-link">
          <label>Cashfree merchant ID
            <input class="desk-input" type="text" maxlength="100" autocomplete="off" spellcheck="false"
              aria-describedby="merchant-hint" [disabled]="cashfreeBusy()" [value]="merchantId()"
              (input)="merchantId.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); linkExisting()">
          </label>
          <p class="book-note" id="merchant-hint">Copy the ID from Cashfree Partner Dashboard → Test → Merchants. Both the merchant and PG must be active. Use OAuth if the merchant email differs from your sign-in email.</p>
          @if (cashfree()?.merchantId && merchantId().trim() !== cashfree()?.merchantId) {
            <p class="book-note">Linking replaces the pending onboarding record for {{cashfree()?.merchantId}} in BhookDesk. It leaves the Cashfree account unchanged.</p>
          }
          <div class="book-actions">
            <button type="button" [disabled]="cashfreeBusy()" (click)="closeLink()">Cancel</button>
            <button type="button" class="book-primary" [disabled]="cashfreeBusy() || !merchantId().trim()" (click)="linkExisting()">
              {{ cashfreeBusy() ? 'Verifying…' : 'Verify and link' }}
            </button>
          </div>
        </div>
      }
      @if (cashfreeNote()) { <p class="desk-alert gateway-note" role="status">{{cashfreeNote()}}</p> }
    </section>
    @if (draft(); as p) {
      <section class="book-card desk-form">
        <p class="book-kicker">Outlet settings</p>
        <h2>Payments at {{ name() }}</h2>
        <label class="desk-checkbox">
          <input type="checkbox" [checked]="p.inherit" [disabled]="busy()" (change)="patch({inherit: !p.inherit})">
          Use restaurant defaults
        </label>
        @if (!p.inherit) {
          <div class="choices">
            @for (item of choices; track item.key) {
              <label>
                <input type="checkbox" [checked]="p[item.key]" [disabled]="busy() || (item.key === 'online' && !connected() && !cashfreeReady() && !p.online)"
                  (change)="toggle(item.key)">
                {{ item.label }}
              </label>
            }
          </div>
          <p class="book-note">Manual UPI and POS payments are verified separately.</p>
          @if (p.online) {
            <label>Online gateway for {{ name() }}
              <select class="desk-input" [value]="p.gateway ?? 'razorpay'" [disabled]="busy()"
                (change)="patch({gateway:$any($event.target).value})">
                <option value="razorpay" [disabled]="!connected()">Razorpay</option>
                <option value="cashfree" [disabled]="!cashfreeReady()">Cashfree · Sandbox</option>
              </select>
            </label>
            @if (p.gateway === 'cashfree') {
              <p class="book-note">Test only. Use a sandbox customer number at checkout. Existing payments and refunds stay with their original gateway.</p>
            }
          }
          @if (!hasMethod()) {
            <p role="alert" class="desk-alert is-error">Select at least one payment method or use restaurant defaults.</p>
          }
          @if (p.upi || p.bankTransfer) {
            <label>Receiving account label or UPI ID (required)
              <input class="desk-input" [value]="p.payee" maxlength="120" required
                [attr.aria-invalid]="missingPayee()" [attr.aria-describedby]="missingPayee() ? 'payee-error' : null"
                [disabled]="busy()" (input)="patch({payee:$any($event.target).value})">
            </label>
            @if (missingPayee()) {
              <p role="alert" class="desk-alert is-error" id="payee-error">Enter the receiving account label or UPI ID for manual UPI or bank transfers.</p>
            }
            <p class="book-note">Match this to your counter QR or bank account. Verify the credit in the merchant app before confirming.</p>
          }
          @if (p.creditCard || p.debitCard) {
            <label>Card terminal label (required)
              <input class="desk-input" [value]="p.terminal" maxlength="64" placeholder="e.g. Front counter" required
                [attr.aria-invalid]="missingTerminal()" [attr.aria-describedby]="missingTerminal() ? 'terminal-error' : null"
                [disabled]="busy()" (input)="patch({terminal:$any($event.target).value})">
            </label>
            @if (missingTerminal()) {
              <p role="alert" class="desk-alert is-error" id="terminal-error">Enter the name of your physical card terminal for POS payments.</p>
            }
          }
        }
        @if (dirty()) {
          <div class="book-actions">
            <button type="button" [disabled]="busy()" (click)="draft.set(saved())">Cancel</button>
            <button type="button" class="book-primary" [disabled]="!canSave()" (click)="save()">Save outlet settings</button>
          </div>
        }
      </section>
    }
    @if (message()) { <p role="status" class="desk-alert">{{ message() }}</p> }
  `
})
export class OutletPaymentsComponent {
  readonly outletId = input.required<string>();
  readonly name = input.required<string>();
  readonly choices = [
    {key:'cash',label:'Cash'}, {key:'upi',label:'Manual UPI QR'}, {key:'bankTransfer',label:'Bank transfer'},
    {key:'debitCard',label:'Debit card · POS'}, {key:'creditCard',label:'Credit card · POS'}, {key:'online',label:'Online payment'}
  ] as const;
  readonly saved = signal<OutletPolicy | null>(null);
  readonly draft = signal<OutletPolicy | null>(null);
  readonly busy = signal(false);
  readonly message = signal('');
  readonly direct = signal(false);
  readonly connected = signal(false);
  readonly failed = signal(false);
  readonly checking = signal(false);
  readonly canManage = computed(() => !!this.outletId() && !!this.mode() && !!this.saved()
    && !this.busy() && !this.dirty() && !this.failed());
  readonly status = computed(() => {
    if (this.checking()) return 'Checking…';
    if (this.failed()) return 'Unavailable';
    if (!this.outletId()) return 'Select outlet';
    if (!this.mode()) return 'Setup required';
    return this.connected() ? 'Connected' : 'Not connected';
  });
  readonly help = computed(() => {
    if (this.checking()) return 'Checking payment settings…';
    if (this.failed()) return 'Unable to check the connection. Retry or contact your platform administrator.';
    if (!this.outletId()) return 'Select a billing outlet above to check your restaurant account.';
    if (!this.saved()) return 'Restaurant defaults apply. Ask your platform administrator to activate payment storage before connecting Razorpay.';
    if (this.direct() && !this.mode()) return 'Test keys are unavailable for this restaurant. Check the backend test settings.';
    if (!this.mode()) return 'Ask your platform administrator to configure Razorpay for this application.';
    if (this.dirty()) return 'Save or cancel your outlet changes before managing the connection.';
    if (this.direct()) return this.connected()
      ? 'Test mode · No real charges. Enable Razorpay Checkout for this outlet below.'
      : 'Test mode · Verify the test keys stored on the server. No real money will be collected.';
    const mode = this.mode() === 'test' ? 'Test mode' : 'Live mode';
    return mode + (this.connected() ? ' · Enable Checkout separately for each outlet below.' : ' · Connect your restaurant account once for all outlets.');
  });
  readonly mode = signal<string | null>(null);
  readonly cashfree = signal<CashfreeOnboardingState | null>(null);
  readonly cashfreeOAuth = signal<CashfreeOAuthState | null>(null);
  readonly cashfreeChecking = signal(false);
  readonly cashfreeFailed = signal(false);
  readonly cashfreeBusy = signal(false);
  readonly cashfreeKycUrl = signal<string | null>(null);
  readonly linkOpen = signal(false);
  readonly merchantId = signal('');
  readonly cashfreeNote = signal('');
  private cashfreeLoad = 0;

  closeLink() {
    this.linkOpen.set(false);
    this.merchantId.set('');
    this.cashfreeNote.set('');
  }

  async linkExisting() {
    const merchantId = this.merchantId().trim();
    if (!this.linkOpen() || this.cashfreeBusy() || !merchantId) return;
    const outlet = this.outletId();
    this.cashfreeBusy.set(true);
    this.cashfreeNote.set('');
    try {
      const state = await firstValueFrom(this.http.post<CashfreeOnboardingState>(this.cashfreeBase+'/existing',
        {merchantId,previousMerchantId:this.cashfree()?.merchantId ?? null},
        {context:new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT,true)}).pipe(timeout(20000)));
      if (outlet !== this.outletId()) return;
      this.cashfree.set(state);
      this.cashfreeKycUrl.set(null);
      this.closeLink();
      this.cashfreeNote.set('Merchant and PG verified. Select Cashfree under Online payment and save this outlet.');
    } catch (e) {
      if (outlet === this.outletId()) this.cashfreeNote.set(extractApiErrorMessage(e));
    } finally { this.cashfreeBusy.set(false); }
  }

  readonly cashfreeStatusLabel = computed(() => {
    if (this.cashfreeChecking()) return 'Checking…';
    if (this.cashfreeFailed()) return 'Unavailable';
    const oauth = this.cashfreeOAuth();
    if (oauth?.connected) return 'Connected';
    if (oauth?.expiresAt) return 'Authorization expired';
    const cf = this.cashfree();
    if (!cf && !oauth) return 'Select outlet';
    if (!cf?.configured && !oauth?.configured) return 'Setup required';
    switch (cf?.status) {
      case 'active': return 'Active';
      case 'under_review': return 'Under review';
      case 'pending_kyc': return 'KYC pending';
      case 'creating': return 'Starting…';
      case 'rejected': return 'Rejected';
      case 'unknown': return 'Status unknown';
      default: return 'Not connected';
    }
  });
  readonly cashfreeHelp = computed(() => {
    if (this.cashfreeChecking()) return 'Checking Cashfree Partner Sandbox status…';
    if (this.cashfreeFailed()) return 'Unable to check Cashfree status. Make sure HospitalityOS.Api is running and refresh.';
    const oauth = this.cashfreeOAuth();
    if (!oauth?.connected && oauth?.expiresAt) return 'Reconnect with OAuth to verify the original sandbox merchant again.';
    if (oauth?.connected) {
      return `Sandbox OAuth connected · Merchant ${oauth.merchantId ?? ''}.`;
    }
    const cf = this.cashfree();
    if (!cf && !oauth) return 'Select a billing outlet above to check Cashfree Partner Sandbox.';
    if (!cf?.configured && !oauth?.configured) return 'Cashfree Partner Sandbox is not configured on the backend yet.';
    if (oauth?.configured && !cf?.configured) {
      return 'Sandbox only · Connect your Cashfree merchant account via OAuth.';
    }
    if (cf?.status === 'not_started') return 'Sandbox only · Creates a test merchant for this restaurant and opens Cashfree KYC.';
    if (cf?.status === 'active') return `Sandbox merchant ${cf.merchantId ?? ''} is active.`;
    const synced = cf?.lastSyncedAt ? ` Last synced ${new Date(cf.lastSyncedAt).toLocaleString()}.` : '';
    return `Sandbox merchant ${cf?.merchantId ?? ''} (${cf?.rawStatus ?? cf?.status ?? ''}). Complete KYC and click Refresh status.${synced}`;
  });
  readonly cashfreeStorage = signal<boolean|null>(null);
  readonly cashfreeReady = computed(() => this.cashfreeStorage() === true &&
    (this.cashfree()?.status === 'active' || this.cashfreeOAuth()?.connected === true));
  readonly dirty = computed(() => JSON.stringify(this.saved()) !== JSON.stringify(this.draft()));
  readonly hasMethod = computed(() => {
    const p = this.draft();
    return !!p && (p.inherit || this.choices.some(item => p[item.key]));
  });
  readonly missingPayee = computed(() => {
    const p = this.draft();
    return !!p && !p.inherit && (p.upi || p.bankTransfer) && !p.payee?.trim();
  });
  readonly missingTerminal = computed(() => {
    const p = this.draft();
    return !!p && !p.inherit && (p.debitCard || p.creditCard) && !p.terminal?.trim();
  });
  readonly canSave = computed(() => !this.busy() && this.dirty() && this.hasMethod()
    && !this.missingPayee() && !this.missingTerminal());
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBaseUrl + '/tenants/current/';
  private readonly url = this.base + 'payment-preferences/outlet';
  private readonly merchant = this.base + 'payment-connections/razorpay';
  private readonly cashfreeBase = this.base + 'payment-connections/cashfree/onboarding';
  private readonly cashfreeOAuthBase = this.base + 'payment-connections/cashfree/oauth';

  constructor() {
    effect(() => {
      const id = this.outletId();
      untracked(() => void this.load(id));
    });
  }

  patch(change: Partial<OutletPolicy>) {
    this.draft.update(p => p && {...p,...change});
    this.message.set('');
  }

  toggle(key: typeof this.choices[number]['key']) {
    if (key === 'online' && !this.draft()?.online && !this.connected() && this.cashfreeReady()) {
      this.patch({online:true,gateway:'cashfree'});
      return;
    }
    this.patch({[key]: !this.draft()![key]});
  }

  retry() {
    if (!this.busy() && !this.dirty()) void this.load(this.outletId());
  }

  private async load(id: string) {
    this.connected.set(false);
    this.mode.set(null);
    this.direct.set(false);
    this.failed.set(false);
    this.cashfreeLoad++;
    this.closeLink();
    this.cashfreeKycUrl.set(null);
    this.cashfree.set(null);
    this.cashfreeOAuth.set(null);
    this.cashfreeStorage.set(null);
    this.checking.set(!!id);
    this.busy.set(!!id);
    this.saved.set(null);
    this.draft.set(null);
    this.message.set('');
    if (!id) {
      this.cashfree.set(null);
      this.cashfreeOAuth.set(null);
      this.cashfreeChecking.set(false);
      this.cashfreeFailed.set(false);
      return;
    }
    const params = new URLSearchParams(location.search);
    const state = params.get('state');
    const code = params.get('code');
    const expected = sessionStorage.getItem('cashfree-oauth');
    const returning = !!(code || params.has('error'));
    const cashfreeReturn = returning && (params.get('provider')==='cashfree' || params.has('merchant_id') || !!expected);
    if (returning) {
      for (const key of ['provider','code','state','merchant_id','scope','error','error_description']) params.delete(key);
      history.replaceState(history.state,'',location.pathname + (params.size ? '?'+params.toString() : '') + location.hash);
    }
    if (cashfreeReturn) {
      sessionStorage.removeItem('cashfree-oauth');
      if (!state || !expected || state !== expected) this.cashfreeNote.set('Authorization session expired or does not match. Please connect again.');
      else if (!code) this.cashfreeNote.set('Cashfree authorization was cancelled. No changes were saved.');
      else {
        try {
          await firstValueFrom(this.http.post(this.cashfreeOAuthBase+'/callback',{code,state}).pipe(timeout(30000)));
          this.cashfreeNote.set('Cashfree connected. Merchant and PG verified.');
        } catch(e) { this.cashfreeNote.set(extractApiErrorMessage(e)); }
        if (id !== this.outletId()) return;
      }
    }
    void this.loadCashfree();
    try {
      if (!cashfreeReturn && code && state) {
        await firstValueFrom(this.http.post(this.merchant+'/callback',{code,state}).pipe(timeout(20000)));
        this.message.set('Razorpay connected. Enable online payments for the outlets that need it.');
      }
      const result = await firstValueFrom(this.http.get<{policy?:OutletPolicy;cashfreeStorage?:boolean}>(this.url,{headers:{'X-Outlet-Id':id}}).pipe(timeout(15000)));
      if (id !== this.outletId()) return;
      this.cashfreeStorage.set(result.cashfreeStorage ?? false);
      if (!result.policy) return;
      this.saved.set(result.policy);
      this.draft.set(result.policy);
      const merchant = await firstValueFrom(this.http.get<{connected:boolean;mode:string|null;direct?:boolean}>(this.merchant).pipe(timeout(15000)));
      if (id !== this.outletId()) return;
      this.direct.set(merchant.direct === true);
      this.connected.set(merchant.connected);
      this.mode.set(merchant.mode);
    } catch {
      if (id === this.outletId()) this.failed.set(true);
    } finally {
      if (id === this.outletId()) {
        this.checking.set(false);
        this.busy.set(false);
      }
    }
  }

  async manage() {
    if (!this.canManage()) return;
    const disconnect = this.connected();
    if (disconnect && !confirm(this.direct() ? 'Disconnect the test account for all outlets?' : 'Disconnect Razorpay for all outlets? Revoke access in Razorpay as well.')) return;
    this.busy.set(true);
    try {
      const result = await firstValueFrom(this.http.post<{url?:string;connected?:boolean}>(this.merchant+(disconnect?'/disconnect':'/connect'),{}));
      if (disconnect) this.connected.set(false);
      else if (this.direct() && result.connected) {
        this.connected.set(true);
        this.message.set('Test account verified. Turn off restaurant defaults to enable Razorpay Checkout for this outlet.');
      }
      else if (result.url?.startsWith('https://auth.razorpay.com/authorize?')) { sessionStorage.removeItem('cashfree-oauth'); location.assign(result.url); }
    } catch (e) { this.message.set(extractApiErrorMessage(e)); }
    finally { this.busy.set(false); }
  }

  async save() {
    if (!this.canSave()) return;
    this.busy.set(true);
    try {
      const result = await firstValueFrom(this.http.put<{policy:OutletPolicy}>(this.url,this.draft(),{headers:{'X-Outlet-Id':this.outletId()}}));
      this.saved.set(result.policy);
      this.draft.set(result.policy);
      this.message.set('Outlet payment settings saved.');
    } catch (e) { this.message.set(extractApiErrorMessage(e)); }
    finally { this.busy.set(false); }
  }

  private async loadCashfree() {
    const current = ++this.cashfreeLoad;
    this.cashfreeChecking.set(true);
    this.cashfreeFailed.set(false);
    try {
      const [state, oauth] = await Promise.all([
        firstValueFrom(this.http.get<CashfreeOnboardingState>(this.cashfreeBase).pipe(timeout(15000))).catch(() => null),
        firstValueFrom(this.http.get<CashfreeOAuthState>(this.cashfreeOAuthBase).pipe(timeout(15000))).catch(() => null)
      ]);
      if (current !== this.cashfreeLoad) return;
      this.cashfree.set(state);
      this.cashfreeOAuth.set(oauth);
      if (!state && !oauth) {
        this.cashfreeFailed.set(true);
      }
    } catch {
      if (current !== this.cashfreeLoad) return;
      this.cashfree.set(null);
      this.cashfreeOAuth.set(null);
      this.cashfreeFailed.set(true);
    } finally {
      if (current === this.cashfreeLoad) this.cashfreeChecking.set(false);
    }
  }

  async manageCashfreeOAuth() {
    if (this.cashfreeBusy()) return;
    const oauth = this.cashfreeOAuth();
    if (!oauth?.configured) return;
    if (oauth.connected && !confirm('Disconnect Cashfree OAuth for this restaurant?')) return;
    this.cashfreeBusy.set(true);
    this.cashfreeNote.set('');
    try {
      if (oauth.connected) {
        await firstValueFrom(this.http.post(this.cashfreeOAuthBase + '/disconnect', {}).pipe(timeout(15000)));
        this.cashfreeOAuth.set({ ...oauth, connected: false, merchantId: null, expiresAt: null });
        this.cashfreeNote.set('Cashfree disconnected.');
      } else {
        const res = await firstValueFrom(this.http.post<{url:string;state:string}>(this.cashfreeOAuthBase + '/connect', {}).pipe(timeout(20000)));
        if (!res.state || !res.url?.startsWith('https://') || !new URL(res.url).hostname.endsWith('.cashfree.com')) {
          this.cashfreeNote.set('Cashfree did not return a valid authorization link. Please retry.');
        } else {
          sessionStorage.setItem('cashfree-oauth',res.state);
          location.assign(res.url);
        }
      }
    } catch (e) { this.cashfreeNote.set(extractApiErrorMessage(e)); }
    finally { this.cashfreeBusy.set(false); }
  }

  async startCashfree() {
    if (this.cashfreeBusy()) return;
    this.cashfreeBusy.set(true);
    this.cashfreeNote.set('');
    try {
      const res = await firstValueFrom(this.http.post<{onboarding:CashfreeOnboardingState;onboardingLink:string}>(this.cashfreeBase+'/start',{}).pipe(timeout(20000)));
      this.cashfree.set(res.onboarding);
      this.openCashfreeLink(res.onboardingLink);
    } catch (e) { this.cashfreeNote.set(extractApiErrorMessage(e)); await this.loadCashfree(); }
    finally { this.cashfreeBusy.set(false); }
  }

  async continueCashfreeKyc() {
    if (this.cashfreeBusy()) return;
    this.cashfreeBusy.set(true);
    this.cashfreeNote.set('');
    try {
      const res = await firstValueFrom(this.http.post<{onboardingLink:string}>(this.cashfreeBase+'/link',{}).pipe(timeout(20000)));
      this.openCashfreeLink(res.onboardingLink);
    } catch (e) { this.cashfreeNote.set(extractApiErrorMessage(e)); }
    finally { this.cashfreeBusy.set(false); }
  }

  async refreshCashfree() {
    if (this.cashfreeBusy()) return;
    this.cashfreeBusy.set(true);
    this.cashfreeNote.set('');
    try {
      const state = await firstValueFrom(this.http.post<CashfreeOnboardingState>(this.cashfreeBase+'/refresh',{}).pipe(timeout(15000)));
      this.cashfree.set(state);
      this.cashfreeNote.set(`Cashfree status refreshed: ${this.cashfreeStatusLabel()}.`);
    } catch (e) { this.cashfreeNote.set(extractApiErrorMessage(e)); }
    finally { this.cashfreeBusy.set(false); }
  }

  private openCashfreeLink(url: string) {
    if (!url.startsWith('https://') || !new URL(url).hostname.endsWith('.cashfree.com')) {
      this.cashfreeNote.set('Invalid onboarding link. Refresh the Cashfree status and try again.');
      return;
    }
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (win) {
      this.cashfreeKycUrl.set(null);
      this.cashfreeNote.set('Cashfree KYC opened in a new tab. Return here and click Refresh status once submitted.');
    } else {
      this.cashfreeKycUrl.set(url);
      this.cashfreeNote.set('Popup was blocked by your browser. Click Open Cashfree KYC to continue.');
    }
  }
}
