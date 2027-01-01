import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { RegisteredAdmin } from '../../core/models/admin.models';
import { ACTION_KEYS } from './admin-features';
import { SuperAdminAdminsComponent } from './super-admin-admins.component';

describe('SuperAdminAdminsComponent', () => {
  const admin = (id: string, permissions: string[] | undefined, isActive = true): RegisteredAdmin => ({
    membershipId: id, userId: id, name: id, email: id + '@example.test', role: 'owner', isActive, tenantId: 't-' + id,
    tenantName: 'Cafe', tenantSlug: 'cafe', createdAt: '2026-12-01T00:00:00Z', permissions
  });

  async function open(admins: RegisteredAdmin[]) {
    const service = jasmine.createSpyObj<AdminRestaurantsService>('AdminRestaurantsService', ['getAdmins', 'consumeNotice']);
    service.getAdmins.and.resolveTo(admins);
    TestBed.configureTestingModule({
      imports: [SuperAdminAdminsComponent],
      providers: [provideRouter([]), { provide: AdminRestaurantsService, useValue: service }]
    });
    const fixture = TestBed.createComponent(SuperAdminAdminsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    return fixture;
  }

  it('shows and filters what each admin can use', async () => {
    const fixture = await open([admin('asha', ACTION_KEYS), admin('meera', ACTION_KEYS.filter(key => key !== 'tenant:manage')), admin('ravi', ACTION_KEYS, false)]);
    const page = fixture.componentInstance;
    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Full access');
    expect(text).toContain('11 of 12 features');
    expect(text).toContain('Off: Setup');
    expect(fixture.nativeElement.querySelector('a[href="/super-admin/admins/meera/access"]')).not.toBeNull();
    const ids = (filter: string) => { page.access.set(filter); return page.filteredAdmins().map(row => row.membershipId); };
    expect(ids('full')).toEqual(['asha']);
    expect(ids('limited')).toEqual(['meera']);
    expect(ids('disabled')).toEqual(['ravi']);
  });

  it('still lists admins from a server that does not send access yet', async () => {
    const fixture = await open([admin('asha', undefined)]);
    expect(fixture.nativeElement.textContent).toContain('asha');
    expect(fixture.componentInstance.summaryOf(fixture.componentInstance.admins()[0])).toBeNull();
  });
});
