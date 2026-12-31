import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { AuthError, AuthRetryableFetchError, Session } from '@supabase/auth-js';
import { environment } from '../../../environments/environment';
import { supabaseAuth } from '../config/supabase.client';
import { TenantService } from '../tenant/tenant.service';
import { AuthService } from './auth.service';
import { lastEmployeeId } from './last-sign-in';
import { SharedDeviceService } from './shared-device.service';

describe('AuthService session', () => {
  let service: AuthService;
  let getSession: jasmine.Spy;
  let refreshSession: jasmine.Spy;
  const nowSeconds = () => Math.floor(Date.now() / 1000);

  function session(token: string, expiresIn = 3600): Session {
    return {
      access_token: token, refresh_token: 'refresh-' + token, token_type: 'bearer', expires_in: expiresIn,
      expires_at: nowSeconds() + expiresIn,
      user: { id: 'owner', aud: 'authenticated', created_at: '', app_metadata: {}, user_metadata: {} }
    };
  }

  async function signedInWith(current: Session): Promise<void> {
    getSession.and.resolveTo({ data: { session: current }, error: null });
    await service.initialize();
    getSession.calls.reset();
  }

  beforeEach(() => {
    localStorage.removeItem('profit.staff.session');
    localStorage.removeItem('profit.staff.last-employee');
    getSession = spyOn(supabaseAuth, 'getSession');
    refreshSession = spyOn(supabaseAuth, 'refreshSession');
    spyOn(supabaseAuth, 'onAuthStateChange');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(), provideHttpClientTesting(),
        { provide: TenantService, useValue: { clear: () => undefined } },
        { provide: Router, useValue: { navigateByUrl: async () => true } }
      ]
    });
    service = TestBed.inject(AuthService);
  });

  afterEach(() => {
    localStorage.removeItem('profit.staff.session');
    localStorage.removeItem('profit.staff.last-employee');
    localStorage.removeItem('profit.staff.pin-digits');
    localStorage.removeItem('profit.staff.device.EMP0123456789');
    localStorage.removeItem('profit.staff.devices');
  });

  it('reports a wrong email password for the activity log, without the password and without waiting', async () => {
    const typed = 'guess-123';
    const signIn = spyOn(supabaseAuth, 'signInWithPassword');
    const http = TestBed.inject(HttpTestingController);
    const refuse = (code: string) => signIn.and.resolveTo({ data: { user: null, session: null }, error: new AuthError('No', 400, code) } as never);

    refuse('invalid_credentials');
    const result = await service.login({ email: 'owner@example.invalid', password: typed });
    expect(result.error).toContain('Email or password is incorrect');
    const report = http.expectOne('/api/sign-ins/failed');
    expect(report.request.body).toEqual({ email: 'owner@example.invalid' });
    report.flush(null, { status: 500, statusText: 'Error' });

    // Not a wrong password.
    refuse('over_request_rate_limit');
    await service.login({ email: 'owner@example.invalid', password: typed });
    http.verify();
  });

  it('uses the current token while it is valid', async () => {
    await signedInWith(session('valid'));
    expect(await service.getAccessToken()).toBe('valid');
    expect(getSession).not.toHaveBeenCalled();
  });

  it('renews an expired token before using it', async () => {
    await signedInWith(session('expired', -7200));
    getSession.and.resolveTo({ data: { session: session('fresh') }, error: null });
    expect(await service.getAccessToken()).toBe('fresh');
    expect(await service.getAccessToken()).toBe('fresh');
    expect(getSession).toHaveBeenCalledTimes(1);
  });

  it('stays signed in when an expired token cannot be renewed offline', async () => {
    await signedInWith(session('expired', -7200));
    getSession.and.resolveTo({ data: { session: null }, error: new AuthRetryableFetchError('offline', 0) });
    expect(await service.getAccessToken()).toBe('expired');
    expect(service.isAuthenticated()).toBeTrue();
  });

  it('renews a refused token once and shares it with later requests', async () => {
    await signedInWith(session('refused'));
    refreshSession.and.resolveTo({ data: { session: session('fresh'), user: null }, error: null });
    expect(await service.renewAccessToken('refused')).toBe('fresh');
    expect(await service.renewAccessToken('refused')).toBe('fresh');
    expect(refreshSession).toHaveBeenCalledTimes(1);
  });

  it('uses the session another tab renewed first', async () => {
    await signedInWith(session('refused'));
    refreshSession.and.resolveTo({ data: { session: null, user: null }, error: new AuthError('already used', 400) });
    getSession.and.resolveTo({ data: { session: session('from-other-tab') }, error: null });
    expect(await service.renewAccessToken('refused')).toBe('from-other-tab');
  });

  it('reports an ended session, and throws when the sign-in service is unreachable', async () => {
    await signedInWith(session('refused'));
    refreshSession.and.resolveTo({ data: { session: null, user: null }, error: new AuthRetryableFetchError('offline', 0) });
    await expectAsync(service.renewAccessToken('refused')).toBeRejected();
    refreshSession.and.resolveTo({ data: { session: null, user: null }, error: new AuthError('revoked', 400) });
    getSession.and.resolveTo({ data: { session: null }, error: null });
    expect(await service.renewAccessToken('refused')).toBeNull();
  });

  it('signs out of this device only', async () => {
    const signOut = spyOn(supabaseAuth, 'signOut').and.resolveTo({ error: null });
    await signedInWith(session('valid'));
    await service.logout();
    expect(signOut).toHaveBeenCalledOnceWith({ scope: 'local' });
    expect(service.isAuthenticated()).toBeFalse();
  });

  it('keeps a PIN sign-in across tabs, and signs out when another tab does', async () => {
    getSession.and.resolveTo({ data: { session: null }, error: null });
    await service.initialize();
    service.signInAtTill({ token: 'pin_till', userId: 'staff', employeeId: 'W01' }, 'main');
    expect(localStorage.getItem('profit.staff.session')).toContain('pin_till');
    expect(service.tillOutletId()).toBe('main');
    localStorage.removeItem('profit.staff.session');
    window.dispatchEvent(new StorageEvent('storage', { key: 'profit.staff.session', newValue: null }));
    expect(service.isAuthenticated()).toBeFalse();
    expect(service.tillOutletId()).toBeNull();
  });

  it('remembers the employee ID after a PIN sign-in and never renews a PIN session', async () => {
    const pending = service.loginStaff('EMP0123456789', '482915', 'setup', '');
    TestBed.inject(HttpTestingController).expectOne(environment.apiBaseUrl + '/staff-pin/login')
      .flush({ token: 'pin_token', userId: 'staff', device: 'device' });
    expect((await pending).success).toBeTrue();
    expect(lastEmployeeId()).toBe('EMP0123456789');
    expect(await service.renewAccessToken('pin_token')).toBeNull();
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('does not remember who signed in on a shared computer', async () => {
    TestBed.inject(SharedDeviceService).set(true);
    const pending = service.loginStaff('W01', '4829', 'setup', '');
    TestBed.inject(HttpTestingController).expectOne(environment.apiBaseUrl + '/staff-pin/login')
      .flush({ token: 'pin_token', userId: 'staff', device: 'device' });
    await pending;
    expect(lastEmployeeId()).toBe('');
    expect(localStorage.getItem('profit.staff.pin-digits')).toBeNull();
    localStorage.removeItem('profit.staff.shared');
  });

  it('offers every pairing on this browser, because a code can change or repeat', async () => {
    localStorage.setItem('profit.staff.device.W01', 'own-device');
    localStorage.setItem('profit.staff.devices', JSON.stringify(['other-device']));
    const pending = service.loginStaff('W01', '482915', '', '');
    const request = TestBed.inject(HttpTestingController).expectOne(environment.apiBaseUrl + '/staff-pin/login');
    expect(request.request.body.device).toBe('own-device');
    expect(request.request.body.otherDevices).toContain('other-device');
    request.flush({ token: 'pin_token', userId: 'staff', device: 'other-device' });
    await pending;
    expect(localStorage.getItem('profit.staff.device.W01')).toBe('other-device');
    localStorage.removeItem('profit.staff.device.W01');
    localStorage.removeItem('profit.staff.devices');
  });

  it('forgets the employee ID after an email sign-in', async () => {
    localStorage.setItem('profit.staff.last-employee', 'EMP0123456789');
    spyOn(supabaseAuth, 'signInWithPassword').and.resolveTo(
      { data: { session: session('valid'), user: session('valid').user }, error: null });
    await service.login({ email: 'owner@example.invalid', password: '' });
    expect(lastEmployeeId()).toBe('');
  });

  it('signs a PIN account out everywhere, and stays signed in when that cannot be done', async () => {
    const http = TestBed.inject(HttpTestingController);
    getSession.and.resolveTo({ data: { session: null }, error: null });
    await service.initialize();
    service.signInAtTill({ token: 'pin_token', userId: 'u1', employeeId: 'W01' }, 'outlet');

    const failed = service.signOutEverywhere();
    http.expectOne('/api/staff-pin/sign-out-everywhere').flush({}, { status: 500, statusText: 'Error' });
    expect((await failed).success).toBeFalse();
    expect(service.isStaffSession()).toBeTrue();

    const done = service.signOutEverywhere();
    http.expectOne('/api/staff-pin/sign-out-everywhere').flush(null);
    expect((await done).success).toBeTrue();
    expect(service.isAuthenticated()).toBeFalse();
    http.verify();
  });

  it('tells the server to refuse an email account\'s old passes before ending every session', async () => {
    const http = TestBed.inject(HttpTestingController);
    const signOut = spyOn(supabaseAuth, 'signOut').and.resolveTo({ error: null });
    await signedInWith(session('owner-token', 3600));

    const done = service.signOutEverywhere();
    expect(signOut).not.toHaveBeenCalled();
    http.expectOne('/api/sign-ins/sign-out-everywhere').flush(null);
    expect((await done).success).toBeTrue();
    expect(signOut).toHaveBeenCalledWith({ scope: 'global' });
  });

  it('signs in with a passkey, and stays quiet when the device prompt is closed', async () => {
    const http = TestBed.inject(HttpTestingController);
    const passkey = spyOn(supabaseAuth, 'signInWithPasskey').and.resolveTo(
      { data: null, error: { name: 'NotAllowedError' } as never });

    expect(await service.loginWithPasskey()).toEqual({ success: false, error: '' });
    expect(service.isAuthenticated()).toBeFalse();

    passkey.and.resolveTo({ data: { session: session('passkey-token', 3600), user: null } as never, error: null });
    expect((await service.loginWithPasskey()).success).toBeTrue();
    expect(service.isAuthenticated()).toBeTrue();
    http.expectOne('/api/sign-ins').flush(null);
  });
});
