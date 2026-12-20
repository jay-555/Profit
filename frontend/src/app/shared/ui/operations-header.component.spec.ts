import { ComponentFixture, TestBed } from '@angular/core/testing';
import { OperationsHeaderComponent } from './operations-header.component';

describe('Operations header', () => {
  let fixture: ComponentFixture<OperationsHeaderComponent>;
  const host = () => fixture.nativeElement as HTMLElement;
  function show(inputs: Record<string, unknown>) {
    fixture = TestBed.createComponent(OperationsHeaderComponent);
    fixture.componentRef.setInput('outlet', 'Main outlet');
    fixture.componentRef.setInput('heading', 'Live tables');
    fixture.componentRef.setInput('detail', 'Select a table to view guests.');
    for (const [k, v] of Object.entries(inputs)) fixture.componentRef.setInput(k, v);
    fixture.detectChanges();
  }

  it('keeps the full header by default', () => {
    show({ status: 'Live updates on' });
    expect(host().querySelector('.ops-kicker')?.textContent).toContain('Main outlet');
    expect(host().querySelector('.ops-sub')?.textContent).toContain('Select a table');
    expect(host().querySelector('.is-compact')).toBeNull();
  });

  it('puts title, outlet and live state on one line when compact, and keeps the description for screen readers', () => {
    show({ compact: true, status: 'Live updates on', action: 'Refresh floor' });
    const row = host().querySelector('.cmp-row')!;
    expect(row.textContent).toContain('Live tables');
    expect(row.textContent).toContain('Main outlet');
    expect(row.querySelector('.cmp-status')?.getAttribute('data-live')).toBe('true');
    expect(host().querySelector('.cmp-detail')?.textContent).toContain('Select a table');
    expect(host().querySelector('.ops-sub')).toBeNull();
    expect(host().querySelector('button')?.textContent).toContain('Refresh floor');
  });

  it('does not call a reconnecting screen live', () => {
    show({ compact: true, status: 'Reconnecting…' });
    expect(host().querySelector('.cmp-status')?.getAttribute('data-live')).toBe('false');
  });
});
