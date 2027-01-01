import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { AuthService } from '../../core/auth/auth.service';
import { TILL_KEY, TillService } from '../../core/auth/till.service';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { environment } from '../../../environments/environment';
import { TillsComponent } from './tills.component';

describe('Tills', () => {
  const url = environment.apiBaseUrl + '/tills';
  afterEach(() => localStorage.removeItem(TILL_KEY));

  async function render(confirmed: boolean) {
    const logout = jasmine.createSpy('logout').and.resolveTo(undefined);
    TestBed.configureTestingModule({
      imports: [TillsComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: { logout } },
        { provide: ConfirmService, useValue: { ask: () => Promise.resolve(confirmed) } },
        { provide: TenantMembersService, useValue: { availableOutlets: () => Promise.resolve([{ id: 'main', name: 'Main hall' }]) } }]
    });
    const fixture = TestBed.createComponent(TillsComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    await Promise.resolve();
    http.expectOne(url).flush([]);
    await fixture.whenStable();
    Object.assign(fixture.componentInstance, { outletId: 'main', name: ' Front desk ', idleMinutes: 5 });
    return { component: fixture.componentInstance, http, logout };
  }

  it('remembers the till on this computer and signs the owner out', async () => {
    const { component, http, logout } = await render(true);
    const pending = component.setUp();
    await Promise.resolve();
    const request = http.expectOne(url);
    expect(request.request.body).toEqual({ name: 'Front desk', idleMinutes: 5, outletId: 'main' });
    request.flush({ id: 't1', token: 'till_token' });
    await pending;
    expect(TestBed.inject(TillService).till()).toEqual({ id: 't1', token: 'till_token', name: 'Front desk', idleMinutes: 5, outletId: 'main' });
    expect(logout).toHaveBeenCalled();
  });

  it('does nothing when the person cancels', async () => {
    const { component, http, logout } = await render(false);
    await component.setUp();
    http.expectNone(url);
    expect(logout).not.toHaveBeenCalled();
  });
});
