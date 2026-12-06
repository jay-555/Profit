import { TestBed } from '@angular/core/testing';
import { RoleCatalogComponent, ROLE_CATALOG } from './role-catalog.component';
import { ROLE_PERMISSIONS } from '../../core/models/rbac.models';

describe('RoleCatalogComponent', () => {
  it('keeps planned roles separate from active roles', () => {
    expect(ROLE_CATALOG.filter(r=>r.reserved).length).toBe(5);
    expect(ROLE_CATALOG.filter(r=>!r.reserved).map(r=>r.id)).toEqual(Object.keys(ROLE_PERMISSIONS));
  });
  it('displays proposed grants and compares without changing active grants', async () => {
    await TestBed.configureTestingModule({imports:[RoleCatalogComponent]}).compileComponents();
    const fixture = TestBed.createComponent(RoleCatalogComponent);
    fixture.componentInstance.selected.set('cashier');
    fixture.componentInstance.comparison.set('owner');
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('no effective grants');
    expect(fixture.nativeElement.textContent).toContain('billing:checkout');
    expect(fixture.componentInstance.groups().some(g=>g.name==='members')).toBeTrue();
  });
});
