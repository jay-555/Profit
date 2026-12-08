import { signal } from '@angular/core';
import { TenantService } from '../../core/tenant/tenant.service';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent', () => {
  let fixture: ComponentFixture<DashboardComponent>;
  const selected = signal<{ tenantId: string; name: string } | null>(null);
  const tenantId = signal('tenant-1');

  beforeEach(async () => {
    tenantId.set('tenant-1');
    selected.set({ tenantId: 'tenant-1', name: 'Main hall' });
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: TenantService, useValue: { activeTenant: () => null, activeTenantId: tenantId } },
        { provide: OutletSelectionService, useValue: { selected } },
      ]
    }).compileComponents();

    fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('names the outlet and does not invent revenue or ticket counts', () => {
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Main hall');
    expect(text).toContain('No timed tickets yet');
    expect(text).toContain('No open tickets');
    expect(text).not.toContain('₹');
    expect(text).not.toMatch(/\d/);
  });

  it('updates the outlet name when selection changes', () => {
    selected.set({ tenantId: 'tenant-1', name: 'Terrace' });
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Terrace');
    expect(fixture.nativeElement.textContent).not.toContain('Main hall');
  });

  it('does not display an outlet belonging to another tenant', () => {
    tenantId.set('tenant-2');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('This restaurant');
    expect(fixture.nativeElement.textContent).not.toContain('Main hall');
  });

  it('uses the fallback when no outlet is selected', () => {
    selected.set(null);
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('This restaurant');
  });
});
