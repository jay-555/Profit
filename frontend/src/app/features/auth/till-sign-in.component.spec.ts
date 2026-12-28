import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { TILL_KEY, TILL_RESUME_KEY, TillService } from '../../core/auth/till.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { environment } from '../../../environments/environment';
import { TillSignInComponent } from './till-sign-in.component';

describe('Till sign-in', () => {
  const base = environment.apiBaseUrl + '/tills';
  const screen = { id: 't1', name: 'Front desk', outletId: 'main', outletName: 'Main hall', restaurantName: 'Amber House', idleMinutes: 5,
    staff: [{ memberId: 'm1', name: 'Asha', firstSignIn: false, hasPin: true, pinDigits: 6, newPinDigits: null }] };
  let auth: { signInAtTill: jasmine.Spy };
  let router: { navigateByUrl: jasmine.Spy };

  const settle = () => new Promise(resolve => setTimeout(resolve));
  afterEach(() => localStorage.removeItem(TILL_KEY));

  async function render() {
    localStorage.setItem(TILL_KEY, JSON.stringify({ id: 't1', token: 'till_token', outletId: 'main', name: 'Front desk', idleMinutes: 5 }));
    auth = { signInAtTill: jasmine.createSpy('signInAtTill') };
    router = { navigateByUrl: jasmine.createSpy('navigate').and.resolveTo(true) };
    TestBed.configureTestingModule({
      imports: [TillSignInComponent],
      providers: [provideHttpClient(), provideHttpClientTesting(),
        { provide: AuthService, useValue: auth }, { provide: Router, useValue: router },
        { provide: TenantService, useValue: { loadUserTenants: () => Promise.resolve([{ role: 'waiter', permissions: [] }]), activeTenant: () => null } }]
    });
    const fixture = TestBed.createComponent(TillSignInComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    const request = http.expectOne(base + '/current');
    expect(request.request.headers.get('X-Till-Token')).toBe('till_token');
    return { fixture, component: fixture.componentInstance, http, request };
  }

  it('shows the outlet’s names and signs in on the sixth digit', async () => {
    const { fixture, component, http, request } = await render();
    request.flush(screen);
    await settle();
    fixture.detectChanges();
    const name = [...fixture.nativeElement.querySelectorAll('.names button')] as HTMLButtonElement[];
    expect(name.map(button => button.textContent?.trim())).toEqual(['Asha']);
    name[0].click();
    component.typed('48291');
    http.expectNone(base + '/sign-in');
    component.typed('482915');
    const signIn = http.expectOne(base + '/sign-in');
    expect(signIn.request.body).toEqual({ memberId: 'm1', pin: '482915', setupCode: null, newPin: null });
    signIn.flush({ userId: 'u1', token: 'pin_x', employeeId: 'W01' });
    await settle();
    expect(auth.signInAtTill).toHaveBeenCalledWith({ userId: 'u1', token: 'pin_x', employeeId: 'W01' }, 'main');
    expect(router.navigateByUrl).toHaveBeenCalled();
  });

  it('signs a waiter in on the fourth digit', async () => {
    const { component, http, request } = await render();
    const waiter = { ...screen.staff[0], pinDigits: 4 };
    request.flush({ ...screen, staff: [waiter] });
    await settle();
    component.choose(waiter);
    component.typed('482');
    http.expectNone(base + '/sign-in');
    component.typed('4829');
    expect(http.expectOne(base + '/sign-in').request.body.pin).toBe('4829');
  });

  it('asks a new person only for their setup code and a PIN of their own', async () => {
    const { fixture, component, http, request } = await render();
    const newcomer = { ...screen.staff[0], firstSignIn: true, hasPin: false, pinDigits: 4, newPinDigits: 4 };
    request.flush({ ...screen, staff: [newcomer] });
    await settle();
    fixture.detectChanges();
    fixture.nativeElement.querySelector('.names button').click();
    fixture.detectChanges();
    expect([...fixture.nativeElement.querySelectorAll('input')].map((i: HTMLInputElement) => i.name)).toEqual(['setupCode', 'newPin']);
    component.newPin = '4829';
    void component.signIn();
    http.expectNone(base + '/sign-in');
    expect(component.error()).toContain('setup code');
    component.setupCode = 'abcd1234';
    component.newPin = '4829';
    void component.signIn();
    expect(http.expectOne(base + '/sign-in').request.body).toEqual({ memberId: 'm1', pin: null, setupCode: 'ABCD1234', newPin: '4829' });
  });

  it('asks someone whose role now needs a longer PIN to choose one', async () => {
    const { fixture, component, http, request } = await render();
    const promoted = { ...screen.staff[0], pinDigits: 4, newPinDigits: 6 };
    request.flush({ ...screen, staff: [promoted] });
    await settle();
    component.choose(promoted);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input[name=setupCode]')).toBeNull();
    component.typed('4829');
    http.expectNone(base + '/sign-in');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Choose your own 6-digit PIN');
    component.newPin = '739201';
    void component.signIn();
    expect(http.expectOne(base + '/sign-in').request.body).toEqual({ memberId: 'm1', pin: '4829', setupCode: null, newPin: '739201' });
  });

  it('returns to the order that was open when the till locked', async () => {
    localStorage.setItem(TILL_RESUME_KEY, '/ticket/session/s1?outlet=main');
    const { component, http, request } = await render();
    request.flush(screen);
    await settle();
    component.choose(screen.staff[0]);
    component.typed('482915');
    http.expectOne(base + '/sign-in').flush({ userId: 'u1', token: 'pin_x', employeeId: 'W01' });
    await settle();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/ticket/session/s1?outlet=main');
    expect(localStorage.getItem(TILL_RESUME_KEY)).toBeNull();
  });

  it('forgets a removed till and offers the ordinary sign-in', async () => {
    const { fixture, component, request } = await render();
    const other = jasmine.createSpy('otherWay');
    component.otherWay.subscribe(other);
    request.flush({ detail: 'This till was removed.' }, { status: 410, statusText: 'Gone' });
    await settle();
    expect(TestBed.inject(TillService).till()).toBeNull();
    expect(other).toHaveBeenCalled();
  });

  it('keeps the till when shared tills are switched off', async () => {
    const { request } = await render();
    request.flush({ detail: 'Shared tills are switched off.' }, { status: 404, statusText: 'Not Found' });
    await settle();
    expect(TestBed.inject(TillService).till()?.id).toBe('t1');
  });
});
