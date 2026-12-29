import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BillRulesService } from '../../core/tenant/bill-rules.service';
import { BillSummaryComponent } from './bill-summary.component';

describe('Billing section on the order screen', () => {
  const pause = (ms = 0) => new Promise(done => setTimeout(done, ms));

  async function open(lines = [{ menuItemId: 'i1', unitMinor: 12000, quantity: 1 }], prefs: object = {}) {
    TestBed.configureTestingModule({
      imports: [BillSummaryComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(), { provide: BillRulesService, useValue: { get: async () => ({ duesEnabled: true }) } }],
    });
    const fixture = TestBed.createComponent(BillSummaryComponent);
    fixture.componentRef.setInput('tenantId', 't');
    fixture.componentRef.setInput('outletId', 'o');
    fixture.componentRef.setInput('beforeTaxMinor', 12000);
    fixture.componentRef.setInput('lines', lines);
    fixture.autoDetectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne(r => r.url.endsWith('/payment-preferences/collection')).flush({ cash: true, upi: true, debitCard: false, creditCard: false, ...prefs });
    await pause(300);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => { await pause(); fixture.detectChanges(); };
    return { fixture, http, el, settle, component: fixture.componentInstance };
  }
  const quote = { subtotalMinor: 12000, taxMinor: 600, roundingMinor: 0, totalMinor: 12600 };

  it('asks the server for the total with tax and works out the change from it', async () => {
    const { http, el, settle, component } = await open();
    const asked = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/billing/quote'));
    expect(asked.request.body).toEqual({ sessionId: null, lines: [{ menuItemId: 'i1', unitMinor: 12000, quantity: 1 }] });
    asked.flush(quote);
    await settle();
    expect(el.querySelector('.bs-total')?.textContent).toContain('126.00');
    expect(el.textContent).toContain('6.00');
    component.receive('200');
    await settle();
    expect(el.querySelector('.bs-change')?.textContent).toContain('Return');
    expect(el.querySelector('.bs-change')?.textContent).toContain('74.00');
    component.receive('100');
    await settle();
    expect(el.querySelector('.bs-change')?.textContent).toContain('Short by');
  });

  it('offers the outlet payment types and keeps the one picked', async () => {
    const { el, settle, component } = await open();
    await settle();
    const names = () => Array.from(el.querySelectorAll('.bs-methods label')).map(l => l.textContent?.trim());
    expect(names()).toEqual(['Cash', 'UPI', 'Due']);
    el.querySelectorAll<HTMLInputElement>('.bs-methods input')[1].click();
    await settle();
    expect(component.choice().method).toBe('upi');
    expect(el.querySelector('.bs-cash')).toBeNull();
  });

  it('adds a tip on top and asks what an Other payment is', async () => {
    const { http, el, settle, component } = await open(undefined, { other: true });
    http.expectOne(r => r.url.endsWith('/billing/quote')).flush(quote);
    await settle();
    expect(Array.from(el.querySelectorAll('.bs-methods label')).map(l => l.textContent?.trim())).toEqual(['Cash', 'UPI', 'Other', 'Due']);
    component.receive('200'); component.tipTyped('20');
    await settle();
    expect(el.querySelector('.bs-change')?.textContent).toContain('54.00');
    component.pick('other');
    await settle();
    expect(el.querySelector('.bs-note')?.textContent).toContain('What is it?');
    expect(el.querySelector('.bs-change')?.textContent).toContain('146.00');
    component.describe('Paytm wallet');
    expect(component.choice()).toEqual({ method: 'other', received: '200', tip: '20', note: 'Paytm wallet' });
    component.pick('due');
    await settle();
    expect(el.querySelector('.bs-tip')).toBeNull();
    expect(el.querySelector('.bs-change')).toBeNull();
  });

  it('says the total is before tax when the server cannot answer, and never keeps an old total', async () => {
    const { fixture, http, el, settle } = await open();
    http.expectOne(r => r.url.endsWith('/billing/quote')).flush(quote);
    await settle();
    fixture.componentRef.setInput('beforeTaxMinor', 24000);
    fixture.componentRef.setInput('lines', [{ menuItemId: 'i1', unitMinor: 12000, quantity: 2 }]);
    await settle();
    expect(el.querySelector('.bs-total')?.textContent).toContain('240.00');
    await pause(300);
    http.expectOne(r => r.url.endsWith('/billing/quote')).flush('no', { status: 503, statusText: 'Unavailable' });
    await settle();
    expect(el.textContent).toContain('Before tax');
    expect(el.querySelector('.bs-total')?.textContent).toContain('240.00');
  });
});
