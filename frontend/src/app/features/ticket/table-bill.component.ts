import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, OnInit, computed, effect, inject, input, output, signal, untracked } from '@angular/core';
import { CurrencyPipe, DatePipe, NgTemplateOutlet } from '@angular/common';
import { RouterLink } from '@angular/router';
import { firstValueFrom, timeout } from 'rxjs';
import { environment } from '../../../environments/environment';
import { PermissionService } from '../../core/auth/permission.service';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { normalizeDiningCustomer } from '../../core/tenant/dining-customer-rules';
import { customerError } from './ticket-customer.component';
import { Receipt, validReceipt } from '../orders/bill-receipt.component';
import { recordReprint } from '../orders/record-reprint';
import { Ledger, PaymentRecordingComponent, equalShares } from '../orders/payment-recording.component';
import { BillView, CashAttempt, CashDesk, CashLedger, PrintTarget, ReceiptPrinter, billView, cashAttemptKey, paymentMethodLabel, rupeesToMinor, validCashLedger } from './bill-settle';
import { CashPanelComponent } from './cash-panel.component';
import { BillSheetComponent } from './bill-sheet.component';
import { BillRules, BillRulesService } from '../../core/tenant/bill-rules.service';
import { BillDiscountComponent, TableDiscount } from './bill-discount.component';
import { BillCouponComponent } from './bill-coupon.component';
import { couponDiscount, couponLookupMessage, couponPreviewMessage, couponCodeOk } from './bill-coupon';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { OrdersService } from '../../core/tenant/orders.service';
import { PaymentPreferences } from '../../core/tenant/payment-preferences.service';
import { DigitalAttempt, DigitalDesk, DigitalMethod, PayMethod, cardMethods, enabledPayMethods, payNote, tipsOffered } from './digital-pay';
import { QuickPayment, QuickSettleComponent } from './quick-settle.component';
import { DigitalPayPanelComponent } from './digital-pay-panel.component';
import { BillCorrectionComponent } from '../orders/bill-correction.component';
import { FreeBillAsk, FreeBillComponent } from './free-bill.component';
import { OlderTableBillComponent } from './older-table-bill.component';
import { BillSplitComponent, SplitAssignment, SplitChoiceLine } from './bill-split.component';

export interface TableBillScope { tenantId: string; outletId: string; userId: string; }
interface Estimate { revision: string; confirmedPayableMinor: number | null; draftSubtotalMinor: number; }
interface SplitBillRow { billId: string; billNumber: string; index: number; totalMinor: number; status: string; settled: boolean; }
interface Status { status: 'none' | 'ready' | 'waiting' | 'issued' | 'stale' | 'settled'; revision: string | null; billId: string | null; splitBills?: SplitBillRow[] | null; canUndoSplit?: boolean; splitKind?: string | null; serveFirst?: boolean; freeBills?: boolean; }
interface Receipt0 { requestId: string; status: string; }
interface PreviewLine {
  orderItemId: string; itemName: string; variantName?: string | null; quantity: number; unitMinor?: number; totalMinor: number;
  modifiers?: { groupName: string; optionName: string }[]; taxComponents?: { code: string | number; rateBps: number; amountMinor: number }[];
}
/** What the customer could use on this bill. Left out when points are off or the bill has no customer. */
export interface PointsOffer { balance: number; usable: number; discountMinor: number; minRedeemPoints: number; }
export interface BillPreview {
  requestId: string; revision: string; previewFingerprint: string;
  totals: { totalMinor: number; taxableMinor: number; taxMinor: number; roundingMinor: number; subtotalMinor?: number; discountMinor?: number; serviceMinor?: number };
  lines: { orderId: string; line: PreviewLine }[];
  billNumber?: string | null; issuedAt?: string | null; couponCode?: string | null; customerTagId?: string | null; customerTagName?: string | null;
  pointsUsed?: number | null; pointsOffer?: PointsOffer | null; complimentary?: string | null;
}
/** What staff opened in the payment dialog, in place of the payment buttons or above them. */
export type BillOption = 'discount' | 'points' | 'split' | 'free';
export type BillStage = 'loading' | 'blocked' | 'review' | 'pay' | 'paid' | 'split' | 'old' | 'error';
/** How long the paid confirmation stays on screen before returning to the floor or takeaway list. */
export const RETURN_AFTER_SETTLE_MS = 4000;

/** Words for the reasons the server will not make a table bill yet. */
/** Why the server refused a one-step settle. Nothing was recorded in each case. */
export const SETTLE_REFUSALS: Record<string, string> = {
  customer_required_for_due: 'Due Amount needs a customer on this table. Add one with the Customer button at the top of the ticket, then settle again.',
  dues_disabled: 'Due Amount is switched off for this restaurant. Take the full amount in cash, or ask the owner to allow Due Amount.',
  other_payment_unavailable: 'Other payments and tips on card or UPI need a database update first. Remove the tip or choose another payment type.',
  other_payment_disabled: 'Other payments are switched off for this restaurant. Choose another payment type, or ask the owner to allow them in Settings.',
  tips_dues_unavailable: 'Tips and Due Amount need a database update first. Remove the tip or choose Cash, then settle.',
  not_fully_paid: 'This does not cover the bill. Check the cash and the Due Amount.',
  unserved: 'The food on this table is not served yet, so it cannot be settled. Serve it, then settle.',
};

/** Why the server refused a free bill. Nothing was changed in each case. */
export const FREE_REFUSALS: Record<string, string> = {
  complimentary_unavailable: 'Free bills need a database update first. Ask the owner to apply it.',
  approval_required: 'A manager must approve a free bill.',
  approval_invalid: "The manager's ID or PIN is not right, or they may not approve this. Nothing was changed.",
  invalid_complimentary: 'Choose a reason. "Other" also needs a note.',
  free_after_payment: 'This bill already has a payment, so it cannot be made free.',
  free_after_points: 'This bill used loyalty points, so it cannot be made free.',
  free_after_split: 'This bill is split, so it cannot be made free. Undo the split first.',
  payment_reserved: 'A payment is pending on this bill. Check it before making the bill free.',
  unserved: 'The food on this table is not served yet. Serve it, then make the bill free.',
};

export const BILL_BLOCKERS: Record<string, string> = {
  payment_reserved: 'A payment is pending. Check the payment ledger before changing the split.',
  draft: 'Some items on this table were not sent to the kitchen yet. Send them or remove them first.',
  empty: 'There is nothing to bill on this table yet.',
  unserved: 'The kitchen has not marked every KOT as served yet. Mark them served, then check again.',
  missing_ticket: 'Some items have no kitchen ticket. Ask a manager to check the KOTs.',
  unmapped_session: 'This table is not linked to a seat. Refresh the floor and try again.',
  stale_revision: 'The table changed while you were billing. Check the new total.',
  stale_request: 'The table changed while you were billing. Check the new total.',
  tag_discount_changed: 'The discount for this customer changed. Check the new total.',
  points_changed: 'The points this customer can use changed. Check the new total.',
  stale_preview: 'The table changed while you were billing. Check the new total.',
  customer_required: 'This outlet needs a customer on every bill. Add one with the Customer button at the top of the ticket.',
};

/**
 * The Bill & Settle screen of the ticket. Left: the itemised bill. Right: one action at a time.
 * Print bill issues the bill and prints it in one tap; Settle records the cash handed over, closes the bill, prints the
 * receipt and frees the table. Every server call keeps its retry id, so tapping again never issues or collects twice.
 */
@Component({
  selector: 'app-table-bill',
  standalone: true,
  imports: [NgTemplateOutlet, PaymentRecordingComponent, CurrencyPipe, DatePipe, RouterLink, CashPanelComponent, BillSheetComponent, BillDiscountComponent, BillCouponComponent, DigitalPayPanelComponent, QuickSettleComponent, BillCorrectionComponent, BillSplitComponent, FreeBillComponent, OlderTableBillComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { '(document:keydown)': 'onKey($event)' },
  template: `
    <ng-template #tagBlock>
                  @if (tagOffer(); as tagName) {
                    <div class="tb-tag" role="group" aria-label="Customer discount">
                      @if (tag()) {
                        <span role="status">{{ tagName }} discount applied</span>
                        <button type="button" class="tb-btn" data-action="remove-tag" [disabled]="busy()" (click)="removeTagDiscount()">Remove</button>
                      } @else {
                        <span>This customer gets the {{ tagName }} discount{{ couponCode() || discount() || points() ? ' instead of the one applied' : '' }}</span>
                        <button type="button" class="tb-btn" data-action="apply-tag" [disabled]="busy()" (click)="applyTagDiscount()">Use {{ tagName }} discount</button>
                      }
                      @if (tagNote()) { <p class="tb-note" role="alert">{{ tagNote() }}</p> }
                    </div>
                  }
    </ng-template>
    <ng-template #pointsBlock>
                  @if (pointsOffer(); as offer) {
                    <div class="tb-tag" role="group" aria-label="Loyalty points">
                      @if (points(); as used) {
                        <span role="status">{{ used }} loyalty points used</span>
                        <button type="button" class="tb-btn" data-action="remove-points" [disabled]="busy()" (click)="removePoints()">Remove</button>
                      } @else if (offer.usable) {
                        <span>This customer has {{ offer.balance }} points{{ couponCode() || discount() || tag() ? '. They replace the discount applied' : '' }}</span>
                        <button type="button" class="tb-btn" data-action="use-points" [disabled]="busy()" (click)="usePoints(offer.usable)">Use {{ offer.usable }} points for {{ offer.discountMinor / 100 | currency:'INR' }} off</button>
                      } @else {
                        <span class="tb-muted">This customer has {{ offer.balance }} points. {{ offer.balance < offer.minRedeemPoints ? 'They can be used from ' + offer.minRedeemPoints + ' points.' : 'This bill is too small to use them.' }}</span>
                      }
                      @if (pointsNote()) { <p class="tb-note" role="alert">{{ pointsNote() }}</p> }
                    </div>
                  }
    </ng-template>
    <ng-template #freeBlock>
      @if (!canSettle() || serveFirst()) {
        <!-- The note about serving first is already on screen. -->
      } @else if (!freeBills()) {
        <p class="tb-note" data-note="free-unavailable">{{ freeRefusals['complimentary_unavailable'] }}</p>
        <button type="button" class="tb-link" (click)="closeOption()">Back to payment</button>
      } @else if (partiallyPaid()) {
        <p class="tb-note">{{ freeRefusals['free_after_payment'] }}</p>
        <button type="button" class="tb-link" (click)="closeOption()">Back to payment</button>
      } @else {
        <app-free-bill [worthMinor]="view()?.subtotalMinor ?? 0" [needsApproval]="!canApproveFree()" [busy]="busy() || freeing()"
          [printReceipt]="cash.printOnSettle()" (printReceiptChange)="cash.setPrintOnSettle($event)" (confirm)="makeFree($event)" (cancel)="closeOption()" />
      }
    </ng-template>
    <ng-template #optionRow>
      @if (canSettle() && (settling() || serveFirst())) {
        <div class="tb-options" role="group" aria-label="Bill options">
          @if (stage() === 'review') { <button type="button" data-option="discount" [disabled]="busy() || paying()" [attr.aria-pressed]="option() === 'discount'" (click)="toggleOption('discount')">Discount</button> }
          @if (!partiallyPaid()) { <button type="button" data-option="split" [disabled]="busy() || paying()" [attr.aria-pressed]="option() === 'split'" (click)="toggleOption('split')">Split</button> }
          <button type="button" data-option="more" [disabled]="busy() || paying()" [attr.aria-expanded]="moreOptions()" (click)="moreOptions.set(!moreOptions())">More</button>
          @if (moreOptions()) {
            @if (stage() === 'review') { <button type="button" data-option="points" [disabled]="busy() || paying()" [attr.aria-pressed]="option() === 'points'" (click)="toggleOption('points')">Points</button> }
            <button type="button" data-option="free" [disabled]="busy() || paying() || serveFirst()" [attr.aria-pressed]="option() === 'free'" (click)="toggleOption('free')">Free bill</button>
            <button type="button" data-action="more" [disabled]="busy() || paying()" (click)="more.emit()">Full bill</button>
          }
        </div>
      }
    </ng-template>
    <ng-template #payBlock let-amount>
      @if (askingCustomer()) {
        <div class="tb-option" role="group" aria-label="Customer who will pay later">
          <button type="button" class="tb-link tb-back" [disabled]="busy() || paying()" (click)="askingCustomer.set(false); message.set('')">‹ Other payments</button>
          <p class="tb-muted">Due Amount is kept against a customer. Add who will pay.</p>
          <label class="tb-field">Mobile number
            <input data-due-phone type="tel" inputmode="tel" autocomplete="off" maxlength="40" placeholder="10-digit mobile" [value]="duePhone()" [disabled]="busy() || paying()"
              (input)="duePhone.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); payLater()" />
          </label>
          <label class="tb-field">Name (optional)
            <input data-due-name autocomplete="off" maxlength="120" [value]="dueName()" [disabled]="busy() || paying()"
              (input)="dueName.set($any($event.target).value)" (keydown.enter)="$event.preventDefault(); payLater()" />
          </label>
          <button type="button" class="tb-btn tb-primary" data-action="pay-later" [disabled]="busy() || paying() || !dueCustomer()" (click)="payLater()">Settle {{ amount / 100 | currency:'INR' }} as due</button>
        </div>
      } @else {
        @if (quickMethods().length) {
          <app-quick-settle [amountMinor]="amount" [methods]="quickMethods()" [debit]="debitEnabled()" [credit]="creditEnabled()" [busy]="busy() || paying()"
            [tips]="tipsOnTop()" [printReceipt]="cash.printOnSettle()" (printReceiptChange)="cash.setPrintOnSettle($event)" (pay)="quickPay($event)" />
        }
        @if (otherWays()) { <button type="button" class="tb-link" data-action="other-pay" [disabled]="busy() || paying()" (click)="otherPay.set(true); more.emit()">Bank transfer or online payment</button> }
      }
    </ng-template>
    @switch (stage()) {
      @case ('loading') { <p class="tb-muted" role="status">Checking the table…</p> }
      @case ('old') {
        <app-older-table-bill [scope]="scope()" [session]="session()" [takeaway]="takeaway() || delivery()" (changed)="settled.emit()" />
      }
      @case ('blocked') {
        <p class="tb-note" role="alert">{{ message() }}</p>
        <button type="button" class="tb-btn" [disabled]="busy()" (click)="load()">Check again</button>
      }
      @case ('error') {
        <p class="tb-note" role="alert">{{ message() }}</p>
        <button type="button" class="tb-btn" [disabled]="busy()" (click)="load()">Try again</button>
      }
      @default {
        @if (compact() && !splitBills().length && (stage() === 'review' || stage() === 'pay' || stage() === 'paid')) {
        <section class="tb-quick" [attr.aria-label]="settling() ? 'Settle bill' : 'Print bill'" [attr.aria-busy]="busy() || printing() || paying()">
          @if (stage() === 'paid') {
            <div class="tb-paid" role="status">
              @if (view()?.complimentary) { <strong>Free bill</strong><span>Nothing to collect</span> }
              @else { <strong>Paid @if (paidTotal() !== null) { {{ paidTotal()! / 100 | currency:'INR' }} }</strong> }
              @if (lastTip()) { <span>Tip {{ lastTip() / 100 | currency:'INR' }}</span> }
              @if (lastReceived()) { <span>Cash received {{ lastReceived() / 100 | currency:'INR' }}</span> }
              @if (lastChange()) { <span>Change to return {{ lastChange()! / 100 | currency:'INR' }}</span> }
              @if (lastDue()) { <span class="tb-owed">Due Amount {{ lastDue() / 100 | currency:'INR' }} from the customer</span> }
              @if (view()?.billNumber; as no) { <span>Bill {{ no }}</span> }
            </div>
            @if (freeNote()) { <p class="tb-muted" role="status">{{ freeNote() }}</p> }
            @if (receiptNote()) { <p class="tb-note" role="alert">{{ receiptNote() }}</p> }
            @if (billId()) { <button type="button" class="tb-btn" data-action="reprint" [disabled]="busy() || reprinting()" (click)="reprint()">Print receipt again</button> }
            @if (justSettled()) { <button type="button" class="tb-btn tb-primary" data-action="leave" (click)="leaveNow()">Done <kbd>Enter</kbd></button> }
          } @else if (stage() === 'review') {
            @if (preview(); as p) {
              <div class="tb-due">
                @if (p.totals.subtotalMinor !== undefined) { <small>Items {{ p.totals.subtotalMinor / 100 | currency:'INR' }} · Tax {{ p.totals.taxMinor / 100 | currency:'INR' }}</small> }
                <span>{{ settling() ? 'To collect' : 'Bill total' }}</span><strong>{{ p.totals.totalMinor / 100 | currency:'INR' }}</strong>
              </div>
              @if (view(); as v) {
                @if (v.discountMinor) { <p class="tb-muted">{{ v.discountLabel }} of {{ v.discountMinor / 100 | currency:'INR' }} applied</p> }
              }
              @if (pointsOffer(); as offer) {
                @if (offer.usable && !points() && option() !== 'points') { <button type="button" class="tb-link" (click)="option.set('points')">This customer can use {{ offer.usable }} loyalty points</button> }
              }
              <ng-container [ngTemplateOutlet]="optionRow" />
              @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
              @if (waitingGuestOrders(); as waiting) {
                <p class="tb-note" role="alert" data-note="guest-orders">{{ waiting === 1 ? '1 guest order' : waiting + ' guest orders' }} from this table will not be on this bill. Accept or decline {{ waiting === 1 ? 'it' : 'them' }} before you {{ settling() ? 'settle' : 'print' }}.
                  @if (guestOrders.canDecide()) { <a routerLink="/guest-orders">Review guest orders</a> }</p>
              }
              @switch (option()) {
                @case ('discount') {
                  <div class="tb-option" role="group" aria-label="Discount">
                    <ng-container [ngTemplateOutlet]="tagBlock" />
                    <app-bill-coupon [applied]="couponCode()" [busy]="busy()" [message]="couponNote()" (apply)="applyCoupon($event)" (remove)="removeCoupon()" />
                    @if (canDiscount()) {
                      <app-bill-discount [expanded]="true" [current]="couponCode() ? null : discount()" [rules]="rules()" [unlimited]="unlimitedDiscount()" [busy]="busy()"
                        [message]="discountNote()" (changed)="applyDiscount($event)" />
                    }
                  </div>
                }
                @case ('points') {
                  <div class="tb-option">
                    <ng-container [ngTemplateOutlet]="pointsBlock" />
                    @if (!pointsOffer()) { <p class="tb-muted">No points to use. Points need a customer on this order and loyalty switched on.</p> }
                  </div>
                }
                @case ('split') {
                  <app-bill-split [lines]="splitLines()" [totalMinor]="p.totals.totalMinor" [busy]="busy()"
                    (cancel)="closeOption()" (confirmEqual)="splitEqual($event)" (confirmItem)="splitItems($event)" />
                }
                @case ('free') { <ng-container [ngTemplateOutlet]="freeBlock" /> }
              }
              @if (serveFirst()) { <p class="tb-note" data-note="serve-first">The food is not served yet. You can print the bill now and take the payment after serving.</p> }
              @if (option() === 'split' || option() === 'free') {
                <!-- These take the place of the one-tap payment buttons. -->
              } @else if (settling() && !serveFirst()) {
                @if (payPrefs()) { <ng-container [ngTemplateOutlet]="payBlock" [ngTemplateOutletContext]="{ $implicit: p.totals.totalMinor }" /> }
                @else { <p class="tb-muted" role="status">Loading payment types…</p> }
                @if (paying()) { <p class="tb-muted" role="status">Making the bill and taking the payment…</p> }
                @if (printFirst()) { <button type="button" class="tb-link" data-action="print-first" [disabled]="busy() || paying()" (click)="settling.set(false)">Print the bill first</button> }
              } @else {
              <button type="button" class="tb-btn tb-primary" data-action="print-bill" [disabled]="busy()" (click)="printBill(true)">
                {{ busy() ? 'Printing…' : 'Print' }} {{ p.totals.totalMinor / 100 | currency:'INR' }} <kbd>F7</kbd>
              </button>
              <p class="tb-muted">Items can't be added or cancelled after the bill is printed.</p>
              @if (canSettle() && !serveFirst()) { <button type="button" class="tb-btn" data-action="settle-now" [disabled]="busy()" (click)="settling.set(true)">Settle now</button> }
              }
              @if (!settling() && !serveFirst()) { <button type="button" class="tb-link" data-action="more" [disabled]="busy() || paying()" (click)="more.emit()">Full bill: discount, coupon, split</button> }
            } @else if (busy() || !message()) {
              <p class="tb-muted" role="status">Preparing the bill…</p>
            } @else {
              <p class="tb-note" role="alert">{{ message() }}</p>
              <button type="button" class="tb-btn" (click)="review()">Try again</button>
            }
          } @else if (printing()) {
            <p class="tb-muted" role="status">Printing the bill…</p>
          } @else if (settling() || option() === 'free') {
            @if (ledger(); as l) {
              <div class="tb-due"><span>{{ dueMinor() ? 'To collect' : 'Paid in full' }}</span><strong>{{ (dueMinor() || l.totalMinor) / 100 | currency:'INR' }}</strong></div>
              @if (view()?.billNumber; as no) { <p class="tb-muted">Bill {{ no }}</p> }
              @if (partiallyPaid()) {
                <ul class="tb-taken" aria-label="Payments taken">
                  @for (p of l.payments; track p.operationId) { <li><span>{{ paymentLabel(p.method, p.note) }}</span><span>{{ (p.amountMinor ?? 0) / 100 | currency:'INR' }}</span></li> }
                </ul>
              }
              @if (dueMinor() && !l.reservedMinor && !cash.recovery() && !digital.recovery()) { <ng-container [ngTemplateOutlet]="optionRow" /> }
              @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
              @if (option() === 'split' && view(); as v) {
                <app-bill-split [lines]="splitLines()" [totalMinor]="v.totalMinor" [busy]="busy()"
                  (cancel)="closeOption()" (confirmEqual)="splitEqual($event)" (confirmItem)="splitItems($event)" />
              }
              @if (paying() && !freeing()) {
                <!-- The line below says the payment is being taken; the recovery offer is only for one that got no answer. -->
              } @else if (cash.recovery() || digital.recovery()) {
                @if (!message()) { <p class="tb-note" role="alert">A payment was started and may not have reached the server. Finish it here; it will not be recorded twice. Do not collect again.</p> }
                <button type="button" class="tb-btn tb-primary" data-action="finish-payment" [disabled]="busy() || paying()" (click)="finishPayment()">{{ digital.recovery() ? 'Record payment again' : 'Settle again' }}</button>
              } @else if (!dueMinor()) {
                <button type="button" class="tb-btn tb-primary" data-action="finish-payment" [disabled]="busy() || paying()" (click)="finishPayment()">Close bill</button>
              } @else if (serveFirst()) {
                <p class="tb-note" data-note="serve-first">The food is not served yet. Take the payment after serving.</p>
              } @else if (option() === 'free') {
                <ng-container [ngTemplateOutlet]="freeBlock" />
              } @else if (l.reservedMinor) {
                <p class="tb-note" role="alert">{{ l.reservedMinor / 100 | currency:'INR' }} is waiting to be checked. Do not collect it again.</p>
                <button type="button" class="tb-btn tb-primary" data-action="other-pay" [disabled]="busy() || paying()" (click)="more.emit()">Check the pending payment</button>
              } @else if (option() === 'split') {
                <!-- The split above takes the place of the payment buttons. -->
              } @else if (!payPrefs()) {
                <p class="tb-muted" role="status">Loading payment types…</p>
              } @else {
                <ng-container [ngTemplateOutlet]="payBlock" [ngTemplateOutletContext]="{ $implicit: dueMinor() }" />
              }
              @if (paying() && !freeing()) { <p class="tb-muted" role="status">Taking the payment…</p> }
              @if (receiptNote()) { <p class="tb-note" role="alert">{{ receiptNote() }}</p> }
            } @else if (message()) {
              <p class="tb-note" role="alert">{{ message() }}</p>
              <button type="button" class="tb-btn" [disabled]="busy() || paying()" (click)="load()">Try again</button>
            } @else { <p class="tb-muted" role="status">{{ paying() ? 'Taking the payment…' : 'Reading the bill…' }}</p> }
          } @else {
            <div class="tb-due"><span>{{ receiptNote() ? 'Bill made, but not on paper yet' : partiallyPaid() ? 'Bill printed, partially paid' : 'Bill already printed' }}</span>
              @if (ledger(); as l) { <strong>{{ l.totalMinor / 100 | currency:'INR' }}</strong> }</div>
            @if (view()?.billNumber; as no) { <p class="tb-muted">Bill {{ no }}</p> }
            @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
            @if (receiptNote()) { <p class="tb-note" role="alert">{{ receiptNote() }}</p> }
            <button type="button" class="tb-btn tb-primary" data-action="reprint" [disabled]="busy() || reprinting()" (click)="reprint()">{{ reprinting() ? 'Printing…' : 'Print again' }}</button>
            <button type="button" class="tb-btn" data-action="more" [disabled]="busy() || reprinting()" (click)="canSettle() ? settling.set(true) : more.emit()">{{ canSettle() ? 'Settle' : canCollect() ? 'Take payment' : 'Open full bill' }}</button>
          }
        </section>
        } @else {
        <div class="tb-layout">
          <section class="tb-bill" aria-label="Bill">
            <header class="tb-head">
              <span class="tb-chip" [attr.data-state]="stage()">{{ stage() === 'review' ? 'Running' : stage() === 'split' ? 'Split bills' : stage() === 'pay' ? (partiallyPaid() ? 'Partially paid' : 'Bill printed') : 'Paid' }}</span>
              @if (view()?.billNumber; as no) { <span class="tb-billno">{{ no }}</span> }
              @if (view()?.issuedAt; as at) { <span class="tb-muted">{{ at | date:'dd MMM, HH:mm':'+0530' }}</span> }
            </header>
            @if (view(); as v) {
              <app-bill-sheet [view]="v" />
            } @else if (stage() === 'review') {
              @if (busy() || !message()) { <p class="tb-muted" role="status">Preparing the bill…</p> }
              @else {
                <p class="tb-note" role="alert">{{ message() }}</p>
                <button type="button" class="tb-btn" (click)="review()">Try again</button>
              }
            } @else if (detailsNote()) { <p class="tb-muted">{{ detailsNote() }}</p> }
            @if (billId(); as issuedId) {
              @if (stage() === 'pay' || stage() === 'paid') {
                <details class="tb-more" (toggle)="onCorrectionToggle($any($event.target).open)">
                  <summary>Bill correction</summary>
                  @if (correctionOpen()) {
                    <app-bill-correction [scope]="scope()" [billId]="issuedId" [lines]="correctionLines()" />
                  }
                </details>
              }
            }
          </section>

          <section class="tb-cash" aria-label="Payment">
            @switch (stage()) {
              @case ('review') {
                @if (preview(); as p) {
                  <div class="tb-due"><span>Bill total</span><strong>{{ p.totals.totalMinor / 100 | currency:'INR' }}</strong></div>
                  @if (p.totals.roundingMinor) { <span class="tb-muted">Includes round-off of {{ p.totals.roundingMinor / 100 | currency:'INR' }}</span> }
                  @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
                  <ng-container [ngTemplateOutlet]="tagBlock" />
                  <ng-container [ngTemplateOutlet]="pointsBlock" />
                  <app-bill-coupon [applied]="couponCode()" [busy]="busy()" [message]="couponNote()"
                    (apply)="applyCoupon($event)" (remove)="removeCoupon()" />
                  @if (canDiscount()) {
                    <app-bill-discount [current]="couponCode() ? null : discount()" [rules]="rules()" [unlimited]="unlimitedDiscount()" [busy]="busy()"
                      [message]="discountNote()" (changed)="applyDiscount($event)" />
                  }
                  @if (waitingGuestOrders(); as waiting) {
                    <p class="tb-note" role="alert" data-note="guest-orders">{{ waiting === 1 ? '1 guest order' : waiting + ' guest orders' }} from this table still {{ waiting === 1 ? 'waits' : 'wait' }} for staff and will not be on this bill. Accept or decline {{ waiting === 1 ? 'it' : 'them' }} before you print.
                      @if (guestOrders.canDecide()) { <a routerLink="/guest-orders">Review guest orders</a> }</p>
                  }
                  <p class="tb-muted">After you print the bill, items can no longer be added or cancelled on this table.</p>
                  <button type="button" class="tb-btn tb-primary" data-action="print-bill" [disabled]="busy()" (click)="printBill(true)">
                    {{ busy() ? 'Printing…' : 'Print bill' }} <kbd>F7</kbd>
                  </button>
                  <button type="button" class="tb-link" data-action="issue-only" [disabled]="busy()" (click)="printBill(false)">Issue without printing</button>
                  <button type="button" class="tb-btn" data-action="split-bill" [disabled]="busy()" (click)="openSplit()">Split bill</button>
                  @if (splitting()) {
                    <app-bill-split [lines]="splitLines()" [totalMinor]="p.totals.totalMinor" [busy]="busy()"
                      (cancel)="splitting.set(false)" (confirmEqual)="splitEqual($event)" (confirmItem)="splitItems($event)" />
                  }
                }
              }
              @case ('pay') {
                @if (ledger(); as payLedger) {
                  @if (payLedger.payments.length) {
                    <div class="tb-recorded" aria-label="Recorded payments">
                      <strong>Recorded payments</strong>
                      @for (p of payLedger.payments; track p.operationId) {
                        <p>{{ paymentLabel(p.method, p.note) }} · {{ (p.amountMinor ?? 0) / 100 | currency:'INR' }}
                          @if (p.tipMinor) { · Tip {{ p.tipMinor / 100 | currency:'INR' }} }
                          @if (p.remainingMinor !== undefined) { · To collect {{ p.remainingMinor / 100 | currency:'INR' }} }</p>
                      }
                    </div>
                  }
                }
                @if (showVerified() && ledger(); as l) {
                  <app-payment-recording [sessionBill]="true" [scope]="scope()" [billId]="billId()!" [totalMinor]="l.totalMinor"
                    [canCollect]="canCollect()" [disabled]="busy()" (ledgerChanged)="otherLedger($event)" />
                  @if (!l.reservedMinor && payMethods().length) {
                    <button type="button" class="tb-link" data-action="cash-pay" (click)="otherPay.set(false)">Back to payment methods</button>
                  }
                } @else {
                  @if (dueMinor() && canCollect() && payPrefs()?.available && hasVerifiedMethods()) {
                    <button type="button" class="tb-btn" data-action="other-pay" [disabled]="busy() || !!recovery() || splitting()" (click)="otherPay.set(true)">Other payment methods</button>
                  }
                  @if (dueMinor() && canCollect() && payMethods().length) {
                    <div class="tb-methods" role="radiogroup" aria-label="Payment method">
                      @for (m of payMethods(); track m) {
                        <button type="button" role="radio" [attr.data-method]="m" [attr.aria-checked]="payMethod() === m"
                          [disabled]="busy() || !!recovery() || !!digital.recovery()" (click)="choosePay(m)">{{ methodLabel(m) }}</button>
                      }
                    </div>
                  }
                  @if (dueMinor() && payMethod() !== 'due' && canCollect()) {
                    <label class="tb-split">Split into equal parts
                      <select data-split [value]="splitCount()" [disabled]="busy() || !!recovery() || !!digital.recovery()"
                        (change)="selectShares(+$any($event.target).value)">
                        <option value="1">Full or custom amount</option>
                        @for (count of shareCounts; track count) {
                          @if (count <= dueMinor()) {
                            <option [value]="count">{{ count }} equal parts</option>
                          }
                        }
                      </select>
                    </label>
                    @if (shares().length) {
                      <ol class="tb-shares" aria-label="Equal shares">
                        @for (share of shares(); track $index) {
                          <li>Share {{ $index + 1 }} · {{ share / 100 | currency:'INR' }}</li>
                        }
                      </ol>
                      <p class="tb-muted">Record one share at a time. {{ splitCount() }} left.</p>
                    }
                  }
                  @if (digitalSelected()) {
                    <app-digital-pay-panel [desk]="digital" [busy]="busy()" [canCollect]="canCollect()" [ready]="canRecordDigital()" [message]="message()"
                      [label]="methodLabel(payMethod())" [noteNeeded]="payMethod() === 'other'" [tips]="tipsOnTop()" [cardChoice]="cardChoice()" [debit]="debitEnabled()" [credit]="creditEnabled()"
                      [cardKind]="cardKind()" [printOnSettle]="cash.printOnSettle()" (pickCard)="cardKind.set($event)"
                      (printChange)="cash.setPrintOnSettle($event)" (amountEdited)="clearSplit()" (record)="recordDigital()" />
                  } @else {
                    <app-cash-panel [desk]="cash" [busy]="busy()" [canCollect]="canCollect()" [ready]="canSettleNow()" [message]="message()"
                      [dues]="duesAllowed()" [tips]="tipsAllowed()" [showModes]="false" (amountEdited)="clearSplit()" (settle)="settleCash()" />
                  }
                }
                @if (receiptNote()) { <p class="tb-muted" role="status">{{ receiptNote() }}</p> }
                @if (ledger()) { <button type="button" class="tb-link" data-action="reprint" [disabled]="busy()" (click)="reprint()">Print bill again</button> }
                @if (!partiallyPaid() && !ledger()?.reservedMinor && !showVerified() && !splitBills().length) {
                  <button type="button" class="tb-btn" data-action="split-bill" [disabled]="busy()" (click)="openSplit()">Split bill</button>
                }
                @if (splitting() && view(); as v) {
                  <app-bill-split [lines]="splitLines()" [totalMinor]="v.totalMinor" [busy]="busy()"
                    (cancel)="splitting.set(false)" (confirmEqual)="splitEqual($event)" (confirmItem)="splitItems($event)" />
                }
                @if (splitBills().length) {
                  <button type="button" class="tb-link" data-action="split-list" (click)="stage.set('split')">All split bills</button>
                }
              }
              @case ('split') {
                <p class="tb-muted">Each split bill is printed and paid on its own. The table stays occupied until every bill is settled.</p>
                <ul class="tb-split-list" aria-label="Split bills">
                  @for (bill of splitBills(); track bill.billId) {
                    <li>
                      <strong>Bill {{ bill.index }} · {{ bill.billNumber }}</strong>
                      <span>{{ bill.totalMinor / 100 | currency:'INR' }} · {{ bill.settled || bill.status === 'paid' ? 'Paid' : bill.status === 'partially_paid' ? 'Partially paid' : 'To collect' }}</span>
                      @if (!bill.settled && bill.status !== 'paid') {
                        <button type="button" class="tb-btn" [attr.data-split-bill]="bill.billId" (click)="openSplitBill(bill.billId)">Collect this bill</button>
                      } @else {
                        <button type="button" class="tb-link" (click)="reprintBill(bill.billId)">Reprint</button>
                      }
                    </li>
                  }
                </ul>
                @if (canUndoSplit()) {
                  <button type="button" class="tb-btn" data-action="undo-split" [disabled]="busy()" (click)="undoSplit()">Undo split</button>
                }
                @if (message()) { <p class="tb-note" role="alert">{{ message() }}</p> }
              }
              @case ('paid') {
                <div class="tb-paid" role="status">
                  @if (view()?.complimentary) { <strong>Free bill</strong><span>Nothing to collect</span> }
                  @else { <strong>Paid @if (paidTotal() !== null) { {{ paidTotal()! / 100 | currency:'INR' }} }</strong> }
                  @if (lastChange() !== null) { <span>Change {{ lastChange()! / 100 | currency:'INR' }}</span> }
                  @if (lastTip()) { <span>Tip {{ lastTip() / 100 | currency:'INR' }}</span> }
                  @if (lastDue()) { <span class="tb-owed">Due Amount {{ lastDue() / 100 | currency:'INR' }} from the customer</span> }
                  @if (view()?.billNumber; as no) { <span>Bill {{ no }}</span> }
                </div>
                @if (freeNote()) { <p class="tb-muted" role="status">{{ freeNote() }}</p> }
                @if (receiptNote()) { <p class="tb-muted" role="status">{{ receiptNote() }}</p> }
                @if (billId()) { <button type="button" class="tb-btn" data-action="reprint" [disabled]="busy() || reprinting()" (click)="reprint()">Reprint receipt</button> }
                @if (justSettled()) {
                  <button type="button" class="tb-btn tb-primary" data-action="leave" (click)="leaveNow()">Done <kbd>Enter</kbd></button>
                  <p class="tb-muted">{{ delivery() ? 'Returning to delivery orders…' : takeaway() ? 'Returning to takeaway orders…' : 'Returning to tables…' }}</p>
                }
              }
            }
          </section>
        </div>
        }
      }
    }
  `,
  styles: [`
    :host { display: block; container-type: inline-size; }
    .tb-layout { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(260px, 1fr); gap: 20px; align-items: start; }
    @media (max-width: 720px) { .tb-layout { grid-template-columns: minmax(0, 1fr); } }
    @container (max-width: 520px) { .tb-layout { grid-template-columns: minmax(0, 1fr); } .tb-cash { position: static; } }
    .tb-quick { display: grid; gap: 12px; }
    .tb-quick .tb-due { grid-template-columns: 1fr auto; align-items: baseline; background: var(--ink-primary, #171933); color: #fff; border-radius: 10px; padding: 8px 10px; }
    .tb-quick .tb-due small { grid-column: 1 / -1; opacity: .8; }
    .tb-quick .tb-due span { color: inherit; }
    .tb-quick .tb-due strong { font-size: 1.5rem; justify-self: end; }
    .tb-option { display: grid; gap: 8px; }
    .tb-options { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }
    .tb-options button { min-height: 44px; padding: 0 6px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .tb-options button[aria-pressed='true'], .tb-options button[aria-expanded='true'] { border-color: var(--accent-primary, #3B3FB0); background: var(--accent-tint, #ECEBFA); color: var(--accent-ink, #2C2E80); }
    .tb-options button:disabled { opacity: .5; cursor: not-allowed; }
    .tb-field { display: grid; gap: 4px; font-size: .9rem; }
    .tb-field input { box-sizing: border-box; width: 100%; min-height: 44px; padding: 0 12px; border: 1px solid var(--border-strong); border-radius: 10px; font: inherit; }
    .tb-taken { list-style: none; margin: 0; padding: 0; } .tb-taken li { display: flex; justify-content: space-between; gap: 12px; }
    .tb-bill, .tb-cash { display: grid; gap: 12px; min-width: 0; }
    .tb-cash { background: var(--surface-muted, #F5F6FB); border-radius: 14px; padding: 16px; position: sticky; top: 0; }
    .tb-head { display: flex; gap: 10px; align-items: center; flex-wrap: wrap; }
    .tb-chip { font-size: .8rem; font-weight: 700; border-radius: 999px; padding: 2px 10px; background: var(--status-warning-bg, #FFF4D6); }
    .tb-chip[data-state='pay'] { background: var(--status-info-bg, #E3ECFF); } .tb-chip[data-state='paid'] { background: var(--status-success-bg, #DDF5E4); }
    .tb-billno { font-weight: 700; }
    .tb-due { display: grid; gap: 2px; } .tb-due span { color: var(--ink-secondary, #5E6480); } .tb-due strong { font-size: 2rem; font-variant-numeric: tabular-nums; }
    .tb-paid { display: grid; gap: 4px; background: var(--status-success-bg, #DDF5E4); color: var(--status-success-ink, #1B7A3D); border-radius: 12px; padding: 12px; }
    .tb-paid strong { font-size: 1.4rem; }
    .tb-owed { color: var(--status-warning-ink, #8A5A00); font-weight: 700; }
    @media (pointer: coarse) { kbd { display: none; } }
    kbd { font: inherit; font-size: .72rem; opacity: .75; border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; margin-left: 6px; }
    .tb-muted { color: var(--ink-secondary, #5E6480); margin: 0; }
    .tb-note { background: var(--status-warning-bg); border-radius: 10px; padding: 8px 10px; margin: 0; }
    .tb-btn { min-height: 48px; border: 1px solid var(--border-strong); border-radius: 12px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; display: inline-flex; align-items: center; justify-content: center; text-decoration: none; color: inherit; padding: 0 16px; }
    .tb-primary { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; min-height: 56px; font-size: 1.1rem; }
    .tb-btn:disabled { opacity: .55; cursor: not-allowed; }
    .tb-link { background: none; border: 0; padding: 4px 0; font: inherit; color: var(--accent-primary, #3B3FB0); text-decoration: underline; cursor: pointer; justify-self: start; }
    .tb-back { min-height: 44px; text-decoration: none; font-weight: 600; }
    .tb-tag { display: grid; gap: 8px; border: 1px solid var(--border-subtle, #E3E5EF); border-radius: 12px; background: #fff; padding: 8px 12px; font-weight: 600; }
    .tb-more summary { cursor: pointer; color: var(--ink-secondary, #5E6480); }
    .tb-more app-bill-correction { display: block; margin-top: 8px; }
    .tb-methods { display: grid; grid-template-columns: repeat(auto-fit, minmax(72px, 1fr)); gap: 6px; }
    .tb-methods button { min-height: 44px; border: 1px solid var(--border-strong); border-radius: 10px; background: #fff; font: inherit; font-weight: 600; cursor: pointer; }
    .tb-methods button[aria-checked='true'] { background: var(--accent-primary, #3B3FB0); color: #fff; border-color: transparent; }
    .tb-methods button:disabled { opacity: .55; cursor: not-allowed; }
    .tb-recorded { display: grid; gap: 4px; }
    .tb-recorded p { margin: 0; }
    .tb-split { display: grid; gap: 4px; font-weight: 600; }
    .tb-split select { min-height: 44px; font: inherit; padding: 8px 10px; border: 1px solid var(--border-strong); border-radius: 10px; }
    .tb-shares { margin: 0; padding-left: 1.2rem; }
    .tb-split-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 10px; }
    .tb-split-list li { display: grid; gap: 4px; background: #fff; border-radius: 10px; padding: 10px; }
  `],
})
export class TableBillComponent implements OnInit {
  readonly scope = input.required<TableBillScope>();
  readonly session = input.required<string>();
  readonly billingMode = input<'legacy' | 'session' | null>();
  /** Items still waiting in the device cart, which the bill would not include. */
  readonly pendingItems = input(0);
  /** The table this session sits on, freed once the bill is settled. */
  readonly tableId = input<string | null>(null);
  readonly guestOrders = inject(GuestOrdersService);
  /** Orders these guests sent from the table's QR code that nobody has accepted yet. */
  readonly waitingGuestOrders = computed(() => this.guestOrders.orders().filter(order =>
    order.sessionId ? order.sessionId === this.session() : !!order.tableId && order.tableId === this.tableId()).length);
  /** A takeaway token is closed instead of a table once settled. */
  readonly takeaway = input(false);
  /** A delivery order is closed instead of a table once settled. */
  readonly delivery = input(false);
  /** Discount, points, split or free bill, open in the short view. */
  readonly option = signal<BillOption | null>(null);
  readonly moreOptions = signal(false);
  toggleOption(option: BillOption) { this.askingCustomer.set(false); this.option.update(open => open === option ? null : option); }
  closeOption() { this.option.set(null); }
  readonly compact = computed(() => this.quick());
  /** Coupon chosen on Active bills, applied once the itemised bill is ready. */
  readonly startCoupon = input<string | null>(null);
  /** Shows only the total and Print. Same bill, same calls: turning it off carries on in the full screen. */
  readonly quick = input(false);
  /** Quick view: opens on the payment buttons instead of Print. */
  readonly settle = input(false);
  /** Quick view: offers a way back to printing before the payment. */
  readonly printFirst = input(true);
  /** Quick view: staff asked for the full screen. */
  readonly more = output<void>();
  /** Quick view: the bill went to the printer. */
  readonly printed = output<void>();
  readonly closed = output<void>();
  readonly settled = output<void>();
  /** After a fresh settle, the host should return to the floor or takeaway list. */
  readonly leave = output<void>();

  private readonly http = inject(HttpClient);
  private readonly permissions = inject(PermissionService);
  private readonly tables = inject(LiveTablesService);
  private readonly printer = inject(ReceiptPrinter);
  private readonly billRules = inject(BillRulesService);
  private readonly orders = inject(OrdersService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly base = environment.apiBaseUrl + '/tenants/current/billing/';
  private alive = true;
  readonly liveRevision = input(0);

  constructor() {
    inject(DestroyRef).onDestroy(() => { this.alive = false; this.clearLeaveTimer(); });
    let handled: number | undefined;
    effect(cleanup => {
      const revision = this.liveRevision();
      if (handled === undefined) handled = revision;
      if (handled === revision || this.busy()) return;
      const timer = setTimeout(() => {
        handled = revision;
        void this.syncBill(revision);
      }, 150);
      cleanup(() => clearTimeout(timer));
    });
  }

  // Notifications are outlet-wide. Re-read this session without issuing a bill,
  // submitting a payment, or resetting a cashier's in-progress tender.
  private async syncBill(revision: number) {
    const stage = this.stage(), id = this.billId(), scope = this.scope(), session = this.session();
    const current = () => this.alive && revision === this.liveRevision() && !this.busy()
      && this.stage() === stage && this.billId() === id && this.scope() === scope && this.session() === session;
    if (!current() || !['pay','split','blocked','review'].includes(stage)) return;
    try {
      const status = await this.get<Status>('bill-request');
      if (!current()) return;
      this.serveFirst.set(!!status.serveFirst); this.freeBills.set(!!status.freeBills);
      if (stage === 'split' && status.splitBills?.length) {
        this.splitBills.set(status.splitBills);
        this.canUndoSplit.set(!!status.canUndoSplit);
        return;
      }
      // One of several split bills stays open while it is being paid, unless it was paid on another device.
      const split = status.splitBills?.length ? status.splitBills : null;
      if (stage === 'pay' && split?.some(b => b.billId === id && !b.settled)) { this.splitBills.set(split); this.canUndoSplit.set(!!status.canUndoSplit); }
      if (stage === 'pay' && id && (split ? split.some(b => b.billId === id && !b.settled) : status.status === 'issued' && status.billId === id)) {
        const before = this.ledger();
        const next = await firstValueFrom(this.http.get<CashLedger>(this.billUrl(id, 'payments'), this.options).pipe(timeout(15000)));
        if (!current() || before !== this.ledger() || !validCashLedger(next, id) || (before && next.version < before.version)) return;
        if (before && next.version === before.version && next.remainingMinor === before.remainingMinor &&
            next.reservedMinor === before.reservedMinor && next.status === before.status) return;
        this.ledger.set(next);
        this.digital.ledger.set(next);
        this.message.set('Payment updated. Check the balance before collecting again.');
        return;
      }
      if (stage === 'review' && !status.splitBills?.length && status.status !== 'issued' && status.status !== 'settled') {
        const estimate = await this.get<Estimate>('estimate');
        if (current() && estimate.revision !== this.estimate()?.revision) {
          this.preview.set(null);
          this.message.set(BILL_BLOCKERS['stale_revision']);
          this.stage.set('blocked');
        }
        return;
      }
      if (stage === 'blocked' && (this.pendingItems() || status.status === 'waiting')) return;
      if (stage === 'blocked' && status.status !== 'issued' && status.status !== 'settled' && !status.splitBills?.length) {
        this.message.set('Table updated. Check again before billing.');
        return;
      }
      await this.load();
    } catch {
      if (current()) this.message.set('Could not refresh the bill. Check the latest balance before collecting.');
    }
  }

  /** Resolves when the first check of the table has finished. */
  ready: Promise<void> = Promise.resolve();
  ngOnInit() { this.settling.set(this.settle() && this.canSettle()); this.ready = this.load(); }

  readonly stage = signal<BillStage>('loading');
  readonly message = signal('');
  readonly busy = signal(false);
  readonly estimate = signal<Estimate | null>(null);
  readonly preview = signal<BillPreview | null>(null);
  readonly view = signal<BillView | null>(null);
  readonly detailsNote = signal('');
  readonly billId = signal<string | null>(null);
  readonly cash = new CashDesk();
  readonly digital = new DigitalDesk();
  readonly ledger = this.cash.ledger;
  readonly recovery = this.cash.recovery;
  readonly changeMinor = this.cash.changeMinor;
  readonly dueMinor = this.cash.dueMinor;
  readonly payPrefs = signal<PaymentPreferences | null>(null);
  readonly payMethod = signal<PayMethod>('cash');
  readonly cardKind = signal<'debit_card' | 'credit_card' | null>(null);
  readonly otherPay = signal(false);
  readonly hasVerifiedMethods = computed(() => {
    const p = this.payPrefs();
    return p?.upi || p?.creditCard || p?.debitCard || p?.policy?.bankTransfer || p?.policy?.online;
  });
  readonly payMethods = computed(() => {
    const prefs = this.payPrefs();
    const methods = enabledPayMethods(prefs, this.duesAllowed());
    return prefs?.available ? methods.filter(m => m !== 'upi' && m !== 'card' && m !== 'other') : methods;
  });
  /** One tap each in the payment dialog. Where UPI and cards are held and checked, Other is not taken. */
  readonly quickMethods = computed(() => enabledPayMethods(this.payPrefs(), this.duesAllowed()).filter(m => m !== 'other' || !this.payPrefs()?.available));
  readonly otherWays = computed(() => { const p = this.payPrefs(); return !!p?.available && !!(p.policy?.bankTransfer || p.policy?.online); });
  /** Due Amount was chosen and nobody is on the order yet. */
  readonly askingCustomer = signal(false);
  readonly duePhone = signal('');
  readonly dueName = signal('');
  readonly dueCustomer = computed(() => normalizeDiningCustomer(this.duePhone(), this.dueName()));
  /** Offer a tip on any payment type. Cash tips also need the one-step settle, which the same update brings. */
  readonly tipsOnTop = computed(() => tipsOffered(this.payPrefs()) && !this.payPrefs()?.available);
  readonly showVerified = computed(() => this.canCollect() && !!this.dueMinor() &&
    (!!this.ledger()?.reservedMinor || this.otherPay() || (this.payPrefs()?.available && !this.payMethods().length)));
  otherLedger(ledger: Ledger | null) {
    if (!ledger || ledger.billId !== this.billId()) return;
    this.applyLedger(ledger);
    if (!ledger.remainingMinor) this.otherPay.set(false);
  }
  readonly debitEnabled = computed(() => cardMethods(this.payPrefs()).includes('debit_card'));
  readonly creditEnabled = computed(() => cardMethods(this.payPrefs()).includes('credit_card'));
  readonly cardChoice = computed(() => this.payMethod() === 'card' && this.debitEnabled() && this.creditEnabled());
  readonly digitalSelected = computed(() => ['upi', 'card', 'other'].includes(this.payMethod()) && (this.dueMinor() > 0 || !!this.digital.recovery()));
  readonly splitCount = signal(1);
  readonly shareCounts = Array.from({ length: 11 }, (_, index) => index + 2);
  readonly shares = computed(() => equalShares(this.dueMinor(), this.splitCount()));
  readonly partiallyPaid = computed(() => {
    const l = this.ledger();
    return !!l && l.paidMinor > 0 && l.remainingMinor > 0;
  });
  methodLabel(m: PayMethod) { return m === 'cash' ? 'Cash' : m === 'card' ? 'Card' : m === 'upi' ? 'UPI' : m === 'other' ? 'Other' : 'Due Amount'; }
  paymentLabel(method: number | string | undefined, note?: string | null) { return paymentMethodLabel(method, note); }
  readonly receiptNote = signal('');
  readonly freeNote = signal('');
  readonly lastChange = signal<number | null>(null);
  /** Cash handed over, when it was more than the bill. */
  readonly lastReceived = signal(0);
  readonly lastTip = signal(0);
  readonly lastDue = signal(0);
  readonly paidTotal = signal<number | null>(null);
  /** True only after this screen settled the bill, so reopening a paid bill does not leave on its own. */
  readonly justSettled = signal(false);
  readonly reprinting = signal(false);
  /** From the Print bill tap until the paper is sent. Closing the screen in between would issue the bill but print nothing. */
  readonly printing = signal(false);
  /** Quick view: showing the payment buttons rather than Print. */
  readonly settling = signal(false);
  /** Quick view: a one-tap payment is under way. Closing now could leave the bill paid with the table still taken. */
  readonly paying = signal(false);
  /** Reading the balance of a bill that was just issued. */
  private balanceRead: Promise<void> = Promise.resolve();
  /** The correction panel loads its own data, so it is only built once opened. */
  readonly splitting = signal(false);
  /** A dine-in table with food still in the kitchen: print the bill now, take payment after serving. */
  readonly serveFirst = signal(false);
  /** The server can make free bills. */
  readonly freeBills = signal(false);
  /** A free bill is being made. */
  readonly freeing = signal(false);
  readonly freeRefusals = FREE_REFUSALS;
  readonly canApproveFree = computed(() => this.permissions.hasPermission('orders:cancel'));
  readonly splitBills = signal<SplitBillRow[]>([]);
  readonly canUndoSplit = signal(false);
  readonly splitOp = signal(crypto.randomUUID());
  readonly splitLines = computed<SplitChoiceLine[]>(() => (this.preview()?.lines ?? this.view()?.lines.map(l => ({ orderId: '', line: { orderItemId: l.id, itemName: l.name, quantity: l.quantity, totalMinor: l.totalMinor } })) ?? []).map(l => ({
    orderItemId: l.line.orderItemId, itemName: l.line.itemName, quantity: l.line.quantity, totalMinor: l.line.totalMinor
  })));
  readonly correctionOpen = signal(false);
  readonly correctionLines = computed(() => (this.view()?.lines ?? []).map(l => ({ orderItemId: l.id, itemName: l.name, totalMinor: l.totalMinor })));
  private leaveTimer: ReturnType<typeof setTimeout> | null = null;
  private finishReady = false;
  private leaveQueued = false;
  private left = false;
  readonly canCollect = computed(() => this.permissions.hasPermission('payments:collect'));
  readonly canSettle = computed(() => this.canCollect() && (this.permissions.permissions() as readonly string[]).includes('billing:settle'));
  /** The discount on the bill being reviewed; sent again with Print bill so the issued bill matches what was shown. */
  readonly discount = signal<TableDiscount | null>(null);
  readonly discountNote = signal('');
  readonly couponCode = signal<string | null>(null);
  readonly couponNote = signal('');
  /** The customer tag whose discount is on the bill being reviewed. The server picks the best one and checks it again at issue. */
  readonly tag = signal<string | null>(null);
  /** The tag's name, kept while the bill is reviewed so staff can put the discount back after removing or replacing it. */
  readonly tagOffer = signal<string | null>(null);
  readonly tagNote = signal('');
  private tagRemoved = false;
  /** Loyalty points used as this bill's one discount, sent again at issue; the server checks them under a lock. */
  readonly points = signal<number | null>(null);
  readonly pointsOffer = signal<PointsOffer | null>(null);
  readonly pointsNote = signal('');
  readonly rules = signal<BillRules | null>(null);
  readonly unlimitedDiscount = computed(() => { const p = this.permissions.permissions() as readonly string[]; return p.includes('tenant:manage') || p.includes('discounts:apply'); });
  /** The box is shown to anyone who may give a discount: everyone without a limit, and cashiers whose owner set one. */
  readonly canDiscount = computed(() => {
    const r = this.rules();
    if (this.unlimitedDiscount()) return true;
    return !!r && (!r.configured || (r.cashierDiscountLimitBps > 0 && r.cashierDiscountCapMinor !== 0));
  });

  /** Tips and dues go with the one-step settle, so they need settle rights and an API that has it. */
  readonly tipsAllowed = computed(() => this.canSettle() && !this.oneStepMissing());
  readonly duesAllowed = computed(() => this.tipsAllowed() && this.rules()?.duesEnabled === true);

  readonly canSettleNow = computed(() => {
    const l = this.ledger();
    if (this.stage() !== 'pay' || this.busy() || !l || !this.canCollect() || this.showVerified() || !this.cash.covered()) return false;
    return l.remainingMinor > 0 || this.canSettle();
  });
  readonly canRecordDigital = computed(() => {
    const l = this.ledger();
    if (this.stage() !== 'pay' || this.busy() || !l || !this.canCollect() || this.payPrefs()?.available || !this.digitalSelected()) return false;
    if (l.remainingMinor === 0) return this.canSettle();
    if (!this.digital.ready() || (this.payMethod() === 'other' && !payNote(this.digital.noteText()))) return false;
    return this.resolvedDigitalMethod() !== null;
  });

  // Retry ids are kept until the server answers, so tapping again never asks for or issues two bills.
  /** Set when the API has no one-step cash settle yet; cash then goes in two calls as before. */
  private readonly oneStepMissing = signal(false);
  /** The reason code of the last refused one-step settle, for a precise message. */
  private refusal: string | null = null;
  private requestId: string | null = null; private requestOp = crypto.randomUUID(); private issueOp = crypto.randomUUID(); private settleOp = crypto.randomUUID(); private freeOp = crypto.randomUUID();

  private get options() { const s = this.scope(); return { headers: { 'X-Tenant-Id': s.tenantId, 'X-Outlet-Id': s.outletId } }; }
  private url(path: string) { return this.base + 'sessions/' + encodeURIComponent(this.session()) + '/' + path; }
  private get<T>(path: string) { return firstValueFrom(this.http.get<T>(this.url(path), this.options).pipe(timeout(15000))); }
  private post<T>(path: string, body: unknown) { return firstValueFrom(this.http.post<T>(this.url(path), body, this.options).pipe(timeout(15000))); }
  private billUrl(billId: string, tail: string) { return this.base + 'bills/' + encodeURIComponent(billId) + '/' + tail; }
  private fail(e: unknown, fallback: string): string {
    if (e instanceof HttpErrorResponse) {
      const code = (e.error as { code?: unknown } | null)?.code;
      if (typeof code === 'string' && BILL_BLOCKERS[code]) return BILL_BLOCKERS[code];
      if (e.status === 403) return 'You do not have permission to bill this table.';
      if (e.status === 503) return 'Table billing is not switched on for this outlet.';
    }
    return fallback;
  }

  // ---- keyboard ----
  onKey(e: KeyboardEvent) {
    if (e.key === 'F7' && this.stage() === 'review' && !(this.quick() && this.settling())) { e.preventDefault(); void this.printBill(true); }
    if (this.justSettled() && this.stage() === 'paid' && (e.key === 'Enter' || e.key === 'Escape')) {
      e.preventDefault();
      this.leaveNow();
    }
  }

  /** Leaves after settle once printing has started and the table-free result is on screen. */
  leaveNow() {
    if (!this.justSettled() || this.left) return;
    if (!this.finishReady || this.reprinting()) { this.leaveQueued = true; return; }
    this.left = true;
    this.clearLeaveTimer();
    this.leave.emit();
  }
  private focus(selector: string) {
    setTimeout(() => { const el = this.host.nativeElement.querySelector<HTMLElement>(selector); if (el && !(el as HTMLButtonElement).disabled) el.focus(); });
  }

  setPrintOnSettle(on: boolean) { this.cash.setPrintOnSettle(on); }

  /** Keep the paid confirmation on screen while a manager is recording a correction. */
  onCorrectionToggle(open: boolean) {
    this.correctionOpen.set(open);
    if (open) { this.clearLeaveTimer(); return; }
    if (this.justSettled() && this.finishReady && !this.left) this.armLeave();
  }

  choosePay(method: PayMethod) {
    if (this.busy() || this.recovery() || this.digital.recovery() || !this.canCollect()) return;
    if (!this.payMethods().includes(method)) return;
    this.payMethod.set(method);
    this.message.set('');
    if (method === 'cash' || method === 'due') {
      this.cash.setMode(method);
      if (method === 'cash') this.prefillShare();
      this.focus(method === 'cash' ? '[data-cash-amount]' : '[data-tender]');
      return;
    }
    this.digital.ledger.set(this.ledger());
    this.prefillShare();
    if (method === 'card') this.syncCardKind();
    this.focus(method === 'card' && this.cardChoice() && !this.cardKind() ? '[data-card]' : '[data-amount]');
  }

  selectShares(count: number) {
    if (this.busy() || this.recovery() || this.digital.recovery() || !this.canCollect()) return;
    const remaining = this.dueMinor();
    const next = count === 1 ? remaining : equalShares(remaining, count)[0];
    if (!next) return;
    this.splitCount.set(count);
    this.cash.prefillAmount(next);
    this.digital.prefill(next);
    this.cash.setTender(next);
  }

  clearSplit() {
    if (this.recovery() || this.digital.recovery()) return;
    this.splitCount.set(1);
  }

  private nextShareMinor() {
    const remaining = this.dueMinor();
    return this.splitCount() > 1 ? (equalShares(remaining, this.splitCount())[0] ?? remaining) : remaining;
  }

  private prefillShare() {
    const next = this.nextShareMinor();
    this.cash.prefillAmount(next);
    this.digital.prefill(next);
  }

  private afterPartPayment() {
    this.splitCount.set(this.dueMinor() > 0 ? Math.max(1, this.splitCount() - 1) : 1);
    this.prefillShare();
  }

  private syncCardKind() {
    const kinds = cardMethods(this.payPrefs());
    if (this.cardKind() && kinds.includes(this.cardKind()!)) return;
    this.cardKind.set(kinds.length === 1 ? kinds[0] : null);
  }

  private resolvedDigitalMethod(): DigitalMethod | null {
    if (this.digital.recovery()) return this.digital.recovery()!.method;
    if (this.payMethod() === 'upi') return this.payPrefs()?.upi === false ? null : 'upi';
    if (this.payMethod() === 'other') return this.payPrefs()?.other === true ? 'other' : null;
    if (this.payMethod() !== 'card') return null;
    const kinds = cardMethods(this.payPrefs());
    if (this.cardKind() && kinds.includes(this.cardKind()!)) return this.cardKind();
    return kinds.length === 1 ? kinds[0] : null;
  }

  private ensurePayMethod() {
    const methods = this.payMethods();
    if (!methods.length) return;
    if (!methods.includes(this.payMethod())) this.choosePay(methods[0]);
    else if (this.payMethod() === 'card') this.syncCardKind();
  }

  private applyLedger(ledger: CashLedger) {
    this.ledger.set(ledger);
    this.digital.ledger.set(ledger);
    if (ledger.remainingMinor > 0) this.prefillShare();
  }

  // ---- reading the table ----
  /** Reads where this table is in the billing steps and shows the matching one. A table that is ready goes straight to the itemised bill. */
  async load() {
    await this.check();
    if (this.alive && this.stage() === 'review' && !this.preview()) await this.review();
  }

  private async check() {
    if (this.busy()) return;
    if (this.billingMode() === 'legacy') {
      this.stage.set('old');
      return;
    }
    this.busy.set(true); this.message.set(''); this.preview.set(null); this.view.set(null);
    if (this.stage() !== 'blocked' && this.stage() !== 'error') this.stage.set('loading');
    try {
      const status = await this.get<Status>('bill-request');
      if (!this.alive) return;
      this.splitBills.set(status.splitBills ?? []);
      this.serveFirst.set(!!status.serveFirst); this.freeBills.set(!!status.freeBills);
      this.canUndoSplit.set(!!status.canUndoSplit);
      if (status.splitBills?.length) {
        this.stage.set('split');
        const open = status.splitBills.find(b => !b.settled) ?? status.splitBills[0];
        this.billId.set(open.billId);
        void this.loadDetails(open.billId);
        return;
      }
      if (status.status === 'settled') { this.billId.set(status.billId); this.stage.set('paid'); if (status.billId) void this.loadDetails(status.billId); return; }
      if (status.status === 'issued' && status.billId) { await this.openBill(status.billId); return; }
      if (this.pendingItems() > 0) { this.message.set('You have items in the cart that are not sent yet. Send or clear them before billing.'); this.stage.set('blocked'); return; }
      const estimate = await this.get<Estimate>('estimate');
      if (!this.alive) return;
      this.estimate.set(estimate);
      if (status.status === 'waiting') { this.message.set(BILL_BLOCKERS['unserved']); this.stage.set('blocked'); return; }
      if (estimate.draftSubtotalMinor > 0) { this.message.set(BILL_BLOCKERS['draft']); this.stage.set('blocked'); return; }
      if (!estimate.confirmedPayableMinor) { this.message.set(BILL_BLOCKERS['empty']); this.stage.set('blocked'); return; }
      this.stage.set('review');
    } catch (e) {
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && (e.status === 404 || ([403, 503].includes(e.status) && await this.openedTheOldWay()))) { this.stage.set('old'); return; }
      if (!this.alive) return;
      this.message.set(this.fail(e, 'Could not check the table. Try again.')); this.stage.set('error');
    } finally { if (this.alive) this.busy.set(false); }
  }

  /** When the table bill check is switched off or not allowed, the table's orders still say how it is billed. */
  private async openedTheOldWay() {
    try { return (await firstValueFrom(this.orders.list(this.scope(), this.session(), 0, 1).pipe(timeout(15000)))).billingMode !== 'session'; }
    catch { return false; }
  }

  /** An issued bill: read what is still owed, and any cash payment this device started but did not see confirmed. */
  private async openBill(billId: string) {
    const ledger = await firstValueFrom(this.http.get<Ledger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
    if (!this.alive) return;
    this.otherPay.set(false);
    this.billId.set(billId); this.applyLedger(ledger as CashLedger);
    const key = cashAttemptKey(this.scope(), billId);
    this.cash.restore(key, ledger as CashLedger); this.digital.restore(key, ledger as CashLedger);
    this.restorePayMethod();
    this.stage.set('pay'); this.focus(this.digital.recovery() ? '[data-amount]' : this.payMethod() === 'cash' ? '[data-cash-amount]' : '[data-tender]');
    void this.loadDetails(billId); void this.loadRules(); void this.loadPayMethods();
  }

  private restorePayMethod() {
    const pending = this.digital.recovery();
    if (pending) {
      const method = pending.method;
      if (method === 'upi' || method === 'other') this.payMethod.set(method);
      else { this.payMethod.set('card'); this.cardKind.set(method); }
      return;
    }
    if (this.cash.mode() === 'due') this.payMethod.set('due');
  }

  /** The issued bill's lines and number, from its receipt. Not needed to take cash, so a failure only leaves a note. */
  private async loadDetails(billId: string) {
    try {
      const r = await this.fetchReceipt(billId);
      if (!this.alive) return;
      this.view.set(billView(r.bill.lines, r.bill.totals, r.bill.billNumber, r.bill.issuedAt, r.bill.couponCode ?? null, r.bill.customerTagName ?? null, r.bill.pointsUsed ?? null, !!r.bill.complimentary));
      if (this.stage() === 'paid' && this.paidTotal() === null) this.paidTotal.set(r.paidMinor);
    } catch { if (this.alive) this.detailsNote.set('Bill details could not be loaded. The amount to collect above is correct.'); }
  }

  private fetchReceipt(billId: string) {
    return firstValueFrom(this.http.get<Receipt>(this.billUrl(billId, 'receipt'), this.options).pipe(timeout(15000)));
  }

  /** Asks for the table bill at the amount just read, then shows exactly what will be billed. */
  async review() {
    const estimate = this.estimate();
    if (!estimate || this.busy()) return;
    this.busy.set(true); this.message.set('');
    try {
      const receipt = await this.post<Receipt0>('bill-request', { operationId: this.requestOp, expectedRevision: estimate.revision });
      this.requestId = receipt.requestId;
      if (receipt.status === 'waiting') { this.message.set(BILL_BLOCKERS['unserved']); this.stage.set('blocked'); return; }
      this.discount.set(null); this.discountNote.set(''); this.couponCode.set(null); this.couponNote.set('');
      void this.loadRules();
      if (this.quick() && this.canSettle()) void this.loadPayMethods();
      if (this.guestOrders.enabled()) void this.guestOrders.refresh();
      this.tag.set(null); this.tagNote.set(''); this.points.set(null); this.pointsNote.set('');
      if (!this.tagRemoved) this.tagOffer.set(null);
      const preview = await this.post<BillPreview>('preview', { requestId: receipt.requestId, expectedRevision: estimate.revision, autoTagDiscount: !this.tagRemoved });
      if (!this.alive) return;
      this.showPreview(preview, null);
      this.focus('[data-action="print-bill"]');
    } catch (e) {
      if (!this.alive) return;
      this.requestOp = crypto.randomUUID();
      this.message.set(this.fail(e, 'Could not prepare the bill. Check the table and try again.'));
      if (e instanceof HttpErrorResponse && e.status === 409) { this.stage.set('blocked'); }
    } finally { if (this.alive) this.busy.set(false); }
    const pending = this.startCoupon();
    if (this.alive && pending && this.stage() === 'review' && this.preview() && !this.couponCode()) await this.applyCoupon(pending);
  }

  /** The owner's limit, shown next to the discount box. The server enforces it either way, so a failure only hides the box for cashiers. */
  private async loadRules() {
    if (this.rules()) return;
    try {
      const r = await this.billRules.get();
      if (this.alive && r && typeof r.cashierDiscountLimitBps === 'number') this.rules.set(r);
    } catch { /* cashiers then see no discount box; owners still do */ }
    if (this.alive) this.ensurePayMethod();
  }

  /** Outlet methods for collection. If the list cannot be read, keep Cash and still offer Card and UPI. */
  private async loadPayMethods() {
    if (!this.canCollect()) return;
    try {
      const p = await firstValueFrom(this.http.get<PaymentPreferences>(environment.apiBaseUrl + '/tenants/current/payment-preferences/collection', this.options).pipe(timeout(15000)));
      if (!this.alive) return;
      if (!p || ![p.cash, p.upi, p.debitCard, p.creditCard].every(v => typeof v === 'boolean')) throw new Error('prefs');
      this.payPrefs.set(p);
    } catch {
      if (this.alive && !this.payPrefs()) this.payPrefs.set({ cash: true, upi: true, debitCard: true, creditCard: true });
    }
    if (this.alive) this.ensurePayMethod();
  }

  /** Previews the same bill again with the new discount (or none). The bill is not issued until Print bill. */
  async applyDiscount(next: TableDiscount | null) {
    await this.previewDiscount(next, null, 'discount');
  }

  /** Puts the customer's best tag discount on the bill, in place of any other discount. */
  async applyTagDiscount() {
    await this.previewDiscount(null, null, 'tag', true);
  }

  /** Anyone who can bill may take it off. It then stays off while this bill is open. */
  async removeTagDiscount() {
    await this.previewDiscount(null, null, 'tag');
    if (!this.tag()) this.tagRemoved = true;
  }

  /** Points take the place of any other discount: a bill takes only one. */
  async usePoints(points: number) {
    await this.previewDiscount(null, null, 'points', false, points);
  }

  async removePoints() {
    await this.previewDiscount(null, null, 'points');
  }

  /** Shows a preview, with the tag discount the server put on it. */
  private showPreview(preview: BillPreview, coupon: string | null) {
    this.tag.set(preview.customerTagId ?? null);
    this.points.set(preview.pointsUsed ?? null); this.pointsOffer.set(preview.pointsOffer ?? null);
    if (preview.customerTagId) { this.tagOffer.set(preview.customerTagName ?? 'Customer'); this.tagRemoved = false; }
    this.preview.set(preview);
    this.view.set(billView(preview.lines.map(l => l.line), preview.totals, null, null, preview.couponCode ?? coupon, preview.customerTagName ?? null, preview.pointsUsed ?? null));
  }

  async applyCoupon(raw: string) {
    const estimate = this.estimate();
    const preview = this.preview();
    if (this.stage() !== 'review' || !estimate || !preview || !this.requestId || this.busy()) return;
    this.couponNote.set(''); this.discountNote.set('');
    if (!couponCodeOk(raw)) { this.couponNote.set('Enter a valid coupon code.'); return; }
    this.busy.set(true);
    try {
      const offer = await firstValueFrom(this.orders.coupon(this.scope(), raw).pipe(timeout(15000)));
      if (!this.alive) return;
      const subtotal = preview.totals.subtotalMinor ?? preview.totals.taxableMinor;
      if (offer.minSubtotalMinor > subtotal) { this.couponNote.set('This bill is below the coupon minimum.'); return; }
      this.busy.set(false);
      await this.previewDiscount(couponDiscount(offer), offer.code, 'coupon');
    } catch (e) {
      if (this.alive) this.couponNote.set(couponLookupMessage(e));
    } finally { if (this.alive) this.busy.set(false); }
  }

  async removeCoupon() {
    await this.previewDiscount(null, null, 'coupon');
  }

  private previewBody(discount: TableDiscount | null, couponCode: string | null) {
    const estimate = this.estimate()!;
    return couponCode
      ? { requestId: this.requestId, expectedRevision: estimate.revision, discount, couponCode }
      : { requestId: this.requestId, expectedRevision: estimate.revision, discount };
  }

  private async previewDiscount(next: TableDiscount | null, coupon: string | null, source: 'discount' | 'coupon' | 'tag' | 'points', useTag = false, redeemPoints: number | null = null) {
    const estimate = this.estimate();
    if (this.stage() !== 'review' || !estimate || !this.requestId || this.busy()) return;
    this.busy.set(true);
    this.tagNote.set(''); this.pointsNote.set('');
    if (source !== 'coupon') { this.discountNote.set(''); this.message.set(''); this.couponNote.set(''); }
    try {
      const preview = await this.post<BillPreview>('preview', { ...this.previewBody(next, coupon), ...(useTag ? { autoTagDiscount: true } : {}), ...(redeemPoints ? { redeemPoints } : {}) });
      if (!this.alive) return;
      this.discount.set(next); this.couponCode.set(coupon); this.couponNote.set(''); this.issueOp = crypto.randomUUID();
      this.showPreview(preview, coupon);
      if (useTag && !this.tag()) this.tagNote.set('This customer no longer gets a tag discount on this bill.');
    } catch (e) {
      if (!this.alive) return;
      const code = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null)?.code : null;
      const couponCode = typeof code === 'string' ? code : null;
      if (source === 'coupon' || (couponCode && couponCode.startsWith('coupon'))) this.couponNote.set(couponPreviewMessage(couponCode, couponLookupMessage(e)));
      else if (source === 'tag') this.tagNote.set(this.fail(e, 'Could not change the discount. Try again.'));
      else if (source === 'points') this.pointsNote.set(this.fail(e, 'Could not change the points. Try again.'));
      else if (code === 'discount_over_limit') this.discountNote.set('This discount is above your limit. Ask the owner, or someone with discount rights, to give it.');
      else if (e instanceof HttpErrorResponse && e.status === 400) this.discountNote.set('This discount cannot be applied. It may be larger than the bill.');
      else if (e instanceof HttpErrorResponse && e.status === 409) { this.message.set(this.fail(e, 'The table changed. Check it again.')); this.preview.set(null); this.view.set(null); this.stage.set('blocked'); }
      else this.discountNote.set(this.fail(e, 'Could not apply the discount. Try again.'));
    } finally { if (this.alive) this.busy.set(false); }
  }

  // ---- Print bill ----
  /** Issues the bill and, when asked, prints it in the same tap. The print window opens first so the browser allows it. */
  async printBill(print: boolean) {
    const preview = this.preview();
    if (this.stage() !== 'review' || !preview || !this.requestId || this.busy()) return;
    const target = print ? this.printer.open() : null;
    this.busy.set(true); this.printing.set(print); this.message.set(''); this.receiptNote.set('');
    try {
      const issueBody = this.tag()
        ? { requestId: this.requestId, operationId: this.issueOp, previewFingerprint: preview.previewFingerprint, customerTagId: this.tag() }
        : this.points()
        ? { requestId: this.requestId, operationId: this.issueOp, previewFingerprint: preview.previewFingerprint, redeemPoints: this.points() }
        : this.couponCode()
        ? { requestId: this.requestId, operationId: this.issueOp, previewFingerprint: preview.previewFingerprint, discount: this.discount(), couponCode: this.couponCode() }
        : { requestId: this.requestId, operationId: this.issueOp, previewFingerprint: preview.previewFingerprint, discount: this.discount() };
      const bill = await this.post<BillPreview & { billId: string }>('issue', issueBody);
      if (!this.alive) return;
      this.billId.set(bill.billId);
      this.view.set(billView((bill.lines ?? []).map(l => l.line), bill.totals ?? preview.totals, bill.billNumber ?? null, bill.issuedAt ?? null, bill.couponCode ?? this.couponCode(), bill.customerTagName ?? preview.customerTagName ?? null, bill.pointsUsed ?? preview.pointsUsed ?? null));
      if (!(bill.lines ?? []).length) this.view.set(billView(preview.lines.map(l => l.line), preview.totals, bill.billNumber ?? null, bill.issuedAt ?? null, preview.couponCode ?? this.couponCode(), preview.customerTagName ?? null, preview.pointsUsed ?? null));
      this.ledger.set(null); this.stage.set('pay');
      this.balanceRead = this.afterIssue(bill.billId, target, print);
    } catch (e) {
      this.printing.set(false);
      this.printer.close(target);
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500) this.issueOp = crypto.randomUUID();
      this.message.set(this.fail(e, 'No answer from the server. Tap Print bill again; it will not issue twice.'));
      if (e instanceof HttpErrorResponse && e.status === 409) { this.preview.set(null); this.view.set(null); this.stage.set('blocked'); }
    } finally { if (this.alive) this.busy.set(false); }
  }

  private async afterIssue(billId: string, target: PrintTarget | null, print: boolean) {
    try {
      const ledger = await firstValueFrom(this.http.get<Ledger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
      if (!this.alive) return;
      this.applyLedger(ledger as CashLedger); this.focus('[data-cash-amount]');
      void this.loadPayMethods();
    } catch {
      if (this.alive) this.message.set('Could not read the bill balance. Close and reopen Bill to take cash.');
    }
    if (!print) return;
    const sent = await this.printReceipt(billId, target);
    this.printing.set(false);
    if (sent && this.alive && this.quick()) this.printed.emit();
  }

  /** Prints the receipt into a window opened in the tap. Printing never changes the bill. */
  private async printReceipt(billId: string, target: PrintTarget | null, again = false): Promise<boolean> {
    const retry = this.quick() ? 'Print again' : 'Reprint';
    if (!target) { this.receiptNote.set(`Printing could not start on this device, so nothing printed. Tap ${retry} to try again.`); return false; }
    try {
      const r = await this.fetchReceipt(billId);
      const total = this.ledger()?.totalMinor ?? r.bill?.totals?.totalMinor;
      if (!validReceipt(r, billId, total)) throw new Error('receipt');
      this.printer.print(target, r);
      if (again) recordReprint(this.http, this.scope(), billId);
      if (this.alive) this.receiptNote.set('');
      return true;
    } catch {
      this.printer.close(target);
      if (this.alive) this.receiptNote.set(`The receipt could not be printed. The bill is safe; tap ${retry} to try again.`);
      return false;
    }
  }

  async reprint() {
    const billId = this.billId();
    if (!billId || this.busy() || this.reprinting()) return;
    this.reprinting.set(true);
    this.clearLeaveTimer();
    try { if (await this.printReceipt(billId, this.printer.open(), true) && this.alive && this.quick() && this.stage() === 'pay') this.printed.emit(); }
    finally {
      if (this.alive) {
        this.reprinting.set(false);
        if (this.leaveQueued) this.leaveNow();
        else if (this.justSettled() && this.finishReady && !this.left) this.armLeave();
      }
    }
  }

  // ---- Settle ----
  /**
   * One tap in the quick view: takes the whole amount by one payment type and closes the bill, issuing it first when
   * needed. It fills in the same desks as the full screen and uses the same calls, so the payment rules stay in one place.
   */
  async quickPay(payment: QuickPayment) {
    const due = this.stage() === 'review' ? this.preview()?.totals.totalMinor ?? 0 : this.dueMinor();
    if (this.paying() || this.busy() || !this.canSettle() || !due || !this.quickMethods().includes(payment.method)
      || this.recovery() || this.digital.recovery()) return;
    const part = payment.partMinor;
    if (part !== undefined && (part <= 0 || part >= due)) return;
    // Opened in the tap itself, before any server call, or the browser blocks it. A part payment prints nothing yet.
    let target = this.cash.printOnSettle() && !part ? this.printer.open() : null;
    this.paying.set(true); this.message.set('');
    try {
      if (this.stage() === 'review') {
        // A printed bill locks the order, so find out about a missing customer before making one.
        if (payment.method === 'due' && await this.customerMissing()) { this.askingCustomer.set(true); this.focus('[data-due-phone]'); return; }
        await this.printBill(false);
        await this.balanceRead;
      }
      if (!this.alive || this.stage() !== 'pay' || !this.ledger()) return;
      if (this.dueMinor() !== due) { this.message.set('The amount to collect changed. Check it, then choose again.'); return; }
      this.splitCount.set(1);
      this.lastReceived.set(payment.method === 'cash' ? payment.receivedMinor ?? 0 : 0);
      const receipt = target;
      if ((payment.method === 'upi' || payment.method === 'card') && this.payPrefs()?.available) {
        target = null;
        await this.recordChecked(payment.method === 'card' ? payment.card : 'upi', part ?? due, receipt);
        return;
      }
      this.choosePay(payment.method);
      if (part) { this.cash.setAmount(part); this.digital.setAmount(part); }
      const tip = payment.tipMinor ?? 0, tipText = tip ? (tip / 100).toFixed(2) : '';
      if (payment.method === 'cash') { this.cash.tip.set(tipText); this.cash.setTender(payment.receivedMinor ?? (part ?? due) + tip); }
      else { this.digital.tip.set(tipText); this.digital.note.set(payment.method === 'other' ? payment.note : ''); }
      if (payment.method === 'card') this.cardKind.set(payment.card);
      target = null;
      if (payment.method === 'cash' || payment.method === 'due') await this.settleCash(receipt);
      else await this.recordDigital(receipt);
    } finally {
      this.printer.close(target);
      if (this.alive) this.paying.set(false);
    }
  }

  /** Adds the customer who will pay later, then leaves the bill as their Due Amount. */
  async payLater() {
    const customer = this.dueCustomer();
    if (!customer || this.busy() || this.paying()) return;
    this.busy.set(true); this.message.set('');
    try { await firstValueFrom(this.tables.attachCustomer(this.scope(), this.session(), customer).pipe(timeout(15000))); }
    catch (e) { if (this.alive) this.message.set(customerError(e, 'The customer could not be saved, so nothing was billed. Try again.')); return; }
    finally { if (this.alive) this.busy.set(false); }
    if (!this.alive) return;
    this.askingCustomer.set(false);
    await this.quickPay({ method: 'due' });
  }

  /** The hold for a checked payment, kept until the server answers so tapping again never holds the money twice. */
  private checkedOp: { id: string; key: string } | null = null;
  /**
   * UPI or card at an outlet with payment checks: holds the amount, then records it on the word of the person who took it. No
   * reference is asked for, so none is sent and no merchant check is claimed. If only the first step lands, the amount stays on
   * hold and the dialog says to check it instead of collecting again.
   */
  private async recordChecked(method: 'upi' | 'debit_card' | 'credit_card', amountMinor: number, target: PrintTarget | null) {
    const billId = this.billId(), start = this.ledger();
    if (!billId || !start || this.busy()) { this.printer.close(target); return; }
    this.busy.set(true); this.receiptNote.set('');
    let step: 'hold' | 'confirm' | 'close' = 'hold';
    try {
      const key = [billId, start.version, method, amountMinor].join(':');
      if (this.checkedOp?.key !== key) this.checkedOp = { id: crypto.randomUUID(), key };
      const url = this.billUrl(billId, 'payment-attempts');
      const held = await firstValueFrom(this.http.post<{ id: string }>(url, { operationId: this.checkedOp.id, expectedVersion: start.version, amountMinor, method }, this.options).pipe(timeout(20000)));
      step = 'confirm';
      await firstValueFrom(this.http.post(url + '/' + encodeURIComponent(held.id) + '/confirm', { reference: null, merchantConfirmed: false }, this.options).pipe(timeout(20000)));
      this.checkedOp = null;
      const ledger = await firstValueFrom(this.http.get<CashLedger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
      if (!this.alive) { this.printer.close(target); return; }
      if (!validCashLedger(ledger, billId) || ledger.version === start.version) throw new Error('ledger');
      this.applyLedger(ledger); this.lastTip.set(0); this.lastDue.set(0);
      if (ledger.remainingMinor > 0) { this.printer.close(target); return; }
      step = 'close';
      await this.closePaidBill(billId, ledger, null, target, false, 'Payment recorded. Someone with settle rights needs to close this bill.');
    } catch (e) {
      this.printer.close(target);
      if (!this.alive) return;
      const refused = e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500;
      if (step === 'hold' && refused) this.checkedOp = null;
      if (step === 'close' && refused && e.status === 409) this.settleOp = crypto.randomUUID();
      await this.reloadLedger(billId);
      if (!this.alive) return;
      this.message.set(step === 'close' ? 'The payment is recorded, but the bill could not be closed. Tap Close bill to try again. Do not collect again.'
        : step === 'confirm' && refused ? 'The server did not finish recording this payment. The amount is on hold until it is checked. Do not collect it again.'
        : refused ? 'The server did not record this payment. Check the amount and try again.'
        : 'No answer from the server. Check the balance below before collecting anything again.');
    } finally { if (this.alive) this.busy.set(false); }
  }

  /** Quick view: finishes a payment that got no answer, or closes a bill that is already paid. */
  async finishPayment() {
    if (this.paying() || this.busy()) return;
    this.paying.set(true);
    try { await (this.digital.recovery() ? this.recordDigital() : this.settleCash()); }
    finally { if (this.alive) this.paying.set(false); }
  }

  /**
   * Makes the bill free and closes the visit in one call. A bill already printed is replaced by a free one with its own number.
   * The retry id is kept until the server answers, so tapping again never makes two.
   */
  async makeFree(ask: FreeBillAsk) {
    const reviewing = this.stage() === 'review', billId = this.billId(), estimate = this.estimate();
    if (this.paying() || this.busy() || !this.canSettle() || this.serveFirst() || this.recovery() || this.digital.recovery()
      || !(reviewing ? this.preview() && this.requestId && estimate : this.stage() === 'pay' && billId)) return;
    // Opened in the tap itself, before any server call, or the browser blocks it.
    const target = this.cash.printOnSettle() ? this.printer.open() : null;
    this.paying.set(true); this.freeing.set(true); this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    try {
      const { bill } = await this.post<{ bill: BillPreview & { billId: string } }>('complimentary', { operationId: this.freeOp, ...ask,
        ...(reviewing ? { requestId: this.requestId, expectedRevision: estimate!.revision } : { billId }) });
      if (!this.alive) { this.printer.close(target); return; }
      this.billId.set(bill.billId); this.ledger.set(null); this.digital.ledger.set(null);
      this.view.set(billView(bill.lines.map(l => l.line), bill.totals, bill.billNumber ?? null, bill.issuedAt ?? null, null, null, null, true));
      this.paidTotal.set(0); this.lastChange.set(null); this.lastTip.set(0); this.lastDue.set(0);
      this.justSettled.set(true); this.finishReady = false; this.leaveQueued = false; this.left = false;
      this.stage.set('paid'); this.settled.emit();
      void this.finish(bill.billId, target);
    } catch (e) {
      this.printer.close(target);
      if (!this.alive) return;
      const refused = e instanceof HttpErrorResponse && e.status >= 400 && e.status < 500;
      if (refused) this.freeOp = crypto.randomUUID();
      const code = refused ? (e.error as { code?: unknown } | null)?.code : null;
      if (typeof code === 'string' && FREE_REFUSALS[code]) this.message.set(FREE_REFUSALS[code]);
      else if (refused && e.status === 409) {
        // The table or the bill moved on, or an earlier tap did go through. Read it again before anything else.
        this.busy.set(false);
        await this.load();
        if (this.alive && this.stage() !== 'paid' && !this.message()) this.message.set(this.fail(e, 'The bill changed. Check it, then try again.'));
      }
      else this.message.set(refused ? this.fail(e, 'The bill could not be made free. Nothing was changed.')
        : 'No answer from the server. Try again; it will not make two bills.');
    } finally { if (this.alive) { this.busy.set(false); this.paying.set(false); this.freeing.set(false); } }
  }

  /** True only when the server says there is no customer. If it cannot be read, the settle itself checks. */
  private async customerMissing() {
    try { return !(await firstValueFrom(this.tables.readSessionCustomer(this.scope(), this.session()).pipe(timeout(15000)))).customer; }
    catch { return false; }
  }

  /** Records the cash handed over, closes the bill, then prints the receipt and frees the table. */
  async settleCash(opened?: PrintTarget | null) {
    const billId = this.billId(), start = this.ledger();
    if (!billId || !start || !this.canSettleNow()) { this.printer.close(opened ?? null); return; }
    const target = opened !== undefined ? opened : this.cash.printOnSettle() ? this.printer.open() : null;
    this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    let current = start, change: number | null = null, paid = false;
    try {
      let settledWithCash = false;
      if (current.remainingMinor > 0) {
        const key = cashAttemptKey(this.scope(), billId);
        const read = () => firstValueFrom(this.http.get<CashLedger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
        const pay = (a: CashAttempt) => firstValueFrom(this.http.post(this.billUrl(billId, 'payments'), a, this.options).pipe(timeout(15000)));
        // One step: the server records the cash and settles together, so a dropped connection never leaves the bill paid but open.
        // A payment this device started the old way (no settle id) is finished the old way.
        const pending = this.recovery();
        const partCash = this.cash.mode() === 'cash' && (pending ? pending.amountMinor < current.remainingMinor && !pending.settleOperationId : this.cash.partPayment());
        const oneStep = !partCash && this.canSettle() && !this.oneStepMissing() && (!pending || !!pending.settleOperationId);
        const extras = this.cash.mode() === 'due' || !!this.cash.tipMinor();
        this.refusal = null;
        const together = (a: CashAttempt) => firstValueFrom(this.http.post(this.url('settle-cash'), {
          billId, expectedBillVersion: a.expectedVersion, paymentOperationId: a.operationId,
          amountMinor: a.amountMinor, cashTenderedMinor: a.cashTenderedMinor, settleOperationId: a.settleOperationId,
          tipMinor: a.tipMinor ?? 0, dueMinor: a.dueMinor ?? 0, dueOperationId: a.dueOperationId ?? null,
        }, this.options).pipe(timeout(20000))).catch((e: unknown) => {
          // An API without the one-step call answers 404 or 405: nothing was recorded, so fall back to two calls.
          if (e instanceof HttpErrorResponse && (e.status === 404 || e.status === 405)) this.oneStepMissing.set(true);
          const code = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null)?.code : null;
          this.refusal = typeof code === 'string' ? code : null;
          throw e;
        });
        let outcome = oneStep ? await this.cash.record(key, together, read, crypto.randomUUID()) : extras ? { kind: 'invalid' as const } : await this.cash.record(key, pay, read);
        if (oneStep && outcome.kind === 'refused' && this.oneStepMissing()) outcome = extras ? { kind: 'invalid' as const } : await this.cash.record(key, pay, read);
        else if (oneStep && outcome.kind === 'recorded') settledWithCash = true;
        if (!this.alive) return;
        if (outcome.kind !== 'recorded') {
          this.printer.close(target);
          if (outcome.kind === 'refused') { this.message.set(SETTLE_REFUSALS[this.refusal ?? ''] ?? 'The server did not record this payment. Check the amount and try again.'); await this.reloadLedger(billId); }
          else if (outcome.kind === 'unknown') this.message.set('No answer from the server. Tap Settle again to finish this same payment; it will not be recorded twice. Do not collect cash again.');
          else if (outcome.kind === 'storage') this.message.set('This device cannot save the payment safely, so nothing was sent. Free some browser storage and try again.');
          else this.message.set(extras && (this.oneStepMissing() || !this.canSettle())
            ? 'Tips and Due Amount need settle rights and the updated server. Remove the tip or choose Cash, then settle.'
            : 'Check the amounts and try again.');
          return;
        }
        current = outcome.ledger; change = outcome.changeMinor;
        this.applyLedger(current);
        this.lastTip.set(outcome.tipMinor ?? 0); this.lastDue.set(outcome.dueMinor ?? 0);
        if (current.remainingMinor > 0) {
          this.printer.close(target);
          this.afterPartPayment();
          this.focus('[data-cash-amount]');
          return;
        }
      }
      paid = true;
      await this.closePaidBill(billId, current, change, target, settledWithCash, 'Cash recorded. Someone with settle rights needs to close this bill.');
    } catch (e) {
      this.printer.close(target);
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status === 409) this.settleOp = crypto.randomUUID();
      this.message.set(paid
        ? 'The cash is recorded, but the bill could not be closed. Tap Close bill to try again. Do not collect cash again.'
        : 'Could not check the payment. Tap Settle again; it will not be recorded twice. Do not collect cash again.');
      if (paid) await this.reloadLedger(billId);
    } finally { if (this.alive) this.busy.set(false); }
  }

  /** Records a UPI, card or Other payment. A part payment leaves the remaining balance; a full payment closes the bill. */
  async recordDigital(opened?: PrintTarget | null) {
    const billId = this.billId(), start = this.ledger(), method = this.resolvedDigitalMethod();
    if (!billId || !start || !this.canRecordDigital()) { this.printer.close(opened ?? null); return; }
    if (start.remainingMinor === 0) { await this.settleCash(opened); return; }
    if (!method) { this.printer.close(opened ?? null); this.message.set('Choose debit card or credit card.'); return; }
    const full = (this.digital.amountMinor() ?? 0) >= start.remainingMinor;
    const target = opened !== undefined ? opened : full && this.cash.printOnSettle() ? this.printer.open() : null;
    this.busy.set(true); this.message.set(''); this.receiptNote.set('');
    let paid = false;
    try {
      const key = cashAttemptKey(this.scope(), billId);
      const read = () => firstValueFrom(this.http.get<CashLedger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
      let refusal: unknown = null;
      const pay = (a: DigitalAttempt) => firstValueFrom(this.http.post(this.billUrl(billId, 'payments'), a, this.options).pipe(timeout(15000)))
        .catch((e: unknown) => { refusal = e instanceof HttpErrorResponse ? (e.error as { code?: unknown } | null)?.code : null; throw e; });
      const outcome = await this.digital.record(key, method, pay, read);
      if (!this.alive) return;
      if (outcome.kind !== 'recorded') {
        this.printer.close(target);
        if (outcome.kind === 'refused') { this.message.set(SETTLE_REFUSALS[String(refusal ?? '')] ?? 'The server did not record this payment. Check the amount and try again.'); await this.reloadLedger(billId); }
        else if (outcome.kind === 'unknown') this.message.set('No answer from the server. Tap Record payment again to finish this same payment; it will not be recorded twice. Do not collect again.');
        else if (outcome.kind === 'storage') this.message.set('This device cannot save the payment safely, so nothing was sent. Free some browser storage and try again.');
        else this.message.set('Check the amount and try again.');
        return;
      }
      this.applyLedger(outcome.ledger);
      this.lastTip.set(outcome.tipMinor); this.lastDue.set(0);
      if (outcome.ledger.remainingMinor > 0) {
        this.printer.close(target);
        this.afterPartPayment();
        this.focus('[data-amount]');
        return;
      }
      paid = true;
      await this.closePaidBill(billId, outcome.ledger, null, target, false, 'Payment recorded. Someone with settle rights needs to close this bill.');
    } catch (e) {
      this.printer.close(target);
      if (!this.alive) return;
      if (e instanceof HttpErrorResponse && e.status === 409) this.settleOp = crypto.randomUUID();
      this.message.set(paid
        ? 'The payment is recorded, but the bill could not be closed. Tap Close bill to try again. Do not collect again.'
        : 'Could not check the payment. Tap Record payment again; it will not be recorded twice. Do not collect again.');
      if (paid) await this.reloadLedger(billId);
    } finally { if (this.alive) this.busy.set(false); }
  }

  private async closePaidBill(billId: string, current: CashLedger, change: number | null, target: PrintTarget | null, settledAlready: boolean, needSettle: string) {
    if (!settledAlready) {
      if (!this.canSettle()) { this.printer.close(target); this.message.set(needSettle); return; }
      await this.post('settle', { billId, expectedBillVersion: current.version, operationId: this.settleOp });
    }
    if (!this.alive) return;
    this.lastChange.set(change); this.paidTotal.set(current.totalMinor);
    if (this.splitBills().some(b => b.billId !== billId && !b.settled && b.status !== 'paid')) {
      this.printer.close(target);
      this.stage.set('split');
      this.busy.set(false);
      await this.refreshSplit();
      return;
    }
    this.justSettled.set(true); this.finishReady = false; this.leaveQueued = false; this.left = false;
    this.stage.set('paid'); this.settled.emit();
    void this.finish(billId, target);
  }

  openSplit() { this.splitting.set(true); this.message.set(''); }

  async splitEqual(count: number) {
    await this.runSplit({ kind: 'equal', count });
  }

  async splitItems(assignments: SplitAssignment[]) {
    await this.runSplit({ kind: 'item', count: Math.max(...assignments.map(a => a.billIndex)) + 1, assignments });
  }

  private async runSplit(body: { kind: 'equal' | 'item'; count: number; assignments?: SplitAssignment[] }) {
    if (this.busy()) return;
    this.busy.set(true); this.message.set('');
    try {
      const payload = this.billId()
        ? { operationId: this.splitOp(), billId: this.billId(), ...body }
        : { operationId: this.splitOp(), requestId: this.requestId, expectedRevision: this.estimate()?.revision, discount: this.discount(), couponCode: this.couponCode(), customerTagId: this.tag(), ...(this.points() ? { redeemPoints: this.points() } : {}), ...body };
      await this.post('split', payload);
      this.splitting.set(false);
      this.splitOp.set(crypto.randomUUID());
      await this.refreshSplit();
    } catch (e) {
      this.splitOp.set(crypto.randomUUID());
      this.message.set(this.fail(e, 'Could not split the bill. Try again.'));
    } finally { if (this.alive) this.busy.set(false); }
  }

  async openSplitBill(billId: string) {
    this.busy.set(true);
    try { await this.openBill(billId); }
    finally { if (this.alive) this.busy.set(false); }
  }

  async reprintBill(billId: string) {
    this.billId.set(billId);
    await this.reprint();
  }

  async undoSplit() {
    if (this.busy() || !this.canUndoSplit()) return;
    this.busy.set(true); this.message.set('');
    try {
      await this.post('split/undo', { operationId: crypto.randomUUID() });
      this.splitBills.set([]);
      this.canUndoSplit.set(false);
      this.busy.set(false);
      await this.load();
    } catch (e) {
      this.message.set(this.fail(e, 'Could not undo the split. A split bill may already have a payment.'));
    } finally { if (this.alive) this.busy.set(false); }
  }

  private async refreshSplit() {
    const status = await this.get<Status>('bill-request');
    if (!this.alive) return;
    this.splitBills.set(status.splitBills ?? []);
    this.canUndoSplit.set(!!status.canUndoSplit);
    this.stage.set(status.splitBills?.length ? 'split' : this.stage());
  }

  private async reloadLedger(billId: string) {
    try {
      const l = await firstValueFrom(this.http.get<CashLedger>(this.billUrl(billId, 'payments'), this.options).pipe(timeout(15000)));
      if (this.alive && validCashLedger(l, billId)) this.applyLedger(l);
    } catch { /* the message already says what to do */ }
  }

  private async finish(billId: string, target: PrintTarget | null) {
    if (target) await this.printReceipt(billId, target);
    await this.freeTable();
    if (this.alive && this.justSettled()) { this.settled.emit(); this.armLeave(); }
  }

  private armLeave() {
    this.finishReady = true;
    this.focus('[data-action="leave"]');
    if (this.leaveQueued) { this.leaveNow(); return; }
    this.clearLeaveTimer();
    this.leaveTimer = setTimeout(() => this.leaveNow(), RETURN_AFTER_SETTLE_MS);
  }

  private clearLeaveTimer() {
    if (this.leaveTimer !== null) { clearTimeout(this.leaveTimer); this.leaveTimer = null; }
  }

  /** Frees the table (or closes the takeaway token) once its bill is settled. */
  private async freeTable() {
    const s = this.scope();
    try {
      if (this.delivery()) {
        await firstValueFrom(this.tables.closeDelivery(s, this.session()).pipe(timeout(15000)));
        if (this.alive) this.freeNote.set('Delivery closed.');
        return;
      }
      if (this.takeaway()) {
        await firstValueFrom(this.tables.closeTakeaway(s, this.session()).pipe(timeout(15000)));
        if (this.alive) this.freeNote.set('Token closed.');
        return;
      }
      const waiting = this.splitBills().some(b => !b.settled && b.status !== 'paid');
      const tableId = this.tableId();
      if (!tableId) { if (this.alive && this.quick()) this.freeNote.set(waiting ? 'Bill closed. The table stays occupied until every split bill is settled.' : 'Bill closed.'); return; }
      const table = await firstValueFrom(this.tables.getOne(s.tenantId, s.outletId, tableId).pipe(timeout(15000)));
      // Settling the last bill frees the table on the server, whoever took the payment.
      if (table?.sessionId !== this.session()) { if (this.alive) this.freeNote.set('Table freed.'); return; }
      if (waiting) { if (this.alive) this.freeNote.set('The table stays occupied until every split bill is settled.'); return; }
      if (!this.permissions.hasPermission('tables:manage')) { if (this.alive) this.freeNote.set('Ask someone with table access to free this table.'); return; }
      await firstValueFrom(this.tables.change(s.tenantId, s.outletId, tableId, 'close', table.version).pipe(timeout(15000)));
      if (this.alive) this.freeNote.set('Table freed.');
    } catch {
      if (this.alive) this.freeNote.set(this.delivery() ? 'Bill closed. Close the delivery from the delivery list once the food is served.' : this.takeaway() ? 'Bill closed. Close the token from the takeaway list once the food is served.' : 'Bill closed. Free the table from the floor.');
    }
  }
}
