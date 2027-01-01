import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { KotReprintComponent } from './kot-reprint.component';

describe('Kitchen ticket reprint', () => {
  let fixture: ComponentFixture<KotReprintComponent>;
  let http: HttpTestingController;
  const ticketId = '00000000-1234-4321-8000-000000000001';
  const job = (status: string, attempt = 1) => ({
    id: 'job-1', ticketId, status, attempt, operationId: 'op-1'
  });

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [KotReprintComponent],
      providers: [provideHttpClient(), provideHttpClientTesting()]
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(KotReprintComponent);
    fixture.componentRef.setInput('ticketId', ticketId);
    fixture.componentRef.setInput('tenantId', 'brand');
    fixture.componentRef.setInput('outletId', 'east');
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';
  const button = (label: string) =>
    [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')]
      .find(el => el.textContent?.trim() === label);
  const settle = () => new Promise(resolve => setTimeout(resolve, 0));

  it('shows reprint and hides the simulate printer failure control', () => {
    expect(button('Reprint ticket')).toBeTruthy();
    expect(text()).not.toContain('Simulate printer failure');
    expect(button('Retry failed print')).toBeUndefined();
  });

  it('reprints the same ticket as a printed job', async () => {
    const run = fixture.componentInstance.print(false);
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith(`/kot/tickets/${ticketId}/print`));
    expect(req.request.body.outcome).toBe('printed');
    expect(req.request.headers.get('X-Tenant-Id')).toBe('brand');
    expect(req.request.headers.get('X-Outlet-Id')).toBe('east');
    req.flush(job('printed'));
    await run;
    fixture.detectChanges();
    expect(text()).toContain('Printed');
    expect(button('Retry failed print')).toBeUndefined();
  });

  it('retries a real failed print job without offering a simulated failure', async () => {
    fixture.componentInstance.job.set(job('failed'));
    fixture.detectChanges();
    expect(text()).toContain('Printer failed. Retry this same ticket.');
    expect(button('Retry failed print')).toBeTruthy();
    expect(text()).not.toContain('Simulate printer failure');

    const run = fixture.componentInstance.print(true);
    const req = http.expectOne(r => r.method === 'POST' && r.url.endsWith('/kot/print-jobs/job-1/retry'));
    expect(req.request.body).toEqual({ outcome: 'printed' });
    req.flush(job('printed', 2));
    await run;
    await settle();
    fixture.detectChanges();
    expect(text()).toContain('Printed');
    expect(button('Retry failed print')).toBeUndefined();
  });
});
