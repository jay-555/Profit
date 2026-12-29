import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PermissionService } from '../../core/auth/permission.service';
import { CreditNote, ReturnView } from './credit-note';
import { billSearch } from './return-finder.component';
import { SalesReturnComponent, returnTotal } from './sales-return.component';

const view = (over: Partial<ReturnView> = {}): ReturnView => ({
  billId: 'b', billNumber: 'INV/000000121', issuedAt: '2026-12-29T10:00:00Z', totalMinor: 39400, roundingMinor: 25, refundableMinor: 39400, blocked: null, refundMethod: 'upi', returns: [],
  lines: [
    { billLineId: 'l1', orderItemId: 'i1', name: 'Paneer', quantity: 2, share: false, returned: 0, totalMinor: 26250, amounts: [13125, 26250] },
    { billLineId: 'l2', orderItemId: 'i2', name: 'Naan', quantity: 1, share: false, returned: 0, totalMinor: 13125, amounts: [13125] },
    { billLineId: 'l3', orderItemId: 'i3', name: 'Free water', quantity: 1, share: false, returned: 0, totalMinor: 0, amounts: [] },
  ], ...over });
const note: CreditNote = { id: 'n', creditNoteNumber: 'CN/INV/000001', createdAt: '2026-12-29T11:00:00Z', reasonCode: 'quality', note: null, refundMethod: 'upi',
  taxableMinor: 12500, taxMinor: 625, roundingMinor: 0, totalMinor: 13125, lines: [{ billLineId: 'l2', orderItemId: 'i2', name: 'Naan', quantity: 1, taxableMinor: 12500, totalMinor: 13125, taxComponents: [] }] };

describe('Sales return', () => {
  let fixture: ComponentFixture<SalesReturnComponent>, http: HttpTestingController, grants: string[];
  const root = () => fixture.nativeElement as HTMLElement;
  const el = <T extends HTMLElement = HTMLElement>(s: string) => root().querySelector<T>(s);
  const settle = async () => { await new Promise(r => setTimeout(r)); fixture.detectChanges(); };
  const type = (s: string, value: string) => { const i = el<HTMLInputElement>(s)!; i.value = value; i.dispatchEvent(new Event(i.tagName === 'SELECT' ? 'change' : 'input')); fixture.detectChanges(); };
  const go = () => el<HTMLButtonElement>('[data-action="return"]')!;
  const returns = () => http.expectOne(r => r.url.endsWith('/bills/b/returns'));

  async function open(v: ReturnView | { status: number; code: string }, heading = false) {
    fixture = TestBed.createComponent(SalesReturnComponent);
    fixture.componentRef.setInput('scope', { tenantId: 't', outletId: 'o' });
    fixture.componentRef.setInput('billId', 'b');
    fixture.componentRef.setInput('heading', heading);
    fixture.detectChanges();
    if ('code' in v) returns().flush({ code: v.code }, { status: v.status, statusText: 'x' });
    else { returns().flush(v); await settle(); http.expectOne(r => r.url.endsWith('/bills/b/receipt')).flush(null, { status: 503, statusText: 'x' }); }
    await settle();
  }
  async function fill() {
    root().querySelectorAll<HTMLInputElement>('.sr-lines input')[1].click(); fixture.detectChanges();
    type('[data-return-reason]', 'quality'); type('[data-approver]', 'EMP-1'); type('[data-approver-pin]', '246810');
  }
  beforeEach(() => {
    grants = ['billing:read', 'billing:checkout', 'payments:collect'];
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting(),
      { provide: PermissionService, useValue: { hasPermission: (p: string) => grants.includes(p) } }] });
    http = TestBed.inject(HttpTestingController);
  });
  afterEach(() => http.verify());

  it('gives the round-off back only when every paid dish comes back', () => {
    expect(returnTotal(view(), new Map([['l1', 1]]))).toBe(13125);
    expect(returnTotal(view(), new Map([['l1', 2]]))).toBe(26250);
    expect(returnTotal(view(), new Map([['l1', 2], ['l2', 1]]))).toBe(39400);
    expect(returnTotal(view(), new Map())).toBe(0);
  });

  it('sends the dishes, reason, way and approval, and says to refund UPI outside the app', async () => {
    await open(view());
    expect(go().disabled).toBeTrue();
    await fill();
    expect(el('[data-return-total]')!.textContent).toContain('131.25');
    expect(go().disabled).toBeFalse();
    go().click();
    const sent = returns();
    expect(sent.request.body).toEqual(jasmine.objectContaining({ lines: [{ billLineId: 'l2', quantity: 1 }], reasonCode: 'quality', note: null, refundMethod: 'upi',
      expectedTotalMinor: 13125, approverEmployeeId: 'EMP-1', approverPin: '246810' }));
    sent.flush(note); await settle();
    expect(el('[data-return-done]')!.textContent).toContain('CN/INV/000001');
    expect(el('[data-return-done]')!.textContent).toContain('does not send this money');
    expect(el('[data-action="return"]')).toBeNull();
  });

  it('asks for a note when the reason is Other, and refuses a refund above the money received', async () => {
    await open(view({ refundableMinor: 13000 }));
    await fill();
    expect(go().disabled).toBeTrue();
    expect(root().textContent).toContain('more than the money received');
    fixture.componentInstance.view.set(view()); type('[data-return-reason]', 'other');
    expect(go().disabled).toBeTrue();
    type('[data-return-note]', 'Spilled');
    expect(go().disabled).toBeFalse();
  });

  it('keeps the same return after a lost answer, also when the next PIN is wrong', async () => {
    await open(view());
    await fill(); go().click();
    const first = returns(), { approverPin: _, ...ask } = first.request.body as Record<string, unknown>;
    first.error(new ProgressEvent('error')); await settle();
    expect(root().textContent).toContain('It will not be refunded twice');
    expect(el<HTMLInputElement>('.sr-lines input')!.disabled).toBeTrue();
    type('[data-approver-pin]', '111111'); go().click();
    returns().flush({ code: 'approval_invalid' }, { status: 403, statusText: 'x' }); await settle();
    expect(el<HTMLInputElement>('.sr-lines input')!.disabled).toBeTrue();
    type('[data-approver-pin]', '246810'); go().click();
    const again = returns();
    expect(again.request.body).toEqual(jasmine.objectContaining(ask));
    again.flush(note); await settle();
    expect(el('[data-return-done]')).not.toBeNull();
  });

  it('loads the bill again when it changed, and keeps the reason it was refused', async () => {
    await open(view());
    await fill(); go().click();
    returns().flush({ code: 'return_changed' }, { status: 409, statusText: 'x' }); await settle();
    returns().flush(view({ blocked: 'return_nothing_left', returns: [note] })); await settle();
    http.expectOne(r => r.url.endsWith('/receipt')).flush(null, { status: 503, statusText: 'x' }); await settle();
    expect(el('[data-return-blocked]')!.textContent).toContain('already come back');
    expect(el('[data-credit-note]')!.textContent).toContain('1 × Naan');
  });

  it('stays away from the invoice page until the database update is in, but says so in its own window', async () => {
    await open({ status: 409, code: 'returns_unavailable' }, true);
    expect(root().textContent!.trim()).toBe('');
    await open({ status: 409, code: 'returns_unavailable' });
    expect(root().textContent).toContain('needs a database update');
  });

  it('shows past credit notes but no form to staff who cannot take payment', async () => {
    grants = ['billing:read'];
    await open(view({ returns: [note] }), true);
    expect(el('[data-credit-note]')).not.toBeNull();
    expect(el('[data-action="return"]')).toBeNull();
    await open(view(), true);
    expect(root().textContent!.trim()).toBe('');
  });

  it('reads what staff type as a mobile number or a bill number', () => {
    expect(billSearch(' ')).toBeNull();
    expect(billSearch('121')).toEqual({ name: 'number', value: '121' });
    expect(billSearch('inv/000000121')).toEqual({ name: 'number', value: 'INV/000000121' });
    expect(billSearch('98765 43210')?.name).toBe('phone');
  });
});
