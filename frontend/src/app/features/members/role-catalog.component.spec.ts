import { TestBed } from '@angular/core/testing';
import { RoleCatalogComponent, ROLE_CATALOG } from './role-catalog.component';
import { AppRole, ROLE_PERMISSIONS } from '../../core/models/rbac.models';

describe('RoleCatalogComponent', () => {
  it('lists every active role once', () => {
    expect(ROLE_CATALOG.filter(role => role.reserved).length).toBe(0);
    expect(ROLE_CATALOG.map(role => role.id)).toEqual(Object.keys(ROLE_PERMISSIONS) as AppRole[]);
  });

  it('shows Cashier as an active role with dedicated checkout grants', async () => {
    await TestBed.configureTestingModule({imports:[RoleCatalogComponent]}).compileComponents();
    const fixture = TestBed.createComponent(RoleCatalogComponent);
    fixture.componentInstance.selected.set('cashier');
    fixture.componentInstance.comparison.set('owner');
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Active');
    expect(text).not.toContain('no effective grants');
    expect(text).toContain('billing:checkout');
    expect(fixture.componentInstance.current().grants).toContain('billing:checkout');
    expect(fixture.componentInstance.current().grants).toContain('payments:collect');
    expect(fixture.componentInstance.current().grants).not.toContain('tenant:manage');
    expect(fixture.componentInstance.current().grants).toContain('billing:read');
    expect(fixture.componentInstance.current().grants).not.toContain('orders:update');
  });
});
