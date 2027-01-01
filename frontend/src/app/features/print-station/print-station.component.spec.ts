import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { PRINT_POLL_MS, PrintStationComponent, SLIP_PRINTER, SlipPrinter } from './print-station.component';
import { PrintSlip } from './slip';

const slip = (id: string, extra: Partial<PrintSlip> = {}): PrintSlip => ({
  jobId: id, kind: 'kot', attempt: 1, ticketId: 't-' + id, kotNumber: 1, stationName: 'Tandoor', tables: 'T4',
  createdAt: '2026-12-20T10:05:00Z', lines: [{ quantity: 2, name: 'Butter Naan', variant: null, notes: null, modifiers: [] }], ...extra,
});

describe('Print station', () => {
  let fixture: ComponentFixture<PrintStationComponent>;
  let http: HttpTestingController;
  let printed: string[];
  let outcome: 'printed' | 'failed';

  beforeEach(() => {
    localStorage.clear();
    printed = []; outcome = 'printed';
    const printer: SlipPrinter = async html => { printed.push(html); return outcome; };
    TestBed.configureTestingModule({
      imports: [PrintStationComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: PRINT_POLL_MS, useValue: 0 }, { provide: SLIP_PRINTER, useValue: printer },
        { provide: PermissionService, useValue: { hasPermission: (p: string) => p === 'kot:read' } },
        { provide: TenantService, useValue: { activeTenantId: () => 't' } },
        { provide: OutletSelectionService, useValue: { selected: () => ({ id: 'o', tenantId: 't', isActive: true }) } },
        { provide: AuthService, useValue: { user: () => ({ id: 'u' }) } }],
    });
    http = TestBed.inject(HttpTestingController);
    fixture = TestBed.createComponent(PrintStationComponent);
    fixture.detectChanges();
  });
  afterEach(() => localStorage.clear());

  const queue = () => http.expectOne(r => r.method === 'GET' && r.url.endsWith('/kot/print-queue'));
  const report = (id: string) => http.expectOne(r => r.method === 'POST' && r.url.endsWith(`/kot/print-jobs/${id}/retry`));
  const settle = () => new Promise(r => setTimeout(r, 0));
  const text = () => (fixture.nativeElement as HTMLElement).textContent ?? '';

  it('does not overlap queue reads while the printer is waiting for a slow response', async () => {
    const view = fixture.componentInstance;
    const first = view.tick();
    const pending = queue();
    await view.tick();
    http.expectNone(r => r.url.endsWith('/kot/print-queue'));
    pending.flush([]);
    await first;
    const next = view.tick();
    queue().flush([]);
    await next;
    expect(printed).toEqual([]);
  });

  it('prints each waiting slip in order and reports it printed', async () => {
    const run = fixture.componentInstance.tick();
    queue().flush([slip('a'), slip('b', { kotNumber: 2 })]);
    await settle(); report('a').flush({}); await settle(); report('b').flush({});
    await run;
    expect(printed.length).toBe(2);
    expect(printed[0]).toContain('KOT #1');
    expect(printed[1]).toContain('KOT #2');
    expect(fixture.componentInstance.waiting()).toEqual([]);
    fixture.detectChanges();
    expect(text()).toContain('Printed: KOT #2');
  });

  it('reports a failed print and offers to print it again', async () => {
    outcome = 'failed';
    const run = fixture.componentInstance.tick();
    queue().flush([slip('a')]);
    await settle();
    const req = report('a');
    expect(req.request.body).toEqual({ outcome: 'failed' });
    req.flush({});
    await run;
    expect(fixture.componentInstance.failed().map(s => s.jobId)).toEqual(['a']);
    fixture.detectChanges();
    expect(text()).toContain('Did not print');
    outcome = 'printed';
    const again = fixture.componentInstance.printAgain(slip('a'));
    await settle();
    const retry = report('a');
    expect(retry.request.body).toEqual({ outcome: 'printed' });
    retry.flush({});
    await again;
    expect(fixture.componentInstance.failed()).toEqual([]);
  });

  it('never prints the same slip twice when the report back is lost', async () => {
    const first = fixture.componentInstance.tick();
    queue().flush([slip('a')]);
    await settle();
    report('a').flush('x', { status: 0, statusText: 'offline' });
    await first;
    expect(printed.length).toBe(1);
    expect(fixture.componentInstance.error()).toContain('will not print twice');
    const second = fixture.componentInstance.tick();
    queue().flush([slip('a')]);
    await settle();
    report('a').flush({});
    await second;
    expect(printed.length).toBe(1);
    expect(fixture.componentInstance.waiting()).toEqual([]);
  });

  it('holds slips back when automatic printing is off, and prints them on request', async () => {
    fixture.componentInstance.setAuto(false);
    http.match(() => true).forEach(r => r.flush([]));
    const check = fixture.componentInstance.tick();
    queue().flush([slip('a')]);
    await check;
    expect(printed.length).toBe(0);
    expect(fixture.componentInstance.waiting().length).toBe(1);
    const all = fixture.componentInstance.printAll();
    await settle(); report('a').flush({});
    await all;
    expect(printed.length).toBe(1);
  });

  it('explains when the server cannot be reached and keeps nothing lost', async () => {
    const run = fixture.componentInstance.tick();
    queue().flush('x', { status: 0, statusText: 'offline' });
    await run;
    expect(fixture.componentInstance.error()).toContain('Cannot reach the server');
    expect(printed.length).toBe(0);
  });
});
