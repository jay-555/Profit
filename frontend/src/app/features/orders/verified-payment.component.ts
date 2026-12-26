import { Component, DestroyRef, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { ModalComponent } from '../../shared/ui/modal.component';
import { HttpClient } from '@angular/common/http';
import { CurrencyPipe } from '@angular/common';
import { firstValueFrom, timeout } from 'rxjs';
import { RealtimeAccess } from '../../core/tenant/live-tables-realtime.service';
import { PermissionService } from '../../core/auth/permission.service';
import { extractApiErrorMessage } from '../../core/http/error.interceptor';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';

interface Pending {
  id: string; amountMinor: number; method: string; destination: string; status: string;
  provider?: 'cashfree'|'razorpay'; operationId: string; version: number; providerOrder: string | null;
}
interface Checkout { provider?:'cashfree'|'razorpay'; paymentSessionId?:string; id: string; orderId: string; key: string; amountMinor: number; }
interface ResponseFields { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string; }
type CheckoutConstructor = new (options: object) => {open():void;close?():void};

type CashfreeFactory = (options:{mode:'sandbox'}) => {
  checkout(options:{paymentSessionId:string;redirectTarget:'_modal'}):Promise<unknown>;
};
let cashfreeScript: Promise<void> | undefined;
async function loadCashfree() {
  const browser=window as Window & {Cashfree?:CashfreeFactory};
  if(!browser.Cashfree) {
    cashfreeScript ??= new Promise<void>((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='https://sdk.cashfree.com/js/v3/cashfree.js';
      script.onload=()=>resolve();
      script.onerror=()=>{cashfreeScript=undefined;reject(new Error('Cashfree checkout unavailable'));};
      document.head.append(script);
    });
    await cashfreeScript;
  }
  if(!browser.Cashfree) throw new Error('Cashfree checkout unavailable');
  return browser.Cashfree({mode:'sandbox'});
}

let script: Promise<void> | undefined;
async function loadCheckout() {
  const browser = window as Window & {Razorpay?: CheckoutConstructor};
  if (!browser.Razorpay) {
    script ??= new Promise<void>((resolve,reject) => {
      const el = document.createElement('script');
      el.src = 'https://checkout.razorpay.com/v1/checkout.js';
      el.onload = () => resolve();
      el.onerror = () => { script = undefined; reject(new Error('Checkout unavailable')); };
      document.head.append(el);
    });
    await script;
  }
  if (!browser.Razorpay) throw new Error('Checkout unavailable');
  return browser.Razorpay;
}

@Component({
  selector: 'app-verified-payment',
  standalone: true,
  imports: [CurrencyPipe],
  styles: [`
    :host, article {display:grid;gap:.75rem;min-width:0}
    .ways {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,8rem),1fr));gap:.5rem}
    article {border:1px solid #e6cf92;border-radius:12px;padding:.85rem;background:#fffaf0;overflow-wrap:anywhere}
    button {min-height:44px;font-weight:600}
    label {display:grid;gap:.4rem}
    .confirm {display:flex;align-items:flex-start;gap:.55rem}
    .confirm input {width:18px;height:18px;flex:none}
    p {margin:0}
  `],
  template: `
    @if (notice()) { <p class="desk-alert" role="status">{{ notice() }}</p> }
    @for (p of pending(); track p.id) {
      <article>
        <strong>{{ p.method === 'gateway' ? (p.provider === 'cashfree' ? 'Cashfree' : 'Razorpay') : label(p.method) }} · {{ p.amountMinor / 100 | currency:'INR' }} pending</strong>
        <p>{{ p.destination || 'Check the registered merchant account' }}</p>
        @if (p.method === 'gateway') {
          <p>Check payment status before collecting again.</p>
          @if (p.providerOrder) {
            <button type="button" [disabled]="busy()" (click)="start('gateway',p)">Resume Checkout</button>
          } @else { <p>Order creation needs review. Keep this amount on hold.</p> }
        } @else if (canVerify()) {
          @if (selected() === p.id) {
            <label>{{ rejecting() ? 'Reason for rejection' : 'Merchant transaction reference' }}
              <input class="desk-input" #reference maxlength="64" autocomplete="off" placeholder="At least 5 characters">
            </label>
            <label class="confirm"><input type="checkbox" #checked>
              {{ rejecting() ? 'I checked that the merchant did not receive this payment.' : 'I verified the amount and reference in the merchant account or terminal.' }}
            </label>
            <button type="button" class="book-primary" [disabled]="busy()" (click)="resolve(p,reference.value,checked.checked)">
              {{ rejecting() ? 'Reject and release amount' : 'Confirm received payment' }}
            </button>
            <button type="button" [disabled]="busy()" (click)="selected.set('')">Cancel</button>
          } @else {
            <p>Verify the merchant credit or approved terminal sale. A screenshot alone is insufficient.</p>
            <div class="ways">
              <button type="button" [disabled]="busy()" (click)="select(p,false)">Verify payment</button>
              <button type="button" [disabled]="busy()" (click)="select(p,true)">Reject</button>
            </div>
          }
        } @else { <p>Ask an authorized cashier or owner to verify this payment.</p> }
      </article>
    }
    @if (available() > 0 && options().length) {
      <label>Pay by transfer, terminal or online (₹)
        <input class="desk-input" inputmode="decimal" [disabled]="busy()" [value]="amount()" (input)="amount.set($any($event.target).value)">
      </label>
      <p class="book-note">Choose a method to reserve this amount. You can split the rest.</p>
      @if (preferences().testMode && preferences().policy?.online) {
        <p class="desk-alert" role="status">{{ cashfreeSelected() ? 'Cashfree' : 'Razorpay' }} test mode · No real money will be collected.</p>
      }
      @if (cashfreeSelected() && !pendingGateway()) {
        <label>Test customer mobile number
          <input class="desk-input" type="tel" maxlength="10" inputmode="numeric" autocomplete="off"
            placeholder="10 digits for Cashfree" [disabled]="busy()" [value]="phone()" (input)="phone.set($any($event.target).value)">
        </label>
      }
      <div class="ways">
        @for (m of options(); track m.code) {
          <button type="button" [disabled]="busy()" (click)="start(m.code)">{{ m.label }}</button>
        }
      </div>
    }
  `
})
export class VerifiedPaymentComponent {
  readonly preferences = input.required<PaymentPreferences>();
  readonly url = input.required<string>();
  readonly headers = input.required<Record<string,string>>();
  readonly version = input.required<number>();
  readonly available = input.required<number>();
  readonly changed = output<void>();
  private readonly realtime = inject(RealtimeAccess);
  private checking = false;
  private unresolved?: {operationId:string;method:string;amountMinor:number;version:number};
  private readonly billDialog = inject(ModalComponent,{optional:true});
  private readonly destroyRef = inject(DestroyRef);
  private checkout?: {close?():void};
  private restoreDialog?: () => void;
  readonly phone = signal('');
  readonly cashfreeSelected = computed(()=>this.preferences().policy?.online && this.preferences().policy?.gateway==='cashfree');
  readonly pendingGateway = computed(()=>this.pending().some(x=>x.method==='gateway'));
  readonly amount = signal('');
  readonly pending = signal<Pending[]>([]);
  readonly notice = signal('');
  readonly selected = signal('');
  readonly rejecting = signal(false);
  readonly busy = signal(false);
  private readonly http = inject(HttpClient);
  private readonly permissions = inject(PermissionService);
  readonly canVerify = computed(() => (this.permissions.permissions() as readonly string[]).includes('billing:settle'));
  readonly methods = [
    {code:'upi',label:'Manual UPI QR'}, {code:'bank_transfer',label:'Bank transfer'},
    {code:'debit_card',label:'Debit · POS'}, {code:'credit_card',label:'Credit · POS'}, {code:'gateway',label:'Online payment'}
  ];
  readonly options = computed(() => {
    const p=this.preferences();
    const allowed=[p.upi,p.policy?.bankTransfer,p.debitCard,p.creditCard,p.policy?.online && !this.pendingGateway()];
    return this.methods.filter((_,index)=>allowed[index]);
  });

  constructor() {
    this.destroyRef.onDestroy(() => {
      const checkout=this.checkout;
      this.finishCheckout();
      checkout?.close?.();
    });
    effect(cleanup => {
      const event=this.realtime.billingEvents();
      const online=this.realtime.online();
      const timer=setInterval(()=> {
        if (!online && !document.hidden && this.pending().length) void this.updatePending();
      },15000);
      const delay=setTimeout(()=>{
        const h=this.headers();
        if (event?.tenant===h['X-Tenant-Id'] && event?.outlet===h['X-Outlet-Id']) void this.updatePending();
      },500);
      cleanup(()=>{ clearInterval(timer); clearTimeout(delay); });
    });
    effect(() => {
      const url=this.url(), available=this.available();
      untracked(() => {
        this.amount.set((available/100).toFixed(2));
        void this.check(url);
      });
    });
  }

  label(code:string) { return this.methods.find(m=>m.code===code)?.label; }
  select(item:Pending,reject:boolean) { this.selected.set(item.id); this.rejecting.set(reject); this.notice.set(''); }

  private finishCheckout() {
    this.checkout=undefined;
    this.restoreDialog?.();
    this.restoreDialog=undefined;
  }

  private async updatePending() {
    if(this.busy() || this.checkout || this.checking) return;
    this.checking=true;
    try {
      const before=this.pending().map(p=>p.id).join(',');
      await this.check(this.url());
      // A refresh started before Checkout must not tear down the active payment form.
      if(this.destroyRef.destroyed || this.busy() || this.checkout) return;
      if(before!==this.pending().map(p=>p.id).join(',')) this.changed.emit();
    } finally { this.checking=false; }
  }

  async check(url:string) {
    try {
      const items=await firstValueFrom(this.http.get<Pending[]>(url,{headers:this.headers()}).pipe(timeout(15000)));
      if(url===this.url()) {
        this.pending.set(items);
        if(items.some(item=>item.operationId===this.unresolved?.operationId)) this.unresolved=undefined;
      }
    } catch { this.notice.set('Pending payments could not be checked. Refresh the ledger.'); }
  }

  async start(method:string,prior?:Pending) {
    if(this.busy() || this.checkout) return;
    const cashfree=method==='gateway' && (prior?.provider ?? this.preferences().policy?.gateway)==='cashfree';
    const raw=this.amount().trim();
    const amountMinor=prior?.amountMinor ?? Math.round(Number(raw)*100);
    if(!prior && (!/^\d+(\.\d{1,2})?$/.test(raw) || amountMinor<=0 || amountMinor>this.available())) {
      this.notice.set('Enter an amount within the available balance.'); return;
    }
    if(cashfree && !prior && (amountMinor<100 || !/^[6-9][0-9]{9}$/.test(this.phone()))) {
      this.notice.set('Cashfree requires at least ₹1 and a 10-digit test mobile number.');
      return;
    }
    this.notice.set('');
    if(this.unresolved && !prior && (this.unresolved.method!==method || this.unresolved.amountMinor!==amountMinor)) {
      this.notice.set('Check the previous attempt before starting another payment.');
      return;
    }
    this.busy.set(true);
    const url=this.url(), headers=this.headers();
    try {
      const Checkout=method==='gateway' && !cashfree ? await loadCheckout():null;
      const sdk=cashfree ? await loadCashfree() : null;
      if(this.destroyRef.destroyed || this.url()!==url) return;
      const attempt=prior ?? this.unresolved ?? {operationId:crypto.randomUUID(),method,amountMinor,version:this.version()};
      if(!prior) this.unresolved=attempt;
      const body={
        method,amountMinor,operationId:attempt.operationId,expectedVersion:attempt.version,
        ...(method==='gateway' && !prior ? {expectedGateway:cashfree?'cashfree':'razorpay'} : {}),
        ...(cashfree && !prior ? {customerPhone:this.phone()} : {})
      };
      const r=await firstValueFrom(this.http.post<Checkout>(url,body,{headers}).pipe(timeout(30000)));
      if(this.destroyRef.destroyed || this.url()!==url) return;
      this.unresolved=undefined;
      if(method!=='gateway') { this.changed.emit(); return; }
      if((r.provider==='cashfree')!==cashfree || r.amountMinor!==amountMinor) {
        this.notice.set('Payment settings changed. Check the ledger before continuing.');
        this.changed.emit();
        return;
      }
      if(sdk && r.paymentSessionId) {
        this.checkout={};
        this.restoreDialog=this.billDialog?.suspendForOverlay();
        try {
          await sdk.checkout({paymentSessionId:r.paymentSessionId,redirectTarget:'_modal'});
        } finally {
          this.finishCheckout();
        }
        // Completion and dismissal both require a server-side lookup.
        await firstValueFrom(this.http.post(url+'/'+r.id+'/checkout-result',{
          orderId:r.orderId
        },{headers}).pipe(timeout(30000)));
        if(!this.destroyRef.destroyed && this.url()===url) this.changed.emit();
        return;
      }
      if(!Checkout) throw new Error('Checkout session unavailable');
      const checkout=new Checkout({
        key:r.key,order_id:r.orderId,amount:r.amountMinor,currency:'INR',
        modal:{ondismiss:()=>{
          if(this.checkout!==checkout) return;
          this.finishCheckout();
          this.changed.emit();
        }},
        handler:async (result:ResponseFields) => {
          if(this.checkout!==checkout) return;
          this.busy.set(true);
          this.finishCheckout();
          try {
            await firstValueFrom(this.http.post(url+'/'+r.id+'/checkout-result',{
              orderId:result.razorpay_order_id,paymentId:result.razorpay_payment_id,signature:result.razorpay_signature
            },{headers}).pipe(timeout(20000)));
          } catch { this.notice.set('Checking with Razorpay. Do not collect twice.'); }
          this.busy.set(false);
          if(!this.destroyRef.destroyed) this.changed.emit();
        }
      });
      this.checkout=checkout;
      this.restoreDialog=this.billDialog?.suspendForOverlay();
      checkout.open();
    } catch (e) {
      this.finishCheckout();
      if(this.destroyRef.destroyed) return;
      this.notice.set(extractApiErrorMessage(e)+' Refresh the ledger before retrying.');
      await this.check(url);
    } finally { this.busy.set(false); }
  }

  async resolve(item:Pending,reference:string,merchantConfirmed:boolean) {
    if(this.busy() || this.checkout) return;
    if(!merchantConfirmed || reference.trim().length<5) {
      this.notice.set('Complete the reference or reason and tick the verification box.'); return;
    }
    this.busy.set(true);
    try {
      const url=this.url()+'/'+item.id+(this.rejecting()?'/reject':'/confirm');
      await firstValueFrom(this.http.post(url,{reference,merchantConfirmed},{headers:this.headers()}).pipe(timeout(15000)));
      this.changed.emit();
    } catch (e) { this.notice.set(extractApiErrorMessage(e)+' Check the ledger before retrying.'); }
    finally { this.busy.set(false); }
  }
}
