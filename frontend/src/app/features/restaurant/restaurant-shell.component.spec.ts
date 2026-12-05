import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { RestaurantShellComponent } from './restaurant-shell.component';

describe('RestaurantShellComponent', () => {
  const choiceKey = 'hospitality_os_sidebar_mode';

  function setWidth(width: number): void {
    const getter = Object.getOwnPropertyDescriptor(window, 'innerWidth')?.get as jasmine.Spy | undefined;
    if (getter?.and) {
      getter.and.returnValue(width);
      return;
    }
    spyOnProperty(window, 'innerWidth', 'get').and.returnValue(width);
  }

  function render(role: 'owner' | 'staff', width: number): ComponentFixture<RestaurantShellComponent> {
    setWidth(width);
    TestBed.configureTestingModule({
      imports: [RestaurantShellComponent],
      providers: [
        provideRouter([]),
        PermissionService,
        {
          provide: TenantService,
          useValue: {
            activeTenant: () => ({ tenantId: '1', name: 'Amber House', slug: 'amber', role })
          }
        },
        {
          provide: AuthService,
          useValue: {
            user: () => ({ email: 'owner@restaurant.com', user_metadata: { full_name: 'Asha' } }),
            logout: jasmine.createSpy('logout').and.resolveTo(undefined)
          }
        }
      ]
    });
    const fixture = TestBed.createComponent(RestaurantShellComponent);
    fixture.detectChanges();
    return fixture;
  }

  afterEach(() => {
    sessionStorage.removeItem(choiceKey);
    TestBed.resetTestingModule();
  });

  it('shows Dashboard, Setup, Team, and Settings to an owner', () => {
    const fixture = render('owner', 1440);
    const labels = [...fixture.nativeElement.querySelectorAll('nav .platform-link-label')].map(
      (node: Element) => node.textContent?.trim()
    );
    expect(labels).toEqual(['Dashboard', 'Setup', 'Team', 'Settings']);
    const header = fixture.nativeElement.querySelector('.desk-header');
    expect(header.textContent).toContain('Amber House');
    expect(header.textContent).toContain('Asha');
    expect(header.textContent).toContain('Owner');
  });

  it('hides Setup and Settings from a staff user', () => {
    const fixture = render('staff', 1440);
    const labels = [...fixture.nativeElement.querySelectorAll('nav .platform-link-label')].map(
      (node: Element) => node.textContent?.trim()
    );
    expect(labels).toEqual(['Dashboard']);
    expect(fixture.nativeElement.querySelector('.desk-header')?.textContent).toContain('Staff');
  });

  it('starts as the icon rail below 1440px and the menu button expands it', () => {
    const fixture = render('owner', 1000);
    const shell: HTMLElement = fixture.nativeElement.querySelector('.platform-shell');
    expect(fixture.componentInstance.mode()).toBe('rail');
    expect(shell.classList).toContain('is-rail');

    fixture.nativeElement.querySelector('[aria-label="Expand navigation"]').click();
    fixture.detectChanges();

    expect(fixture.componentInstance.mode()).toBe('full');
    expect(shell.classList).not.toContain('is-rail');

    fixture.nativeElement.querySelector('[aria-label="Collapse navigation"]').click();
    fixture.detectChanges();

    expect(fixture.componentInstance.mode()).toBe('rail');
    expect(shell.classList).toContain('is-rail');
  });

  it('uses the drawer at a narrow width and shows the menu button', () => {
    const fixture = render('owner', 700);
    expect(fixture.componentInstance.mode()).toBe('drawer');
    expect(fixture.nativeElement.querySelector('header [aria-label="Open navigation"]')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('.sidebar-edge')).toBeNull();
  });

  it('remembers a collapsed sidebar on the next screen', () => {
    const first = render('owner', 1440);
    first.nativeElement.querySelector('[aria-label="Collapse navigation"]').click();
    first.destroy();
    TestBed.resetTestingModule();

    const second = render('owner', 1440);
    expect(second.componentInstance.mode()).toBe('rail');
    expect(sessionStorage.getItem(choiceKey)).toBe('rail');
  });

  it('keeps the phone drawer after a saved desktop choice', () => {
    sessionStorage.setItem(choiceKey, 'full');
    const fixture = render('owner', 700);
    expect(fixture.componentInstance.mode()).toBe('drawer');
  });

  it('collapses the sidebar to the icon rail and expands it again', () => {
    const fixture = render('owner', 1440);
    const shell: HTMLElement = fixture.nativeElement.querySelector('.platform-shell');

    fixture.nativeElement.querySelector('[aria-label="Collapse navigation"]').click();
    fixture.detectChanges();

    expect(fixture.componentInstance.mode()).toBe('rail');
    expect(shell.classList).toContain('is-rail');

    fixture.nativeElement.querySelector('[aria-label="Expand navigation"]').click();
    fixture.detectChanges();

    expect(fixture.componentInstance.mode()).toBe('full');
    expect(shell.classList).not.toContain('is-rail');
  });

  it('opens sign out from the signed-in level', () => {
    const fixture = render('owner', 1000);
    expect(fixture.nativeElement.querySelector('[role="menuitem"]')).toBeNull();

    fixture.nativeElement.querySelector('[aria-label="Signed-in level"]').click();
    fixture.detectChanges();

    const signOut: HTMLButtonElement = fixture.nativeElement.querySelector('[role="menuitem"]');
    expect(signOut.textContent?.trim()).toBe('Sign out');
    signOut.click();
    expect(TestBed.inject(AuthService).logout).toHaveBeenCalled();
  });
});
