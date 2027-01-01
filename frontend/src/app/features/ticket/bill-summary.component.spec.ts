import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { BillSummaryComponent } from './bill-summary.component';

describe('Total on the order screen', () => {
  const pause = (ms = 0) => new Promise(done => setTimeout(done, ms));

  async function open(lines = [{ menuItemId: 'i1', unitMinor: 12000, quantity: 1 }]) {
    TestBed.configureTestingModule({
      imports: [BillSummaryComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    const fixture = TestBed.createComponent(BillSummaryComponent);
    fixture.componentRef.setInput('tenantId', 't');
    fixture.componentRef.setInput('outletId', 'o');
    fixture.componentRef.setInput('beforeTaxMinor', 12000);
    fixture.componentRef.setInput('lines', lines);
    fixture.autoDetectChanges();
    const http = TestBed.inject(HttpTestingController);
    await pause(300);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => { await pause(); fixture.detectChanges(); };
    return { fixture, http, el, settle };
  }
  const quote = { subtotalMinor: 12000, taxMinor: 600, roundingMinor: 0, totalMinor: 12600 };

  it('asks the server for the total with tax', async () => {
    const { http, el, settle } = await open();
    const asked = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/billing/quote'));
    expect(asked.request.body).toEqual({ sessionId: null, lines: [{ menuItemId: 'i1', unitMinor: 12000, quantity: 1 }] });
    asked.flush(quote);
    await settle();
    expect(el.querySelector('.bs-total')?.textContent).toContain('126.00');
    expect(el.textContent).toContain('6.00');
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
