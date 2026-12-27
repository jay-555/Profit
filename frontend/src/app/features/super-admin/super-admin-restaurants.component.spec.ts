import { ComponentFixture, TestBed } from '@angular/core/testing';
import { AdminRestaurantsService } from '../../core/admin/admin-restaurants.service';
import { RegisteredAdmin, RestaurantSummary } from '../../core/models/admin.models';
import { ConfirmService } from '../../shared/ui/confirm.service';
import { SuperAdminRestaurantsComponent } from './super-admin-restaurants.component';

describe('SuperAdminRestaurantsComponent', () => {
  const amber = restaurant('amber', 'Amber House', true);
  const bazaar = restaurant('bazaar', 'Bazaar', false);
  let platform: jasmine.SpyObj<AdminRestaurantsService>;
  let fixture: ComponentFixture<SuperAdminRestaurantsComponent>;

  beforeEach(async () => {
    platform = jasmine.createSpyObj<AdminRestaurantsService>('AdminRestaurantsService', [
      'getRestaurants',
      'getAdmins',
      'setRestaurantStatus'
    ]);
    platform.getRestaurants.and.resolveTo([amber, bazaar]);
    platform.getAdmins.and.resolveTo([
      owner(amber, 'Kabir Sharma', 'kabir@amber.test'),
      owner(bazaar, 'Meera Jain', 'meera@bazaar.test')
    ]);

    await TestBed.configureTestingModule({
      imports: [SuperAdminRestaurantsComponent],
      providers: [{ provide: AdminRestaurantsService, useValue: platform }]
    }).compileComponents();

    fixture = TestBed.createComponent(SuperAdminRestaurantsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  it('lists restaurants with their primary admin', () => {
    const text = fixture.nativeElement.textContent as string;

    expect(text).toContain('Amber House');
    expect(text).toContain('Kabir Sharma');
    expect(text).toContain('Meera Jain');
  });

  it('combines the access filter with search and clears both without changing access', () => {
    const page = fixture.componentInstance;
    page.access.set('inactive');
    expect(page.filteredRestaurants().map(r => r.tenantId)).toEqual(['bazaar']);
    page.searchQuery.set('Amber');
    fixture.detectChanges();
    expect(page.filteredRestaurants()).toEqual([]);
    fixture.nativeElement.querySelector('.directory-count button').click();
    expect(page.filteredRestaurants().length).toBe(2);
    expect(platform.setRestaurantStatus).not.toHaveBeenCalled();
  });

  it('filters by primary admin email', () => {
    fixture.componentInstance.searchQuery.set('meera@bazaar.test');
    fixture.detectChanges();

    const text = fixture.nativeElement.textContent as string;
    expect(text).toContain('Bazaar');
    expect(text).not.toContain('Amber House');
  });

  it('says when no restaurants are registered', async () => {
    platform.getRestaurants.and.resolveTo([]);
    platform.getAdmins.and.resolveTo([]);
    fixture = TestBed.createComponent(SuperAdminRestaurantsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(fixture.nativeElement.textContent).toContain('No restaurants are registered yet.');
  });

  it('keeps a restaurant active when suspending is cancelled', async () => {
    const confirm = TestBed.inject(ConfirmService);
    const suspend = fixture.nativeElement.querySelector('tbody .book-row-actions button') as HTMLButtonElement;
    suspend.click();
    expect(confirm.request()?.title).toBe('Suspend "Amber House"?');
    confirm.settle(false);
    await fixture.whenStable();

    expect(platform.setRestaurantStatus).not.toHaveBeenCalled();
  });

  it('suspends an active restaurant once confirmed', async () => {
    platform.setRestaurantStatus.and.resolveTo({ ...amber, isActive: false });

    const suspend = [...fixture.nativeElement.querySelectorAll('button')].find((button) =>
      (button as HTMLButtonElement).textContent?.includes('Suspend')
    ) as HTMLButtonElement;
    suspend.click();
    expect(platform.setRestaurantStatus).not.toHaveBeenCalled();
    TestBed.inject(ConfirmService).settle(true);
    await fixture.whenStable();
    fixture.detectChanges();

    expect(platform.setRestaurantStatus).toHaveBeenCalledWith('amber', false);
    expect(fixture.nativeElement.textContent).toContain('Inactive');
  });

  it('activates an inactive restaurant', async () => {
    platform.setRestaurantStatus.and.resolveTo({ ...bazaar, isActive: true });
    fixture.componentInstance.searchQuery.set('bazaar');
    fixture.detectChanges();

    const activate = fixture.nativeElement.querySelector('tbody .book-row-actions button') as HTMLButtonElement;
    expect(activate.textContent).toContain('Activate');
    activate.click();
    await fixture.whenStable();
    fixture.detectChanges();

    expect(platform.setRestaurantStatus).toHaveBeenCalledWith('bazaar', true);
  });

  function restaurant(id: string, name: string, isActive: boolean): RestaurantSummary {
    return {
      tenantId: id,
      name,
      slug: id,
      isActive,
      activeMemberCount: 2,
      createdAt: '2026-12-05T00:00:00Z'
    };
  }

  function owner(place: RestaurantSummary, name: string, email: string): RegisteredAdmin {
    return {
      membershipId: `${place.tenantId}-owner`,
      userId: `${place.tenantId}-user`,
      name,
      email,
      role: 'owner',
      isActive: true,
      tenantId: place.tenantId,
      tenantName: place.name,
      tenantSlug: place.slug,
      createdAt: place.createdAt
    };
  }
});
