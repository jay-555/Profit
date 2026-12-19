import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TenantMembersService } from '../../core/tenant/tenant-members.service';
import { environment } from '../../../environments/environment';
import { StaffPinComponent } from './staff-pin.component';

describe('Staff PIN registration dialog', () => {
  let fixture: ComponentFixture<StaffPinComponent>;
  let http: HttpTestingController;
  const roles = [{ id: 'waiter', label: 'Waiter' }, { id: 'owner', label: 'Owner' }];

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [StaffPinComponent],
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        { provide: TenantMembersService, useValue: { availableOutlets: () => Promise.resolve([{ id: 'outlet-1', name: 'Main hall' }]) } }
      ]
    }).compileComponents();
    fixture = TestBed.createComponent(StaffPinComponent);
    fixture.componentRef.setInput('roles', roles);
    fixture.componentRef.setInput('directory', true);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
    await fixture.whenStable();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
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
    expect(fixture.nativeElement.textContent).not.toContain('Owner');
  });

  it('shows the employee ID and setup code, then hides them', async () => {
    fixture.componentInstance.openRegister();
    fixture.componentInstance.name = 'Asha';
    fixture.componentInstance.role = 'waiter';
    fixture.componentInstance.outlet = 'outlet-1';
    fixture.componentInstance.pin = '123456';
    const pending = fixture.componentInstance.save();
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin');
    expect(request.request.body).toEqual({ name: 'Asha', email: null, role: 'waiter', outletId: 'outlet-1', pin: '123456' });
    request.flush({ employeeId: 'EMP0123456789', setupCode: 'ABCD1234ABCD1234' });
    await Promise.resolve();
    http.expectOne(environment.apiBaseUrl + '/staff-pin').flush([]);
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('EMP0123456789');
    expect(fixture.nativeElement.textContent).toContain('ABCD1234ABCD1234');
    fixture.nativeElement.querySelector('.setup button').click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).not.toContain('ABCD1234ABCD1234');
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
});
