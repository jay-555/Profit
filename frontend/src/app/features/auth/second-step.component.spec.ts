import { TestBed } from '@angular/core/testing';
import { SecondStepService } from '../../core/auth/second-step.service';
import { SecondStepComponent } from './second-step.component';

describe('SecondStepComponent', () => {
  const settle = () => new Promise(resolve => setTimeout(resolve));

  async function open(manage: boolean, on: boolean, factor: string | null) {
    const service = jasmine.createSpyObj<SecondStepService>('SecondStepService',
      ['enabled', 'factorId', 'enrol', 'verify', 'turnOn', 'turnOff']);
    service.enabled.and.resolveTo(on);
    service.factorId.and.resolveTo(factor);
    service.enrol.and.resolveTo({ factorId: 'new', qrCode: 'data:image/svg+xml;utf8,<svg/>', secret: 'ABC234' });
    service.verify.and.resolveTo();
    service.turnOn.and.resolveTo();
    service.turnOff.and.resolveTo();
    TestBed.configureTestingModule({ providers: [{ provide: SecondStepService, useValue: service }] });
    const fixture = TestBed.createComponent(SecondStepComponent);
    fixture.componentRef.setInput('manage', manage);
    fixture.detectChanges();
    await settle();
    fixture.detectChanges();
    return { fixture, service, component: fixture.componentInstance };
  }

  it('sets up an authenticator and switches the step on only after a code from it works', async () => {
    const { component, service } = await open(true, false, null);
    expect(component.view()).toBe('off');
    await component.start();
    expect(component.view()).toBe('enrol');

    service.verify.and.rejectWith(new Error('That code didn’t work.'));
    component.code = '000000';
    await component.submit();
    expect(service.turnOn).not.toHaveBeenCalled();
    expect(component.error()).toContain('didn’t work');

    service.verify.and.resolveTo();
    component.code = '123456';
    await component.submit();
    expect(service.verify).toHaveBeenCalledWith('new', '123456');
    expect(service.turnOn).toHaveBeenCalled();
    expect(component.view()).toBe('done');
  });

  it('needs a code to switch the step off', async () => {
    const { component, service } = await open(true, true, 'f1');
    expect(component.view()).toBe('on');
    component.code = '123456';
    await component.submit();
    expect(service.verify).toHaveBeenCalledWith('f1', '123456');
    expect(service.turnOff).toHaveBeenCalledWith('f1');
  });

  it('just confirms the code when a change was refused', async () => {
    const { component, service } = await open(false, true, 'f1');
    expect(component.view()).toBe('ask');
    const closed = jasmine.createSpy('closed');
    component.closed.subscribe(closed);
    component.code = '123456';
    await component.submit();
    expect(service.turnOn).not.toHaveBeenCalled();
    expect(service.turnOff).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalled();
  });
});
