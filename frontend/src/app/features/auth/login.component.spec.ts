import { Location } from '@angular/common';
import { signal } from '@angular/core';
import { PasskeyService } from '../../core/auth/passkey.service';
import { SecondStepService } from '../../core/auth/second-step.service';
import { HttpErrorResponse } from '@angular/common/http';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { AuthService } from '../../core/auth/auth.service';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { restaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { LoginComponent } from './login.component';

describe('LoginComponent', () => {
  let fixture: ComponentFixture<LoginComponent>;
  let auth: jasmine.SpyObj<Pick<AuthService, 'login'|'loginStaff'>>;
  let admin: jasmine.SpyObj<Pick<AdminRestaurantsService, 'checkAccess'>>;
  let tenants: jasmine.SpyObj<Pick<TenantService, 'loadUserTenants' | 'activeTenantId' | 'activeTenant'>>;
  let setup: jasmine.SpyObj<Pick<RestaurantSetupService, 'get'>>;
  let secondStep: jasmine.SpyObj<Pick<SecondStepService, 'needsCode' | 'factorId'>>;

  let passkeys: jasmine.SpyObj<PasskeyService>;

  // Other tests sign staff in too, and this browser remembers what they used.
  const forgetSignIn = () => { for (const key of ['last-employee', 'pin-digits', 'shared']) localStorage.removeItem('profit.staff.' + key); };

  beforeEach(async () => {
    forgetSignIn();
    auth = jasmine.createSpyObj('AuthService', ['login','loginStaff']);
    admin = jasmine.createSpyObj('AdminRestaurantsService', ['checkAccess']);
    tenants = jasmine.createSpyObj('TenantService', ['loadUserTenants', 'activeTenantId', 'activeTenant']);
    setup = jasmine.createSpyObj('RestaurantSetupService', ['get']);
    passkeys = jasmine.createSpyObj('PasskeyService', ['available', 'offer'], { offering: signal<string | null>(null) });
    passkeys.available.and.resolveTo(false);
    passkeys.offer.and.resolveTo();
    secondStep = jasmine.createSpyObj('SecondStepService', ['needsCode', 'factorId']);
    secondStep.needsCode.and.resolveTo(false);
    secondStep.factorId.and.resolveTo('factor');
    setup.get.and.resolveTo(restaurantSetup({
      tradingName: 'Amber',
      outletName: 'Main',
      isComplete: true,
      setupCompletedAt: '2026-12-05T09:00:00Z'
    }));

    await TestBed.configureTestingModule({
      imports: [LoginComponent],
      providers: [
        provideRouter([]),
        { provide: AuthService, useValue: auth },
        { provide: AdminRestaurantsService, useValue: admin },
        { provide: SecondStepService, useValue: secondStep },
        { provide: PasskeyService, useValue: passkeys },
        { provide: TenantService, useValue: tenants },
        { provide: RestaurantSetupService, useValue: setup }
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(LoginComponent);
    fixture.detectChanges();
  });

  afterEach(forgetSignIn);

  it('opens on Staff PIN with the last employee ID used on this browser', async () => {
    expect(fixture.componentInstance.staff).toBeFalse();
    localStorage.setItem('profit.staff.last-employee', 'EMP0123456789');
    const returning = TestBed.createComponent(LoginComponent);
    returning.detectChanges();
    await returning.whenStable();
    const page: HTMLElement = returning.nativeElement;
    expect(page.querySelector<HTMLInputElement>('input[name=employee]')?.value).toBe('EMP0123456789');
    expect(page.querySelector<HTMLInputElement>('input[name=pin]')?.value).toBe('');
  });

  it('asks for a mobile number first and offers the employee ID', async () => {
    const page = fixture.componentInstance;
    page.switchMode(true);
    fixture.detectChanges();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector<HTMLInputElement>('input[name=mobile]')?.type).toBe('tel');
    expect(root.querySelector('input[name=employee]')).toBeNull();
    page.useId(true);
    fixture.detectChanges();
    expect(root.querySelector('input[name=employee]')).not.toBeNull();
    localStorage.setItem('profit.staff.last-employee', '98765 43210');
    const returning = TestBed.createComponent(LoginComponent);
    returning.detectChanges();
    await returning.whenStable();
    expect(returning.nativeElement.querySelector('input[name=mobile]').value).toBe('98765 43210');
  });

  it('pairs staff with a leading zero PIN and routes using the returned membership',async()=>{
    const router=TestBed.inject(Router);
    spyOn(router,'navigateByUrl').and.resolveTo(true);
    auth.loginStaff.and.resolveTo({success:true});
    tenants.loadUserTenants.and.resolveTo([{tenantId:'1',name:'Amber',slug:'amber',role:'kitchen_staff',
      permissions:[...ROLE_PERMISSIONS.kitchen_staff]}]);
    const page=fixture.componentInstance;
    page.switchMode(true);
    page.first=true;
    page.employeeId=' emp1234567890 ';
    page.code='abcdef0123456789';
    page.pin='0123';
    auth.loginStaff.and.rejectWith(new HttpErrorResponse({status:400,error:{detail:'Choose your own 4-digit PIN.',newPinDigits:4}}));
    await page.onSubmit();
    expect(auth.loginStaff).toHaveBeenCalledWith('EMP1234567890','0123','ABCDEF0123456789','');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Choose your own 4-digit PIN');
    expect(page.errorMessage()).toBeNull();
    page.newPin='0543';
    auth.loginStaff.and.resolveTo({success:true});
    await page.onSubmit();
    expect(auth.loginStaff).toHaveBeenCalledWith('EMP1234567890','0123','ABCDEF0123456789','0543');
    expect(auth.login).not.toHaveBeenCalled();
    expect(admin.checkAccess).not.toHaveBeenCalled();
    expect(router.navigateByUrl).toHaveBeenCalledWith('/kitchen');
    expect(page.pin+page.code+page.newPin).toBe('');
  });

  it('asks an account with an authenticator for its code, and signs out if none is given', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    const logout = jasmine.createSpy('logout').and.resolveTo();
    Object.assign(auth, { logout });
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(false);
    tenants.loadUserTenants.and.resolveTo([{ tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner',
      permissions: [...ROLE_PERMISSIONS.owner] }]);
    secondStep.needsCode.and.resolveTo(true);
    const page = fixture.componentInstance;

    await page.onSubmit();
    expect(page.codeNeeded()).toBeTrue();
    expect(router.navigateByUrl).not.toHaveBeenCalled();

    await page.codeClosed();
    expect(logout).toHaveBeenCalled();
    expect(router.navigateByUrl).not.toHaveBeenCalled();

    await page.onSubmit();
    secondStep.needsCode.and.resolveTo(false);
    await page.codeClosed();
    expect(router.navigateByUrl).toHaveBeenCalled();
  });

  it('offers passkey sign-in only where it is available, and offers setup only after a password', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    const loginWithPasskey = jasmine.createSpy('loginWithPasskey').and.resolveTo({ success: true });
    Object.assign(auth, { loginWithPasskey });
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(false);
    tenants.loadUserTenants.and.resolveTo([{ tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner',
      permissions: [...ROLE_PERMISSIONS.owner] }]);
    const button = (root: HTMLElement) => Array.from(root.querySelectorAll('button'))
      .find(b => b.textContent!.includes('fingerprint or face'));
    expect(button(fixture.nativeElement)).toBeUndefined();

    passkeys.available.and.resolveTo(true);
    const capable = TestBed.createComponent(LoginComponent);
    capable.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    capable.detectChanges();
    expect(button(capable.nativeElement)).toBeDefined();

    await capable.componentInstance.signInWithPasskey();
    expect(loginWithPasskey).toHaveBeenCalled();
    expect(router.navigateByUrl).toHaveBeenCalled();
    expect(passkeys.offer).not.toHaveBeenCalled();

    await capable.componentInstance.onSubmit();
    expect(passkeys.offer).toHaveBeenCalled();
  });

  it('keeps the recovery link, offers no open registration and lets users reveal and hide their password', () => {
    const page: HTMLElement = fixture.nativeElement;
    expect(page.querySelector('nav')).toBeNull();
    expect(page.querySelector('a[href="/forgot-password"]')).not.toBeNull();
    expect(page.querySelector('a[href="/register"]')).toBeNull();
    expect(page.textContent).toContain('Ask your owner to add you');
    const password = page.querySelector<HTMLInputElement>('#sign-in-password')!;
    const toggle = page.querySelector<HTMLButtonElement>('button[aria-controls="sign-in-password"]')!;
    expect(password.type).toBe('password');
    toggle.click();
    fixture.detectChanges();
    expect(password.type).toBe('text');
    expect(toggle.getAttribute('aria-label')).toBe('Hide password');
    toggle.click();
    fixture.detectChanges();
    expect(password.type).toBe('password');
    expect(auth.login).not.toHaveBeenCalled();
  });

  it('ignores another submit while sign-in is pending', async () => {
    auth.login.and.resolveTo({ success: false });
    const pending = fixture.componentInstance.onSubmit();
    await fixture.componentInstance.onSubmit();
    await pending;
    expect(auth.login).toHaveBeenCalledTimes(1);
  });

  it('shows the sign-in error and does not open the desk', async () => {
    auth.login.and.resolveTo({ success: false, error: 'Invalid login credentials' });
    fixture.componentInstance.email = 'owner@restaurant.com';
    fixture.componentInstance.password = 'wrong-password';

    await fixture.componentInstance.onSubmit();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Invalid login credentials');
    expect(admin.checkAccess).not.toHaveBeenCalled();
  });

  it('sends a platform admin to the fleet overview', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(true);
    fixture.componentInstance.email = 'platform@hospitalityos.in';
    fixture.componentInstance.password = 'secret1';

    await fixture.componentInstance.onSubmit();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/super-admin');
    expect(tenants.loadUserTenants).not.toHaveBeenCalled();
  });

  it('sends a single-restaurant user to the workspace', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(false);
    tenants.loadUserTenants.and.resolveTo([{ tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] }]);
    tenants.activeTenantId.and.returnValue('1');
    tenants.activeTenant.and.returnValue({ tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] });
    fixture.componentInstance.email = 'owner@restaurant.com';
    fixture.componentInstance.password = 'secret1';

    await fixture.componentInstance.onSubmit();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('sends an owner who has not finished restaurant details to the desk', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(false);
    tenants.loadUserTenants.and.resolveTo([{ tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] }]);
    tenants.activeTenant.and.returnValue({ tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] });
    setup.get.and.resolveTo(restaurantSetup({
      tradingName: 'Amber',
      city: '',
      outletName: '',
      isComplete: false,
      setupCompletedAt: null
    }));
    fixture.componentInstance.email = 'owner@restaurant.com';
    fixture.componentInstance.password = 'secret1';

    await fixture.componentInstance.onSubmit();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/');
  });

  it('sends a user with several restaurants to tenant selection', async () => {
    const router = TestBed.inject(Router);
    spyOn(router, 'navigateByUrl').and.resolveTo(true);
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(false);
    tenants.loadUserTenants.and.resolveTo([
      { tenantId: '1', name: 'Amber', slug: 'amber', role: 'owner', permissions: [...ROLE_PERMISSIONS.owner] },
      { tenantId: '2', name: 'Bazaar', slug: 'bazaar', role: 'admin' }
    ]);
    tenants.activeTenantId.and.returnValue(null);
    fixture.componentInstance.email = 'owner@restaurant.com';
    fixture.componentInstance.password = 'secret1';

    await fixture.componentInstance.onSubmit();

    expect(router.navigateByUrl).toHaveBeenCalledWith('/select-tenant');
  });

  it('shows a friendly message when the workspace cannot be reached', async () => {
    auth.login.and.resolveTo({ success: true });
    admin.checkAccess.and.resolveTo(false);
    tenants.loadUserTenants.and.rejectWith(new HttpErrorResponse({ status: 0 }));
    fixture.componentInstance.email = 'owner@restaurant.com';
    fixture.componentInstance.password = 'secret1';

    await fixture.componentInstance.onSubmit();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('Unable to reach the server');
  });

  it('asks only for the PIN after a setup code was scanned, and drops the code once used', async () => {
    const page = await TestBed.inject(Router).navigateByUrl('/#setup=ABCD1234&as=%2B919876543210').then(() => TestBed.createComponent(LoginComponent));
    auth.loginStaff.and.resolveTo({ success: true });
    tenants.loadUserTenants.and.resolveTo([]);
    page.detectChanges();
    await page.whenStable();
    page.detectChanges();
    const el = page.nativeElement as HTMLElement;
    expect(el.textContent).toContain('Setting up this device for +919876543210');
    expect(el.querySelector('input[name=mobile]')).toBeNull();
    expect(el.querySelector('input[name=code]')).toBeNull();
    const replaced = spyOn(TestBed.inject(Location), 'replaceState');
    page.componentInstance.pin = '7391';
    await page.componentInstance.onSubmit();
    expect(auth.loginStaff).toHaveBeenCalledOnceWith('+919876543210', '7391', 'ABCD1234', '');
    expect(replaced).toHaveBeenCalledWith('/login');
  });

  it('lets someone type the scanned details instead', async () => {
    await TestBed.inject(Router).navigateByUrl('/#setup=ABCD1234&as=W04');
    const page = TestBed.createComponent(LoginComponent);
    page.detectChanges();
    page.componentInstance.typeInstead();
    page.detectChanges();
    await page.whenStable();
    expect((page.nativeElement.querySelector('input[name=employee]') as HTMLInputElement).value).toBe('W04');
    expect((page.nativeElement.querySelector('input[name=code]') as HTMLInputElement).value).toBe('ABCD1234');
  });

  it('goes straight to choosing a PIN when no temporary one was given', async () => {
    await TestBed.inject(Router).navigateByUrl('/#setup=ABCD1234&as=W04&choose=4');
    const page = TestBed.createComponent(LoginComponent);
    page.detectChanges();
    await page.whenStable();
    page.detectChanges();
    const field = () => (page.nativeElement as HTMLElement).querySelector('input[name=newPin]');
    expect((page.nativeElement as HTMLElement).querySelector('input[name=pin]')).toBeNull();
    page.componentInstance.newPin = '4829';
    auth.loginStaff.and.rejectWith(new HttpErrorResponse({ status: 400, error: { detail: 'Check your setup code.' } }));
    await page.componentInstance.onSubmit();
    page.detectChanges();
    expect(auth.loginStaff).toHaveBeenCalledOnceWith('W04', '', 'ABCD1234', '4829');
    expect(page.componentInstance.errorMessage()).toContain('Check your setup code');
    expect(field()).not.toBeNull();
  });

  it('says what is missing instead of leaving a dead button', () => {
    const page = fixture.componentInstance;
    page.submit();
    expect(page.errorMessage()).toBe('Enter your work email.');
    page.switchMode(true);
    fixture.detectChanges();
    const button = fixture.nativeElement.querySelector('button[type=submit]') as HTMLButtonElement;
    expect(button.disabled).toBeFalse();
    button.click();
    expect(page.errorMessage()).toBe('Enter your mobile number.');
    page.employeeId = '9876';
    page.submit();
    expect(page.errorMessage()).toContain('10 digits');
    page.employeeId = '98765 43210';
    page.pin = '482';
    page.submit();
    expect(page.errorMessage()).toBe('Enter all the digits of your PIN.');
    page.setUp(true);
    page.submit();
    expect(page.errorMessage()).toBe('Enter the setup code you were given.');
    expect(auth.loginStaff).not.toHaveBeenCalled();
  });

  it('sends the setup code first and then asks for the PIN the server wants', async () => {
    const page = fixture.componentInstance;
    page.switchMode(true);
    page.setUp(true);
    page.employeeId = '98765 43210';
    page.code = 'abcd1234';
    auth.loginStaff.and.rejectWith(new HttpErrorResponse({ status: 400, error: { detail: 'Enter your PIN.', pinNeeded: 'usual' } }));
    await page.onSubmit();
    fixture.detectChanges();
    expect(page.errorMessage()).toBeNull();
    expect(fixture.nativeElement.querySelector('app-pin-pad')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('input[name=code]')).toBeNull();
    auth.loginStaff.and.resolveTo({ success: false, error: 'stop here' });
    page.pin = '4829';
    page.submit();
    expect(auth.loginStaff).toHaveBeenCalledWith('98765 43210', '4829', 'ABCD1234', '');
  });

  it('signs a returning person in on their last digit', async () => {
    localStorage.setItem('profit.staff.last-employee', '98765 43210');
    localStorage.setItem('profit.staff.pin-digits', '4');
    const returning = TestBed.createComponent(LoginComponent);
    returning.detectChanges();
    await returning.whenStable();
    returning.detectChanges();
    auth.loginStaff.and.rejectWith(new HttpErrorResponse({ status: 400, error: { detail: 'Wrong PIN. 4 tries left.' } }));
    const box = returning.nativeElement.querySelector('app-pin-pad input') as HTMLInputElement;
    for (const key of '4829') {
      box.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
      returning.detectChanges();
    }
    expect(auth.loginStaff).toHaveBeenCalledOnceWith('98765 43210', '4829', '', '');
    await new Promise(resolve => setTimeout(resolve));
    expect(returning.componentInstance.pin).toBe('');
    expect(returning.componentInstance.knownDigits()).toBeNull();
  });
});
