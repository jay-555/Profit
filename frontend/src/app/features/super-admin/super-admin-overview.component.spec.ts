import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { RegisteredAdmin, RestaurantSummary } from '../../core/models/admin.models';
import { SuperAdminOverviewComponent } from './super-admin-overview.component';

describe('SuperAdminOverviewComponent', () => {
  const restaurants: RestaurantSummary[] = [
    restaurant('1', true),
    restaurant('2', true),
    restaurant('3', false)
  ];
  const admins: RegisteredAdmin[] = [admin('1'), admin('2')];

  let fixture: ComponentFixture<SuperAdminOverviewComponent>;

  beforeEach(async () => {
    const platform = jasmine.createSpyObj<AdminRestaurantsService>('AdminRestaurantsService', [
      'getRestaurants',
      'getAdmins'
    ]);
    platform.getRestaurants.and.resolveTo(restaurants);
    platform.getAdmins.and.resolveTo(admins);

    await TestBed.configureTestingModule({
      imports: [SuperAdminOverviewComponent],
      providers: [provideRouter([]), { provide: AdminRestaurantsService, useValue: platform }]
    }).compileComponents();

    fixture = TestBed.createComponent(SuperAdminOverviewComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('shows live restaurant, active, inactive, and admin counts', () => {
    const figures = [...fixture.nativeElement.querySelectorAll('.stat strong')].map((node) =>
      (node as HTMLElement).textContent?.trim()
    );

    expect(figures).toEqual(['3', '2', '1', '2']);
  });

  function restaurant(id: string, isActive: boolean): RestaurantSummary {
    return {
      tenantId: id,
      name: `Restaurant ${id}`,
      slug: `restaurant-${id}`,
      isActive,
      activeMemberCount: 1,
      createdAt: '2026-12-05T00:00:00Z'
    };
  }

  function admin(id: string): RegisteredAdmin {
    return {
      membershipId: id,
      userId: id,
      name: 'Kabir',
      email: 'kabir@test.com',
      role: 'owner',
      isActive: true,
      tenantId: id,
      tenantName: `Restaurant ${id}`,
      tenantSlug: `restaurant-${id}`,
      createdAt: '2026-12-05T00:00:00Z'
    };
  }
});
