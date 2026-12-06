import { TenantService } from '../../core/tenant/tenant.service';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { restaurantSetup } from '../../core/models/restaurant-setup.models';
import { RestaurantSetupService } from '../../core/tenant/restaurant-setup.service';
import { DashboardComponent } from './dashboard.component';

describe('DashboardComponent', () => {
  let fixture: ComponentFixture<DashboardComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        { provide: TenantService, useValue: { activeTenant: () => null } },
        {
          provide: RestaurantSetupService,
          useValue: {
            get: () => Promise.resolve(restaurantSetup({
              isComplete: true,
              setupCompletedAt: '2026-12-05T09:00:00Z'
            }))
          }
        }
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
});
