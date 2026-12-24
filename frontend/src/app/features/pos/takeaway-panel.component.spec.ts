import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { of, throwError } from 'rxjs';
import { LiveTablesService } from '../../core/tenant/live-tables.service';
import { TakeawayPanelComponent } from './takeaway-panel.component';

describe('TakeawayPanelComponent', () => {
  const scope = { tenantId: 'tenant', outletId: 'outlet' };
  const key = 'hos_takeaway_open_v1:user:tenant:outlet';
  const session = '50000000-0000-0000-0000-000000000002';
  const token = { sessionId: session, tokenNumber: 7, serviceDate: '2026-12-20', openedAt: '2026-12-20T10:00:00Z', customerName: null };
  let api: jasmine.SpyObj<LiveTablesService>;
  beforeEach(() => {
    sessionStorage.removeItem(key);
    api = jasmine.createSpyObj('LiveTablesService', ['readTakeaways', 'openTakeaway', 'closeTakeaway']);
    TestBed.configureTestingModule({ imports: [TakeawayPanelComponent], providers: [provideRouter([]), { provide: LiveTablesService, useValue: api }] });
  });
  afterEach(() => sessionStorage.removeItem(key));
  function mount() {
    const f = TestBed.createComponent(TakeawayPanelComponent);
    f.componentRef.setInput('scope', scope); f.componentRef.setInput('userId', 'user'); f.componentRef.setInput('canOpen', true);
    f.detectChanges(); return f;
  }
  it('explains when takeaway is switched off or needs the database update', fakeAsync(() => {
    api.readTakeaways.and.returnValue(throwError(() => new HttpErrorResponse({ status: 404 })));
    let f = mount(); tick(); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('not switched on');
    f.destroy();
    api.readTakeaways.and.returnValue(throwError(() => new HttpErrorResponse({ status: 503 })));
    f = mount(); tick(); f.detectChanges();
    expect(f.nativeElement.textContent).toContain('needs a database update');
    f.destroy();
  }));
  it('lists open tokens in order', fakeAsync(() => {
    api.readTakeaways.and.returnValue(of([{ ...token, tokenNumber: 9, sessionId: '50000000-0000-0000-0000-000000000009' }, token]));
    const f = mount(); tick(); f.detectChanges();
    const labels = [...f.nativeElement.querySelectorAll('.token-open')].map((a: Element) => a.getAttribute('aria-label'));
    expect(labels).toEqual(['Open token 7', 'Open token 9']);
    f.destroy();
  }));
  it('retries a lost opening with the same operation id, then opens the order', fakeAsync(() => {
    api.readTakeaways.and.returnValue(of([]));
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    api.openTakeaway.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    const f = mount(); tick();
    void f.componentInstance.open(); tick(); f.detectChanges();
    const first = api.openTakeaway.calls.mostRecent().args[1];
    expect(sessionStorage.getItem(key)).toBe(first);
    expect(f.nativeElement.textContent).toContain('Retry new takeaway');
    api.openTakeaway.and.returnValue(of(token));
    void f.componentInstance.open(); tick();
    expect(api.openTakeaway.calls.mostRecent().args[1]).toBe(first);
    expect(sessionStorage.getItem(key)).toBeNull();
    expect(navigate).toHaveBeenCalledWith(['/ticket/session', session], { queryParams: { outlet: 'outlet' } });
    f.destroy();
  }));
});
