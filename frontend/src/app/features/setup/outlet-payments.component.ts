import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { HttpClient, HttpContext } from '@angular/common/http';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { paymentSetupError } from './payment-setup-error';
import { SKIP_UNAUTHORIZED_REDIRECT } from '../../core/http/error.interceptor';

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
  styleUrl: './outlet-payments.component.css',
  templateUrl: './outlet-payments.component.html'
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
  readonly managing = signal(false);
  readonly razorpayError = signal('');
  readonly saveFailed = signal(false);
  readonly cashfreeError = signal(false);

  private cashfreeProblem(error: unknown) {
    this.cashfreeError.set(true);
    this.cashfreeNote.set(paymentSetupError(error, 'Cashfree'));
  }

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
    if (this.failed()) return 'Retry to check the connection.';
    if (!this.outletId()) return 'Select a billing outlet above to check your restaurant account.';
    if (!this.saved()) return 'Restaurant defaults apply. Ask your platform administrator to activate payment storage before connecting Razorpay.';
    if (this.direct() && !this.mode()) return 'Ask your administrator to add Razorpay test keys for this restaurant.';
    if (!this.mode()) return 'Ask your administrator to enable Razorpay for this restaurant.';
    if (this.dirty()) return 'Save or cancel your outlet changes before managing the connection.';
    if (this.connected()) return this.mode() === 'test'
      ? 'No real charges. Select Razorpay below to test checkout.'
      : 'Select Razorpay below to accept online payments.';
    return this.direct() ? 'Verify your saved test keys. No real charges.' : 'Sign in to Razorpay to authorize checkout.';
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
    this.cashfreeError.set(false);
    this.cashfreeNote.set('');
  }

  async linkExisting() {
    const merchantId = this.merchantId().trim();
    if (!this.linkOpen() || this.cashfreeBusy() || !merchantId) return;
    const outlet = this.outletId();
    this.cashfreeBusy.set(true);
    this.cashfreeError.set(false);
    this.cashfreeNote.set('');
    try {
      const state = await firstValueFrom(this.http.post<CashfreeOnboardingState>(this.cashfreeBase+'/existing',
        {merchantId,previousMerchantId:this.cashfree()?.merchantId ?? null},
        this.inlineErrors()).pipe(timeout(20000)));
      if (outlet !== this.outletId()) return;
      this.cashfree.set(state);
      this.cashfreeKycUrl.set(null);
      this.closeLink();
      this.cashfreeNote.set('Merchant and payment gateway verified. Select Cashfree under Online payment and save this outlet.');
    } catch (e) {
      if (outlet === this.outletId()) this.cashfreeProblem(e);
    } finally { this.cashfreeBusy.set(false); }
  }

  readonly cashfreeStatusLabel = computed(() => {
    if (this.cashfreeChecking()) return 'Checking…';
    if (this.cashfreeFailed()) return 'Unavailable';
    const oauth = this.cashfreeOAuth();
    if (oauth?.connected || this.cashfree()?.status === 'active') return 'Connected';
    if (oauth?.expiresAt) return 'Authorization expired';
    const cf = this.cashfree();
    if (!cf && !oauth) return 'Select outlet';
    if (!cf?.configured && !oauth?.configured) return 'Setup required';
    switch (cf?.status) {
      case 'under_review': return 'Under review';
      case 'pending_kyc': return 'KYC pending';
      case 'creating': return 'Starting…';
      case 'rejected': return 'Rejected';
      case 'unknown': return 'Status unknown';
      default: return 'Not connected';
    }
  });
  readonly cashfreeHelp = computed(() => {
    if (this.cashfreeChecking()) return 'Checking your merchant account…';
    if (this.cashfreeFailed()) return 'We couldn’t check your merchant account. Check your connection and retry.';
    const oauth = this.cashfreeOAuth();
    const cf = this.cashfree();
    if (!this.outletId()) return 'Select a billing outlet above to check Cashfree.';
    if (oauth?.connected || cf?.status === 'active') {
      return this.cashfreeStorage() ? 'Merchant verified. Choose Cashfree below to test checkout.' : 'Merchant verified.';
    }
    if (oauth?.expiresAt && oauth.configured) return 'Sign in to Cashfree again to renew access.';
    if (!cf?.configured && !oauth?.configured) return 'Ask your administrator to enable Cashfree for this restaurant.';
    if (!cf?.configured) return 'Sign in with your Cashfree merchant account to authorize checkout.';
    switch (cf.status) {
      case 'creating': return 'Your merchant account is being created. Check its status before starting again.';
      case 'pending_kyc': return 'Complete any pending identity checks in Cashfree, then refresh the status here.';
      case 'under_review': return 'Cashfree is reviewing your details. Refresh the status after approval.';
      case 'rejected': return 'Check the reason in Cashfree and update your verification details.';
      case 'unknown': return 'Refresh the status to check your merchant and payment gateway.';
      default: return 'Link a test merchant or start a new application with Cashfree.';
    }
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
  private inlineErrors() {
    return { context: new HttpContext().set(SKIP_UNAUTHORIZED_REDIRECT, true) };
  }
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
    this.razorpayError.set('');
    this.saveFailed.set(false);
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
    if (returning && !cashfreeReturn && (!code || !state)) {
      this.razorpayError.set('Razorpay authorization was cancelled or expired. Connect again to finish setup.');
    }
    if (cashfreeReturn) {
      sessionStorage.removeItem('cashfree-oauth');
      if (!state || !expected || state !== expected) this.cashfreeNote.set('Authorization session expired or does not match. Please connect again.');
      else if (!code) this.cashfreeNote.set('Cashfree authorization was cancelled. No changes were saved.');
      else {
        try {
          await firstValueFrom(this.http.post(this.cashfreeOAuthBase+'/callback',{code,state}).pipe(timeout(30000)));
          this.cashfreeNote.set('Cashfree connected. Merchant and payment gateway verified.');
        } catch(e) { this.cashfreeProblem(e); }
        if (id !== this.outletId()) return;
      }
    }
    void this.loadCashfree();
    try {
      if (!cashfreeReturn && code && state) {
        try {
          await firstValueFrom(this.http.post(this.merchant+'/callback',{code,state}).pipe(timeout(20000)));
        } catch (error) {
          if (id === this.outletId()) this.razorpayError.set(paymentSetupError(error, 'Razorpay'));
        }
        if (id !== this.outletId()) return;
      }
      const result = await firstValueFrom(this.http.get<{policy?:OutletPolicy;cashfreeStorage?:boolean}>(this.url,{...this.inlineErrors(),headers:{'X-Outlet-Id':id}}).pipe(timeout(15000)));
      if (id !== this.outletId()) return;
      this.cashfreeStorage.set(result.cashfreeStorage ?? false);
      if (!result.policy) return;
      this.saved.set(result.policy);
      this.draft.set(result.policy);
      const merchant = await firstValueFrom(this.http.get<{connected:boolean;mode:string|null;direct?:boolean}>(this.merchant, this.inlineErrors()).pipe(timeout(15000)));
      if (id !== this.outletId()) return;
      this.direct.set(merchant.direct === true);
      this.connected.set(merchant.connected);
      this.mode.set(merchant.mode);
    } catch (error) {
      if (id === this.outletId()) {
        this.failed.set(true);
        this.razorpayError.set(paymentSetupError(error, 'Razorpay'));
      }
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
    this.managing.set(true);
    this.razorpayError.set('');
    try {
      const result = await firstValueFrom(this.http.post<{url?:string;connected?:boolean}>(this.merchant+(disconnect?'/disconnect':'/connect'),{},
        this.inlineErrors()).pipe(timeout(20000)));
      if (disconnect) this.connected.set(false);
      else if (this.direct() && result.connected) {
        this.connected.set(true);
      }
      else if (result.url?.startsWith('https://auth.razorpay.com/authorize?')) { sessionStorage.removeItem('cashfree-oauth'); location.assign(result.url); }
      else this.razorpayError.set('Razorpay did not confirm the connection. Check the account and try again.');
    } catch (error) {
      this.razorpayError.set(paymentSetupError(error, 'Razorpay'));
    } finally {
      this.managing.set(false);
      this.busy.set(false);
    }
  }

  async save() {
    if (!this.canSave()) return;
    this.saveFailed.set(false);
    this.busy.set(true);
    try {
      const result = await firstValueFrom(this.http.put<{policy:OutletPolicy}>(this.url,this.draft(),{headers:{'X-Outlet-Id':this.outletId()}}));
      this.saved.set(result.policy);
      this.draft.set(result.policy);
      this.message.set('Outlet payment settings saved.');
    } catch (error) {
      this.saveFailed.set(true);
      this.message.set(paymentSetupError(error, 'Outlet settings'));
    }
    finally { this.busy.set(false); }
  }

  async loadCashfree() {
    const current = ++this.cashfreeLoad;
    this.cashfreeChecking.set(true);
    this.cashfreeFailed.set(false);
    try {
      const [state, oauth] = await Promise.all([
        firstValueFrom(this.http.get<CashfreeOnboardingState>(this.cashfreeBase, this.inlineErrors()).pipe(timeout(15000))).catch(() => null),
        firstValueFrom(this.http.get<CashfreeOAuthState>(this.cashfreeOAuthBase, this.inlineErrors()).pipe(timeout(15000))).catch(() => null)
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
    this.cashfreeError.set(false);
    this.cashfreeNote.set('');
    try {
      if (oauth.connected) {
        await firstValueFrom(this.http.post(this.cashfreeOAuthBase + '/disconnect', {}).pipe(timeout(15000)));
        this.cashfreeOAuth.set({ ...oauth, connected: false, merchantId: null, expiresAt: null });
        this.cashfreeNote.set('Cashfree disconnected.');
      } else {
        const res = await firstValueFrom(this.http.post<{url:string;state:string}>(this.cashfreeOAuthBase + '/connect', {}).pipe(timeout(20000)));
        if (!res.state || !res.url?.startsWith('https://') || !new URL(res.url).hostname.endsWith('.cashfree.com')) {
          this.cashfreeError.set(true);
          this.cashfreeNote.set('Cashfree did not return a valid authorization link. Please retry.');
        } else {
          sessionStorage.setItem('cashfree-oauth',res.state);
          location.assign(res.url);
        }
      }
    } catch (e) { this.cashfreeProblem(e); }
    finally { this.cashfreeBusy.set(false); }
  }

  async startCashfree() {
    if (this.cashfreeBusy()) return;
    this.cashfreeBusy.set(true);
    this.cashfreeError.set(false);
    this.cashfreeNote.set('');
    try {
      const res = await firstValueFrom(this.http.post<{onboarding:CashfreeOnboardingState;onboardingLink:string}>(this.cashfreeBase+'/start',{}).pipe(timeout(20000)));
      this.cashfree.set(res.onboarding);
      this.openCashfreeLink(res.onboardingLink);
    } catch (e) { this.cashfreeProblem(e); await this.loadCashfree(); }
    finally { this.cashfreeBusy.set(false); }
  }

  async continueCashfreeKyc() {
    if (this.cashfreeBusy()) return;
    this.cashfreeBusy.set(true);
    this.cashfreeError.set(false);
    this.cashfreeNote.set('');
    try {
      const res = await firstValueFrom(this.http.post<{onboardingLink:string}>(this.cashfreeBase+'/link',{}).pipe(timeout(20000)));
      this.openCashfreeLink(res.onboardingLink);
    } catch (e) { this.cashfreeProblem(e); }
    finally { this.cashfreeBusy.set(false); }
  }

  async refreshCashfree() {
    if (this.cashfreeBusy()) return;
    this.cashfreeBusy.set(true);
    this.cashfreeError.set(false);
    this.cashfreeNote.set('');
    try {
      const state = await firstValueFrom(this.http.post<CashfreeOnboardingState>(this.cashfreeBase+'/refresh',{}).pipe(timeout(15000)));
      this.cashfree.set(state);
      this.cashfreeNote.set(`Cashfree status refreshed: ${this.cashfreeStatusLabel()}.`);
    } catch (e) { this.cashfreeProblem(e); }
    finally { this.cashfreeBusy.set(false); }
  }

  private openCashfreeLink(url: string) {
    if (!url.startsWith('https://') || !new URL(url).hostname.endsWith('.cashfree.com')) {
      this.cashfreeError.set(true);
      this.cashfreeNote.set('Invalid onboarding link. Refresh the Cashfree status and try again.');
      return;
    }
    const win = window.open(url, '_blank', 'noopener,noreferrer');
    if (win) {
      this.cashfreeKycUrl.set(null);
      this.cashfreeNote.set('Cashfree KYC opened in a new tab. Return here and click Refresh status once submitted.');
    } else {
      this.cashfreeKycUrl.set(url);
      this.cashfreeNote.set('If a new tab didn’t open, select Open Cashfree KYC to continue.');
    }
  }
}
