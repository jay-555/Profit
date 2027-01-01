import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { StaffSetupCardComponent } from './staff-setup-card.component';

describe('StaffSetupCardComponent', () => {
  let fixture: ComponentFixture<StaffSetupCardComponent>;
  let closed: number;
  const button = (label: string) => [...(fixture.nativeElement as HTMLElement).querySelectorAll('button')].find(b => b.textContent?.trim() === label)!;

  beforeEach(() => {
    fixture = TestBed.createComponent(StaffSetupCardComponent);
    fixture.componentRef.setInput('setup', { name: 'Asha', mobile: '98765 43210', employeeId: 'W04', setupCode: 'ABCD1234ABCD1234', newDevice: false, newPinDigits: 4 });
    closed = 0;
    fixture.componentInstance.closed.subscribe(() => closed++);
    fixture.detectChanges();
  });

  it('closes without a question once the code was copied', async () => {
    const write = spyOn(navigator.clipboard, 'writeText').and.resolveTo();
    button('Copy setup code').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(write).toHaveBeenCalledOnceWith('ABCD1234ABCD1234');
    expect(fixture.nativeElement.textContent).toContain('Setup code copied.');
    button('Done').click();
    await fixture.whenStable();
    expect(TestBed.inject(ConfirmService).request()).toBeNull();
    expect(closed).toBe(1);
  });

  it('still asks when copying was refused', async () => {
    spyOn(navigator.clipboard, 'writeText').and.rejectWith(new Error('denied'));
    button('Copy setup link').click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain("didn't allow copying");
    button('Done').click();
    const confirm = TestBed.inject(ConfirmService);
    expect(confirm.request()?.message).toContain('New setup code');
    confirm.settle(false);
    await fixture.whenStable();
    expect(closed).toBe(0);
  });
});
