import { ComponentFixture, fakeAsync, TestBed, tick } from '@angular/core/testing';
import { provideRouter, Router } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { AuthActionResult } from '../../core/models/auth.models';
import { ResetPasswordComponent } from './reset-password.component';

describe('ResetPasswordComponent', () => {
  let fixture: ComponentFixture<ResetPasswordComponent>;
  let auth: jasmine.SpyObj<Pick<AuthService, 'updatePassword'>>;
  let navigate: jasmine.Spy;

  beforeEach(() => {
    auth = jasmine.createSpyObj('AuthService', ['updatePassword']);
    TestBed.configureTestingModule({
      imports: [ResetPasswordComponent],
      providers: [provideRouter([]), { provide: AuthService, useValue: auth }]
    });
    navigate = spyOn(TestBed.inject(Router), 'navigateByUrl').and.resolveTo(true);
    fixture = TestBed.createComponent(ResetPasswordComponent);
    fixture.componentInstance.newPassword = 'fixture-password';
    fixture.componentInstance.confirmPassword = 'fixture-password';
  });

  it('asks for at least 8 characters', async () => {
    fixture.componentInstance.newPassword = fixture.componentInstance.confirmPassword = '1234567';
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const submit: HTMLButtonElement = fixture.nativeElement.querySelector('button[type=submit]');
    expect(submit.disabled).toBeTrue();
  });

  it('submits only once while updating and after the update succeeds', fakeAsync(() => {
    let finishUpdate!: (result: AuthActionResult) => void;
    auth.updatePassword.and.returnValue(new Promise(resolve => { finishUpdate = resolve; }));

    void fixture.componentInstance.onSubmit();
    void fixture.componentInstance.onSubmit();
    expect(auth.updatePassword).toHaveBeenCalledOnceWith('fixture-password');

    finishUpdate({ success: true });
    tick();
    fixture.detectChanges();
    tick();
    fixture.detectChanges();
    const submitButton: HTMLButtonElement = fixture.nativeElement.querySelector('button[type=submit]');
    expect(submitButton.disabled).toBeTrue();
    expect(fixture.nativeElement.querySelector('[role=status]').textContent).toContain('Password updated');

    void fixture.componentInstance.onSubmit();
    tick(1200);
    expect(auth.updatePassword).toHaveBeenCalledOnceWith('fixture-password');
    expect(navigate).toHaveBeenCalledOnceWith('/login');
  }));

  it('lets the user retry a failed update', fakeAsync(() => {
    auth.updatePassword.and.resolveTo({ success: false, error: 'Try again later.' });

    void fixture.componentInstance.onSubmit();
    tick();
    expect(fixture.componentInstance.errorMessage()).toBe('Try again later.');

    auth.updatePassword.and.resolveTo({ success: true });
    void fixture.componentInstance.onSubmit();
    tick(1200);
    expect(auth.updatePassword).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.errorMessage()).toBeNull();
    expect(navigate).toHaveBeenCalledOnceWith('/login');
  }));

  it('cancels the redirect if the user leaves the page', fakeAsync(() => {
    auth.updatePassword.and.resolveTo({ success: true });

    void fixture.componentInstance.onSubmit();
    tick();
    fixture.destroy();
    tick(1200);

    expect(navigate).not.toHaveBeenCalled();
  }));
});
