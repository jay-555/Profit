import { TestBed } from '@angular/core/testing';
import { Passkey, PasskeyService, passkeyProblem } from '../../core/auth/passkey.service';
import { PasskeyOfferComponent } from './passkey-offer.component';
import { PasskeysComponent } from './passkeys.component';

describe('Passkeys', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve));
  const laptop: Passkey = { id: 'k1', name: 'Windows Hello', addedAt: '2026-12-26T10:00:00Z', lastUsedAt: null };
  let service: jasmine.SpyObj<PasskeyService>;

  beforeEach(() => {
    service = jasmine.createSpyObj<PasskeyService>('PasskeyService', ['list', 'add', 'rename', 'remove', 'settle']);
    service.list.and.resolveTo([laptop]);
    service.add.and.resolveTo();
    service.rename.and.resolveTo();
    service.remove.and.resolveTo();
    TestBed.configureTestingModule({ providers: [{ provide: PasskeyService, useValue: service }] });
  });

  it('lists, renames and removes passkeys', async () => {
    const fixture = TestBed.createComponent(PasskeysComponent);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    const component = fixture.componentInstance;
    expect(fixture.nativeElement.querySelector('article input')).not.toBeNull();

    component.names['k1'] = ' Office laptop ';
    await component.rename(laptop);
    expect(service.rename).toHaveBeenCalledWith('k1', 'Office laptop');

    service.list.and.resolveTo([]);
    await component.remove(laptop);
    fixture.detectChanges();
    expect(service.remove).toHaveBeenCalledWith('k1');
    expect(fixture.nativeElement.textContent).toContain('No passkeys yet.');
  });

  it('keeps the offer quiet when the person closes the device prompt, and explains real failures', async () => {
    const fixture = TestBed.createComponent(PasskeyOfferComponent);
    const component = fixture.componentInstance;
    service.add.and.rejectWith({ name: 'NotAllowedError' });
    await component.setUp();
    expect(component.error()).toBe('');
    expect(component.done()).toBeFalse();

    service.add.and.rejectWith({ code: 'webauthn_credential_exists' });
    await component.setUp();
    expect(component.error()).toContain('already has a passkey');

    service.add.and.resolveTo();
    await component.setUp();
    expect(component.done()).toBeTrue();
    component.close();
    expect(service.settle).toHaveBeenCalled();
  });

  it('suggests the password when a passkey cannot be used', () => {
    expect(passkeyProblem({ code: 'webauthn_credential_not_found' })).toContain('Sign in with your password');
    expect(passkeyProblem(new Error('anything else'))).toContain('Use your password');
    expect(passkeyProblem({ code: 'ERROR_CEREMONY_ABORTED' })).toBe('');
  });
});
