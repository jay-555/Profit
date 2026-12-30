import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed, fakeAsync, flushMicrotasks, tick } from '@angular/core/testing';
import { Observable, of, throwError } from 'rxjs';
import { CustomerCaptureMode, DiningCustomer, DiningCustomerMatch, LiveTablesService } from '../../core/tenant/live-tables.service';
import { TicketCustomerComponent, customerError, customerFlags, maskPhone } from './ticket-customer.component';

class FakeLiveTables {
  mode: CustomerCaptureMode = 'optional';
  current: DiningCustomer | null = null;
  flags: Record<string, unknown> = {};
  match: DiningCustomerMatch | null = null;
  readFails = false;
  attached: DiningCustomer[] = [];
  detached = 0;
  lookups: string[] = [];
  attachError: unknown = null;
  customerCapture() { return of({ mode: this.mode }); }
  readSessionCustomer(): Observable<{ customer: DiningCustomer | null }> {
    return this.readFails ? throwError(() => new HttpErrorResponse({ status: 403 })) : of({ customer: this.current, ...this.flags });
  }
  findCustomer(_: unknown, phone: string) { this.lookups.push(phone); return of({ customer: this.match }); }
  attachCustomer(_: unknown, __: string, customer: DiningCustomer) {
    if (this.attachError) return throwError(() => this.attachError);
    this.attached.push(customer); return of(undefined);
  }
  detachCustomer() { this.detached++; return of(undefined); }
  businesses: unknown[] = [];
  businessFails: unknown = null;
  setCustomerBusiness(_: unknown, __: string, business: unknown) {
    if (this.businessFails) return throwError(() => this.businessFails);
    this.businesses.push(business); return of(undefined);
  }
  consents: boolean[] = [];
  setCustomerConsent(_: unknown, __: string, consent: boolean) { this.consents.push(consent); return of(undefined); }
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

  it('shows the allergy badge and VIP tag on the chip, and the allergy note in the sheet', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    api.flags = { tags: [{ name: 'Gold', kind: 'vip' }, { name: 'Corporate', kind: 'general' }], allergyNote: 'Peanuts' };
    let allergy: string | null | undefined;
    TestBed.configureTestingModule({ providers: [{ provide: LiveTablesService, useValue: api }] });
    fixture = TestBed.createComponent(TicketCustomerComponent);
    fixture.componentInstance.allergy.subscribe(a => allergy = a);
    fixture.componentRef.setInput('scope', { tenantId: 't', outletId: 'o' });
    fixture.componentRef.setInput('sessionId', 's1');
    fixture.detectChanges(); flushMicrotasks(); fixture.detectChanges();
    expect(chip()?.textContent).toContain('Allergy');
    expect(chip()?.textContent).toContain('Gold');
    expect(chip()?.textContent).not.toContain('Corporate');
    expect(allergy).toBe('Peanuts');
    chip()!.click(); fixture.detectChanges();
    expect(text()).toContain('Allergy: Peanuts');
    expect(text()).toContain('Corporate');
  }));

  it('records the customer\'s consent from the sheet when the server supports it', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    api.flags = { marketingConsent: false };
    show();
    chip()!.click(); fixture.detectChanges();
    const box = host().querySelector<HTMLInputElement>('.tc-consent input')!;
    expect(box.checked).toBeFalse();
    box.checked = true; box.dispatchEvent(new Event('change')); flushMicrotasks(); fixture.detectChanges();
    expect(api.consents).toEqual([true]);
    expect(fixture.componentInstance.flags().consent).toBeTrue();
  }));

  it('hides the consent box on servers without consent', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    show();
    chip()!.click(); fixture.detectChanges();
    expect(host().querySelector('.tc-consent')).toBeNull();
  }));

  const noBusiness = { gstin: null, name: null, address: null };
  function fillBusiness(gstin: string) {
    type('input[name=gstin]', gstin); type('input[name=businessName]', 'Asha Traders'); type('input[name=businessAddress]', '12 MG Road, Pune');
    button('Save GST details')!.click(); flushMicrotasks(); fixture.detectChanges();
  }

  it('adds the GSTIN from the ticket and refuses a mistyped one before saving', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    api.flags = { business: noBusiness };
    show();
    chip()!.click(); fixture.detectChanges();
    button('+ GSTIN for a business bill')!.click(); fixture.detectChanges();
    fillBusiness('27AAPFU0939F1ZX');
    expect(api.businesses).toEqual([]);
    expect(text()).toContain('This GSTIN is not valid');
    fillBusiness('27aapfu0939f1zv');
    expect(api.businesses).toEqual([{ gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '12 MG Road, Pune' }]);
    expect(text()).toContain('GSTIN 27AAPFU0939F1ZV');
    expect(button('Edit GST details')).toBeDefined();
  }));

  it('keeps the typed GST details and says why when the server refuses them', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    api.flags = { business: noBusiness };
    api.businessFails = new HttpErrorResponse({ status: 409, error: { detail: 'The bill is already issued. Void it, add the GST details, then issue it again.' } });
    show();
    chip()!.click(); fixture.detectChanges();
    button('+ GSTIN for a business bill')!.click(); fixture.detectChanges();
    fillBusiness('27AAPFU0939F1ZV');
    expect(text()).toContain('The bill is already issued');
    expect(host().querySelector<HTMLInputElement>('input[name=businessName]')!.value).toBe('Asha Traders');
  }));

  it('shows GST details read-only once billed, and hides them on servers without them', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    api.flags = { business: { gstin: '27AAPFU0939F1ZV', name: 'Asha Traders', address: '12 MG Road' } };
    show({ locked: true });
    chip()!.click(); fixture.detectChanges();
    expect(text()).toContain('Asha Traders');
    expect(button('Edit GST details')).toBeUndefined();
    TestBed.resetTestingModule();
    api.flags = {};
    show();
    chip()!.click(); fixture.detectChanges();
    expect(text()).not.toContain('GSTIN');
  }));

  it('drops malformed tags and flattens the allergy note', () => {
    expect(customerFlags({ tags: [{ name: 'VIP', kind: 'vip' }, { name: '', kind: 'vip' }, { name: 'x', kind: 'gold' as never }], allergyNote: ' Nuts\n and  shellfish ' }))
      .toEqual({ tags: [{ name: 'VIP', kind: 'vip' }], allergyNote: 'Nuts and shellfish', consent: null, business: null });
    expect(customerFlags(null)).toEqual({ tags: [], allergyNote: null, consent: null, business: null });
  });

  it('offers + Customer when the table has none', fakeAsync(() => {
    show();
    expect(chip()?.textContent).toContain('+ Customer');
  }));

  it('shows only the linked customer\'s name, or a masked phone when there is none', fakeAsync(() => {
    api.current = { phone: '+919876543210', name: 'Ravi' };
    show();
    expect(chip()?.textContent?.trim()).toBe('Ravi');
    TestBed.resetTestingModule();
    api.current = { phone: '+919876543210', name: null };
    show();
    expect(chip()?.textContent?.trim()).toBe('••••3210');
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
    button('Save')!.click(); flushMicrotasks(); fixture.detectChanges();
    expect(api.attached).toEqual([{ phone: '+919876543210', name: null }]);
    expect(chip()?.textContent).toContain('Ravi');
  }));

  it('adds a new customer with an optional name', fakeAsync(() => {
    show();
    chip()!.click(); fixture.detectChanges();
    type('input[type=tel]', '9876543210'); tick(400); flushMicrotasks(); fixture.detectChanges();
    expect(text()).toContain('New customer');
    type('input[name=customerName]', 'Asha'); fixture.detectChanges();
    button('Save')!.click(); flushMicrotasks(); fixture.detectChanges();
    expect(api.attached).toEqual([{ phone: '+919876543210', name: 'Asha' }]);
    expect(chip()?.textContent).toContain('Asha');
  }));

  it('keeps a name typed before the number, and names a known customer who has none', fakeAsync(() => {
    api.match = { name: null, visits: 2, lastVisitAt: null };
    show();
    chip()!.click(); fixture.detectChanges();
    expect(button('Save')!.disabled).toBeTrue();
    type('input[name=customerName]', 'Asha');
    type('input[type=tel]', '9876543210'); tick(400); flushMicrotasks(); fixture.detectChanges();
    button('Save')!.click(); flushMicrotasks(); fixture.detectChanges();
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
    button('Save')!.click(); flushMicrotasks(); fixture.detectChanges();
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
