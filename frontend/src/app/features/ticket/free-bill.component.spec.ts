import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FreeBillAsk, FreeBillComponent } from './free-bill.component';

describe('Free bill panel', () => {
  let fixture: ComponentFixture<FreeBillComponent>;
  let asked: FreeBillAsk[];
  const el = <T extends HTMLElement = HTMLElement>(s: string) => (fixture.nativeElement as HTMLElement).querySelector<T>(s);
  const type = (s: string, value: string) => { const i = el<HTMLInputElement>(s)!; i.value = value; i.dispatchEvent(new Event('input')); fixture.detectChanges(); };
  const go = () => el<HTMLButtonElement>('[data-action="make-free"]')!;
  function open(needsApproval: boolean) {
    fixture = TestBed.createComponent(FreeBillComponent);
    asked = [];
    fixture.componentInstance.confirm.subscribe(a => asked.push(a));
    fixture.componentRef.setInput('worthMinor', 12500);
    fixture.componentRef.setInput('needsApproval', needsApproval);
    fixture.detectChanges();
  }
  const pick = (code: string) => { el(`[data-reason="${code}"]`)!.click(); fixture.detectChanges(); };

  it('needs only a reason from someone who may approve it themselves', () => {
    open(false);
    expect(el('[data-free-sum]')!.textContent).toContain('125.00');
    expect(el('[data-approver-pin]')).toBeNull();
    expect(go().disabled).toBeTrue();
    pick('long_wait');
    go().click();
    expect(asked).toEqual([{ reasonCode: 'long_wait', note: null }]);
  });

  it('asks for a note when the reason is Other', () => {
    open(false);
    pick('other');
    expect(go().disabled).toBeTrue();
    type('[data-free-note]', ' Chef tasting ');
    go().click();
    expect(asked).toEqual([{ reasonCode: 'other', note: 'Chef tasting' }]);
  });

  it('asks a cashier for a manager, and forgets the PIN after each try', () => {
    open(true);
    pick('guest_complaint');
    type('[data-approver]', 'EMP-1'); type('[data-approver-pin]', '12345');
    expect(go().disabled).toBeTrue();
    type('[data-approver-pin]', '123456');
    go().click(); fixture.detectChanges();
    expect(asked).toEqual([{ reasonCode: 'guest_complaint', note: null, approverEmployeeId: 'EMP-1', approverPin: '123456' }]);
    expect(el<HTMLInputElement>('[data-approver-pin]')!.value).toBe('');
    expect(go().disabled).toBeTrue();
  });
});
