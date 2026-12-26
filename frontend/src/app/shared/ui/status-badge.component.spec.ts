import { TestBed } from '@angular/core/testing';
import { StatusBadgeComponent, humanizeStatus, statusTone } from './status-badge.component';

describe('StatusBadgeComponent', () => {
  it('derives tone and label from the status', () => {
    expect(statusTone('partially_paid')).toBe('warning');
    expect(statusTone('Paid')).toBe('success');
    expect(statusTone('cancelled')).toBe('danger');
    expect(statusTone('something-new')).toBe('neutral');
    expect(humanizeStatus('partially_paid')).toBe('Partially paid');
  });

  it('renders an explicit label and tone', () => {
    const fixture = TestBed.createComponent(StatusBadgeComponent);
    fixture.componentRef.setInput('status', 'issued');
    fixture.componentRef.setInput('label', 'Awaiting payment');
    fixture.componentRef.setInput('tone', 'danger');
    fixture.detectChanges();
    const badge: HTMLElement = fixture.nativeElement.querySelector('.ui-badge');
    expect(badge.textContent?.trim()).toBe('Awaiting payment');
    expect(badge.classList).toContain('is-danger');
  });
});
