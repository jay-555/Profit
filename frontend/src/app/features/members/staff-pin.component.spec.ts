import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { environment } from '../../../environments/environment';
import { StaffPinComponent } from './staff-pin.component';

const unlocked = { pinDigits: 4, lockedMinutes: 0, approvalsLocked: false, mobile: null, needsTemporaryPin: false };

describe('Staff PIN registration dialog', () => {
  let fixture: ComponentFixture<StaffPinComponent>;
  let http: HttpTestingController;
  const roles = [{ id: 'cashier', label: 'Cashier' }, { id: 'waiter', label: 'Waiter' }];

  async function configure(): Promise<void> {
    await TestBed.configureTestingModule({
      imports: [StaffPinComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: TenantMembersService, useValue: { availableOutlets: () => Promise.resolve([{ id: 'outlet-1', name: 'Main hall' }]) } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(StaffPinComponent);
    http = TestBed.inject(HttpTestingController);
  }

  beforeEach(async () => {
    await configure();
    fixture.componentRef.setInput('directory', true);
    fixture.detectChanges();
    http.expectOne(environment.apiBaseUrl + '/staff-pin/roles').flush(roles);
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  function form(): HTMLFormElement {
    return fixture.nativeElement.querySelector('dialog form');
  }

  it('keeps Create disabled until the registration form is complete', () => {
    fixture.componentInstance.openRegister();
    fixture.detectChanges();
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    expect(dialog.open).toBeTrue();
    expect(form().querySelector('button[type=submit]')?.hasAttribute('disabled')).toBeTrue();
    const options = [...form().querySelectorAll('select[name=role] option')].map(option => option.textContent?.trim());
    expect(options).toEqual(['Choose a role', 'Cashier', 'Waiter']);
  });

  it('shows the employee ID and setup code, then hides them', async () => {
    fixture.componentInstance.openRegister();
    fixture.componentInstance.name = 'Asha';
    fixture.componentInstance.mobile = ' 98765 43210 ';
    fixture.componentInstance.role = 'waiter';
    fixture.componentInstance.outlet = 'outlet-1';
    const pending = fixture.componentInstance.save();
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin');
    expect(request.request.body).toEqual({ name: 'Asha', mobile: '98765 43210', email: null, role: 'waiter', outletId: 'outlet-1', pin: null });
    request.flush({ employeeId: 'EMP0123456789', setupCode: 'ABCD1234ABCD1234', newPinDigits: 4 });
    await Promise.resolve();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('EMP0123456789');
    expect(fixture.nativeElement.textContent).toContain('ABCD1234ABCD1234');
    const confirm = TestBed.inject(ConfirmService);
    const done = [...fixture.nativeElement.querySelectorAll('.setup button')].find(b => b.textContent.trim() === 'Done') as HTMLButtonElement;
    done.click();
    expect(confirm.request()?.title).toContain('without copying');
    confirm.settle(false);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('ABCD1234ABCD1234');
    // Escape asks too, and a browser that closes the window anyway has it opened again.
    const dialog = fixture.nativeElement.querySelector('dialog') as HTMLDialogElement;
    const escape = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(escape);
    expect(escape.defaultPrevented).toBeTrue();
    expect(confirm.request()).not.toBeNull();
    dialog.close();
    await new Promise(resolve => setTimeout(resolve, 20));
    expect(dialog.open).toBeTrue();
    expect(confirm.request()).toBeNull();
    done.click();
    confirm.settle(true);
    await fixture.whenStable();
    fixture.detectChanges();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    expect(dialog.open).toBeFalse();
    expect(fixture.nativeElement.textContent).not.toContain('ABCD1234ABCD1234');
  });

  it('asks for a temporary PIN only for a manager', async () => {
    fixture.componentRef.setInput('canManage', false);
    fixture.componentInstance.roles.set([...roles, { id: 'manager', label: 'Manager' }]);
    fixture.componentInstance.openRegister();
    fixture.detectChanges();
    const choose = async (role: string) => {
      const select = form().querySelector('select[name=role]') as HTMLSelectElement;
      select.value = role;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
      fixture.detectChanges();
      return form().querySelector('input[name=pin]');
    };
    await fixture.whenStable();
    expect(await choose('waiter')).toBeNull();
    expect(await choose('manager')).not.toBeNull();
  });

  it('gives someone who has not signed in a new code in one tap, and asks before resetting anyone else', async () => {
    const newcomer = { memberId: 'm1', employeeId: 'W01', name: 'Ravi', role: 'waiter', active: true, temporary: true, email: null, ...unlocked };
    fixture.componentInstance.rows.set([newcomer]);
    fixture.detectChanges();
    const button = [...fixture.nativeElement.querySelectorAll('article button')].find(b => b.textContent.trim() === 'New setup code') as HTMLButtonElement;
    button.click();
    http.expectOne({ method: 'GET', url: environment.apiBaseUrl + '/staff-pin' }).flush([newcomer]);
    await new Promise(resolve => setTimeout(resolve));
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin');
    expect(request.request.body).toEqual({ memberId: 'm1', pin: null });
    request.flush({ employeeId: 'W01', setupCode: 'ABCD1234ABCD1234', newPinDigits: 4 });
    await new Promise(resolve => setTimeout(resolve));
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([newcomer]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog').textContent).toContain('choose their own 4-digit PIN');
    fixture.componentInstance.finish();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([newcomer]);
    await new Promise(resolve => setTimeout(resolve));
    expect(fixture.componentInstance.busy()).toBeFalse();
    // They signed in after this list was loaded: ask first, because a reset would sign them out.
    const started = fixture.componentInstance.startReset(newcomer);
    http.expectOne({ method: 'GET', url: environment.apiBaseUrl + '/staff-pin' }).flush([{ ...newcomer, temporary: false }]);
    await started;
    expect(fixture.componentInstance.reset?.memberId).toBe('m1');
  });

  it('suggests the next employee ID and sends only an ID the person typed', async () => {
    fixture.componentInstance.openRegister();
    Object.assign(fixture.componentInstance, { name: 'Ravi', role: 'waiter', outlet: 'outlet-1', pin: '482915' });
    const suggestion = fixture.componentInstance.suggestCode('waiter');
    http.expectOne(environment.apiBaseUrl + '/staff-pin/next-code?role=waiter').flush({ employeeCode: 'W04' });
    await suggestion;
    expect(fixture.componentInstance.employeeCode).toBe('W04');
    fixture.componentInstance.employeeCode = 'RAVI';
    const pending = fixture.componentInstance.save();
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin');
    expect(request.request.body.employeeCode).toBe('RAVI');
    request.flush({ detail: 'Another person in this restaurant already uses RAVI.' }, { status: 409, statusText: 'Conflict' });
    await pending;
    expect(fixture.componentInstance.error()).toContain('already uses RAVI');
  });

  it('changes an employee ID and reloads the list', async () => {
    fixture.componentInstance.rename({ memberId: 'm1', employeeId: 'W01', name: 'Ravi', role: 'waiter', active: true, temporary: false, email: null, ...unlocked });
    fixture.componentInstance.newCode = 'RAVI';
    const pending = fixture.componentInstance.changeCode();
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin/m1/code');
    expect(request.request.method).toBe('PUT');
    expect(request.request.body).toEqual({ employeeCode: 'RAVI' });
    request.flush({ employeeId: 'RAVI' });
    await Promise.resolve();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await pending;
    expect(fixture.componentInstance.renaming).toBeNull();
  });

  it('asks for 4 digits for waiters and kitchen staff and 6 for everyone else', async () => {
    fixture.componentInstance.openRegister();
    for (const [role, digits] of [['waiter', 4], ['kitchen_staff', 4], ['cashier', 6], ['manager', 6], ['accountant', 6]] as const) {
      expect(fixture.componentInstance.pinDigits(role)).toBe(digits);
    }
  });

  it('adds a mobile number and keeps the form open when it is taken', async () => {
    fixture.componentInstance.editMobile({ memberId: 'm1', employeeId: 'W01', name: 'Ravi', role: 'waiter', active: true, temporary: false, email: null, ...unlocked });
    fixture.componentInstance.newMobile = '98765 43210';
    let pending = fixture.componentInstance.changeMobile();
    http.expectOne(environment.apiBaseUrl + '/staff-pin/m1/mobile')
      .flush({ detail: 'Another person already signs in with this mobile number.' }, { status: 409, statusText: 'Conflict' });
    await pending;
    expect(fixture.componentInstance.mobileOf).not.toBeNull();
    pending = fixture.componentInstance.changeMobile();
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin/m1/mobile');
    expect(request.request.body).toEqual({ mobile: '98765 43210' });
    request.flush({ mobile: '+919876543210' });
    await Promise.resolve();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await pending;
    expect(fixture.componentInstance.mobileOf).toBeNull();
  });

  it('shows who is locked and unlocks them', async () => {
    const ravi = { memberId: 'm1', employeeId: 'W01', name: 'Ravi', role: 'waiter', active: true, temporary: false, email: null, ...unlocked };
    fixture.componentInstance.rows.set([{ ...ravi, lockedMinutes: -1 }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('article').textContent).toContain('until you unlock it');
    const button = [...fixture.nativeElement.querySelectorAll('article button')].find(b => b.textContent.trim() === 'Unlock') as HTMLButtonElement;
    button.click();
    http.expectOne(environment.apiBaseUrl + '/staff-pin/m1/unlock').flush(null, { status: 204, statusText: 'No Content' });
    await new Promise(resolve => setTimeout(resolve));
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([ravi]);
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('article').textContent).not.toContain('Unlock');
  });

  it('lists a person’s devices, removes one and issues a code for another', async () => {
    const base = environment.apiBaseUrl + '/staff-pin/m1';
    const person = { memberId: 'm1', employeeId: 'W01', name: 'Ravi', role: 'waiter', active: true, temporary: false, email: null, ...unlocked };
    const shown = fixture.componentInstance.showDevices(person);
    const phone = { id: 'd1', label: 'Chrome on Android', addedAt: '2026-12-01T10:00:00Z', lastUsedAt: null, signedIn: true };
    http.expectOne(base + '/devices').flush([phone]);
    await shown;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Chrome on Android');
    const code = fixture.componentInstance.addDevice();
    http.expectOne(base + '/device-code').flush({ employeeId: 'W01', setupCode: 'ABCD1234ABCD1234' });
    await code;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('ABCD1234ABCD1234');
    const removed = fixture.componentInstance.removeDevice(phone);
    const request = http.expectOne(base + '/devices/d1');
    expect(request.request.method).toBe('DELETE');
    request.flush(null, { status: 204, statusText: 'No Content' });
    await Promise.resolve();
    http.expectOne(base + '/devices').flush([]);
    await removed;
    expect(fixture.componentInstance.devices()).toEqual([]);
  });

  it('still loads outlets when the PIN directory is unavailable', async () => {
    const pending = fixture.componentInstance.loadDirectory();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush({ detail: 'This service is temporarily unavailable. Please try again shortly.' }, { status: 503, statusText: 'Unavailable' });
    await pending;
    await fixture.componentInstance.loadOutlets();
    fixture.detectChanges();
    expect(fixture.componentInstance.outlets()).toEqual([{ id: 'outlet-1', name: 'Main hall' }]);
    fixture.componentInstance.openRegister();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog select[name=outlet]')?.textContent).toContain('Main hall');
  });

  it('keeps an API error inside the registration dialog', async () => {
    fixture.componentInstance.openRegister();
    fixture.componentInstance.name = 'Asha';
    fixture.componentInstance.role = 'waiter';
    fixture.componentInstance.outlet = 'outlet-1';
    fixture.componentInstance.pin = '123456';
    const pending = fixture.componentInstance.save();
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin');
    request.flush({ detail: 'Check PIN setup, outlet and role availability.' }, { status: 409, statusText: 'Conflict' });
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog')?.textContent).toContain('Check PIN setup');
    expect((fixture.nativeElement.querySelector('dialog') as HTMLDialogElement).open).toBeTrue();
  });

  it('lets a manager reset the staff the server lists, without offering to change their IDs', async () => {
    TestBed.resetTestingModule();
    await configure();
    fixture.componentRef.setInput('canManage', false);
    fixture.componentRef.setInput('directory', true);
    fixture.detectChanges();
    http.expectOne(environment.apiBaseUrl + '/staff-pin/roles').flush([{ id: 'waiter', label: 'Waiter' }]);
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush(
      [{ memberId: 'm1', employeeId: 'W01', name: 'Ravi', role: 'waiter', active: true, temporary: false, email: null, ...unlocked }]);
    await fixture.whenStable();
    fixture.detectChanges();
    const buttons = [...fixture.nativeElement.querySelectorAll('article button')].map(button => (button as HTMLElement).textContent?.trim());
    expect(buttons).toEqual(['Add mobile', 'Devices', 'Reset PIN']);
  });

  it('lets a manager register without showing the PIN directory on the staff list', async () => {
    TestBed.resetTestingModule();
    await configure();
    fixture.componentRef.setInput('canManage', false);
    fixture.detectChanges();
    http.expectOne(environment.apiBaseUrl + '/staff-pin/roles').flush([{ id: 'waiter', label: 'Waiter' }]);
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('PIN accounts');
    fixture.componentInstance.openRegister();
    fixture.componentInstance.name = 'Ravi';
    fixture.componentInstance.role = 'waiter';
    fixture.componentInstance.outlet = 'outlet-1';
    fixture.componentInstance.pin = '654321';
    fixture.detectChanges();
    const options = [...form().querySelectorAll('select[name=role] option')].map(option => option.textContent?.trim());
    expect(options).toEqual(['Choose a role', 'Waiter']);
    const pending = fixture.componentInstance.save();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush({ employeeId: 'W04', setupCode: 'FFFF0000FFFF0000' });
    await Promise.resolve();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('dialog')?.textContent).toContain('W04');
  });

  it('shows the API message when the role list is refused', async () => {
    TestBed.resetTestingModule();
    await configure();
    fixture.componentRef.setInput('canManage', false);
    fixture.detectChanges();
    http.expectOne(environment.apiBaseUrl + '/staff-pin/roles').flush({ detail: 'You do not have permission.' }, { status: 403, statusText: 'Forbidden' });
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await fixture.whenStable();
    expect(fixture.componentInstance.roles()).toEqual([]);
    expect(fixture.componentInstance.error()).toContain('permission');
  });
});
