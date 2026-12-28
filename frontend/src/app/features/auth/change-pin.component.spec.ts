import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { environment } from '../../../environments/environment';
import { ChangePinComponent } from './change-pin.component';

describe('Change my PIN', () => {
  function setup() {
    TestBed.configureTestingModule({ imports: [ChangePinComponent], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const fixture = TestBed.createComponent(ChangePinComponent);
    fixture.detectChanges();
    const http = TestBed.inject(HttpTestingController);
    http.expectOne({ method: 'GET', url: environment.apiBaseUrl + '/staff-pin/my-pin' }).flush({ digits: 4 });
    return { fixture, component: fixture.componentInstance, http };
  }

  it('asks for as many digits as the role needs', async () => {
    const { fixture, component } = setup();
    component.currentPin.set('4829');
    component.next();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Choose your own 4-digit PIN');
  });

  it('asks for all of the current PIN before the new one', () => {
    const { component } = setup();
    component.currentPin.set('48');
    component.next();
    expect(component.checked()).toBeFalse();
    expect(component.error()).toContain('all the digits');
    component.currentPin.set('4829');
    component.next();
    expect(component.checked()).toBeTrue();
    expect(component.error()).toBe('');
  });

  it('sends the current and new PIN, then says it changed', async () => {
    const { fixture, component, http } = setup();
    component.currentPin.set('739201');
    const pending = component.save('482915');
    const request = http.expectOne(environment.apiBaseUrl + '/staff-pin/my-pin');
    expect(request.request.body).toEqual({ currentPin: '739201', newPin: '482915' });
    request.flush(null, { status: 204, statusText: 'No Content' });
    await pending;
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Your PIN is changed');
  });

  it('shows why the server refused', async () => {
    const { component, http } = setup();
    component.currentPin.set('000000');
    component.next();
    const pending = component.save('482915');
    http.expectOne(environment.apiBaseUrl + '/staff-pin/my-pin')
      .flush({ detail: 'That isn’t your current PIN.' }, { status: 400, statusText: 'Bad Request' });
    await pending;
    expect(component.error()).toContain('current PIN');
    expect(component.checked()).toBeFalse();
  });
});
