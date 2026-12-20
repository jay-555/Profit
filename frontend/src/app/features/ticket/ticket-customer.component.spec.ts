import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { CustomerCaptureMode, DiningCustomer, DiningCustomerMatch, LiveTablesService } from '../../core/tenant/live-tables.service';
import { TicketCustomerComponent, customerError, maskPhone } from './ticket-customer.component';

class FakeLiveTables {
  mode: CustomerCaptureMode = 'optional';
  current: DiningCustomer | null = null;
  match: DiningCustomerMatch | null = null;
  readFails = false;
  attached: DiningCustomer[] = [];
  detached = 0;
  lookups: string[] = [];
  attachError: unknown = null;
  customerCapture() { return of({ mode: this.mode }); }
  readSessionCustomer(): Observable<{ customer: DiningCustomer | null }> {
    return this.readFails ? throwError(() => new HttpErrorResponse({ status: 403 })) : of({ customer: this.current });
  }
  findCustomer(_: unknown, phone: string) { this.lookups.push(phone); return of({ customer: this.match }); }
  attachCustomer(_: unknown, __: string, customer: DiningCustomer) {
    if (this.attachError) return throwError(() => this.attachError);
    this.attached.push(customer); return of(undefined);
  }
  detachCustomer() { this.detached++; return of(undefined); }
}

describe('Ticket customer button', () => {
  let fixture: ComponentFixture<TicketCustomerComponent>;
  let api: FakeLiveTables;
  const host = () => fixture.nativeElement as HTMLElement;
  const text = () => host().textContent ?? '';
  const button = (label: string) => Array.from(host().querySelectorAll('button')).find(b => b.textContent?.trim() === label);
  const chip = () => host().querySelector<HTMLButtonElement>('.tc-chip');
  function type(selector: string, value: string) {
    const input = host().querySelector<HTMLInputElement>(selector)!;
    input.value = value; input.dispatchEvent(new Event('input'));
  }
  function show(extra: Record<string, unknown> = {}) {
    TestBed.configureTestingModule({ providers: [{ provide: LiveTablesService, useValue: api }] });
    fixture = TestBed.createComponent(TicketCustomerComponent);
    fixture.componentRef.setInput('scope', { tenantId: 't', outletId: 'o' });
    fixture.componentRef.setInput('sessionId', 's1');
    fixture.componentRef.setInput('canManage', true);
    for (const [k, v] of Object.entries(extra)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
    flushMicrotasks();
    fixture.detectChanges();
  }
  beforeEach(() => { api = new FakeLiveTables(); });

  it('offers + Customer when the table has none', fakeAsync(() => {
    show();
    expect(chip()?.textContent).toContain('+ Customer');
  }));

  it('shows the linked customer with a masked phone', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    show();
    expect(chip()?.textContent).toContain('Ravi');
    expect(chip()?.textContent).toContain('••••3210');
    expect(chip()?.textContent).not.toContain('98765');
  }));

  it('hides the button when the outlet turned customers off or the user has no access', fakeAsync(() => {
    api.mode = 'off';
    show();
    expect(chip()).toBeNull();
    api = new FakeLiveTables(); api.readFails = true;
    TestBed.resetTestingModule();
    show();
    expect(chip()).toBeNull();
  }));

  it('says the bill needs a customer when the outlet requires one', fakeAsync(() => {
    api.mode = 'required_before_bill';
    show();
    expect(chip()?.textContent).toContain('needed for bill');
  }));

  it('finds a known customer at 10 digits and links them in one tap', fakeAsync(() => {
    api.match = { name: 'Ravi', visits: 3, lastVisitAt: '2026-12-12T10:00:00Z' };
    show();
    chip()!.click(); fixture.detectChanges();
    type('input[type=tel]', '98765'); tick(400); fixture.detectChanges();
    expect(api.lookups).toEqual([]);
    type('input[type=tel]', '9876543210'); tick(400); flushMicrotasks(); fixture.detectChanges();
    expect(api.lookups).toEqual(['+919876543210']);
    expect(text()).toContain('Ravi');
    expect(text()).toContain('3 visits');
    button('Link')!.click(); flushMicrotasks(); fixture.detectChanges();
    expect(api.attached).toEqual([{ phone: '+919876543210', name: null }]);
    expect(chip()?.textContent).toContain('Ravi');
  }));

  it('adds a new customer with an optional name', fakeAsync(() => {
    show();
    chip()!.click(); fixture.detectChanges();
    type('input[type=tel]', '9876543210'); tick(400); flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('New customer');
    type('input[autocomplete=off]:not([type])', 'Asha'); fixture.detectChanges();
    button('Add and link')!.click(); flushMicrotasks(); fixture.detectChanges();
    expect(api.attached).toEqual([{ phone: '+919876543210', name: 'Asha' }]);
    expect(chip()?.textContent).toContain('Asha');
  }));

  it('removes the customer', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    show();
    chip()!.click(); fixture.detectChanges();
    button('Remove')!.click(); flushMicrotasks(); fixture.detectChanges();
    expect(api.detached).toBe(1);
    expect(chip()?.textContent).toContain('+ Customer');
  }));

  it('is read-only once the bill is issued', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    show({ locked: true });
    chip()!.click(); fixture.detectChanges();
    expect(text()).toContain('can no longer change');
    expect(button('Remove')).toBeUndefined();
    expect(button('Change')).toBeUndefined();
  }));

  it('shows the server reason when saving is refused', fakeAsync(() => {
    api.attachError = new HttpErrorResponse({ status: 409, error: { detail: 'The bill is already issued, so the customer can no longer change.' } });
    show();
    chip()!.click(); fixture.detectChanges();
    type('input[type=tel]', '9876543210'); tick(400); flushMicrotasks(); fixture.detectChanges();
    button('Add and link')!.click(); flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('The bill is already issued');
  }));
});

describe('Customer helpers', () => {
  it('masks all but the last four digits', () => {
    expect(maskPhone('+919876543210')).toBe('••••3210');
  });
  it('explains throttling and missing setup in plain words', () => {
    expect(customerError(new HttpErrorResponse({ status: 429 }), 'x')).toContain('Too many lookups');
    expect(customerError(new HttpErrorResponse({ status: 503 }), 'x')).toContain('not set up');
    expect(customerError(new Error('boom'), 'fallback')).toBe('fallback');
  });
});
