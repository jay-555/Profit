import { RealtimeAccess } from '../../core/tenant/live-tables-realtime.service';
import { PasskeyService } from '../../core/auth/passkey.service';
import { TillService } from '../../core/auth/till.service';
import { TillLockService } from '../../core/auth/till-lock.service';
import { AppRole, Permission, ROLE_PERMISSIONS } from '../../core/models/rbac.models';
import { OutletSelectionService } from '../../core/tenant/outlet-selection.service';
import { Component, ChangeDetectionStrategy, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Router, provideRouter } from '@angular/router';
import { AuthService } from '../../core/auth/auth.service';
import { PermissionService } from '../../core/auth/permission.service';
import { TenantService } from '../../core/tenant/tenant.service';
import { RestaurantShellComponent } from './restaurant-shell.component';
import { GuestOrdersService } from '../../core/tenant/guest-orders.service';
import { ReadyAlertsService } from '../../core/tenant/ready-alerts.service';
import { NotificationService } from '../../core/notifications/notification.service';

@Component({ standalone: true, changeDetection: ChangeDetectionStrategy.Eager, template: '' })
class RouteStubComponent {}

describe('RestaurantShellComponent', () => {
  const choiceKey = 'hospitality_os_sidebar_mode';
  const readyCount = signal<number | null>(null);
  const guestOrders = { enabled: signal(false), canDecide: signal(true), orders: signal<{ tableLabel: string }[]>([]) };

  function setWidth(width: number): void {
    const getter = Object.getOwnPropertyDescriptor(window, 'innerWidth')?.get as jasmine.Spy | undefined;
    if (getter?.and) {
      getter.and.returnValue(width);
      return;
    }
    spyOnProperty(window, 'innerWidth', 'get').and.returnValue(width);
  }

  const membership = signal<{tenantId:string;name:string;slug:string;role:AppRole;permissions:Permission[]}>({
    tenantId:'1',name:'Amber House',slug:'amber',role:'owner',permissions:[...ROLE_PERMISSIONS.owner]
  });

  const restaurants = signal([{ tenantId: '1' }]);
  const noOutlet = { choices: [] as {id:string;name:string}[], loading: false, loaded: true, error: '', opening: '' };
  let outletState = noOutlet;
  const chooseOutlet = jasmine.createSpy('choose');

  let staffSession = false;
  let onTill: { id: string } | null = null;
  const switchUser = jasmine.createSpy('lock');

  function render(role: AppRole, width: number, outlet: {id:string;name:string} | null = null): ComponentFixture<RestaurantShellComponent> {
    membership.set({tenantId:'1',name:'Amber House',slug:'amber',role,permissions:[...ROLE_PERMISSIONS[role]]});
    setWidth(width);
    TestBed.configureTestingModule({
      imports: [RestaurantShellComponent],
      providers: [
        { provide: GuestOrdersService, useValue: guestOrders },
        { provide: NotificationService, useValue: { available: signal(false), sounds: { blocked: signal(false) } } },
        { provide: ReadyAlertsService, useValue: { readyCount: readyCount, readyMore: signal(false) } },
        provideRouter([{ path: 'live-tables', component: RouteStubComponent }, { path: 'pos', component: RouteStubComponent }, { path: 'ticket/session/:id', component: RouteStubComponent }, { path: 'setup', component: RouteStubComponent }, { path: 'setup/general', component: RouteStubComponent }]),
        PermissionService,
        { provide: PasskeyService, useValue: { available: () => Promise.resolve(false) } },
        { provide: TillService, useValue: { till: () => onTill } },
        { provide: TillLockService, useValue: { lock: switchUser } },
        {
          provide: OutletSelectionService,
          useValue: {
            selected: () => outlet,
            choices: () => outlet ? [outlet] : outletState.choices,
            loading: () => outletState.loading,
            loaded: () => outletState.loaded,
            blocked: () => false,
            error: () => outletState.error,
            opening: () => outletState.opening,
            choose: chooseOutlet,
            revalidate: async () => false,
          },
        },
        {
          provide: TenantService,
          useValue: {
            activeTenant: membership,
            loadUserTenants: jasmine.createSpy('loadUserTenants').and.resolveTo(undefined),
            tenants: restaurants
          }
        },
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: () => true,
            isStaffSession: () => staffSession,
            user: () => ({ id: 'owner', email: 'owner@restaurant.com', user_metadata: { full_name: 'Asha' } }),
            logout: jasmine.createSpy('logout').and.resolveTo(undefined)
          }
        }
      ]
    });
    const fixture = TestBed.createComponent(RestaurantShellComponent);
    fixture.detectChanges();
    return fixture;
  }

  beforeEach(() => {
    spyOn(window, 'setInterval').and.returnValue(0);
    outletState = noOutlet;
    restaurants.set([{ tenantId: '1' }]);
    chooseOutlet.calls.reset();
  });

  afterEach(() => {
    sessionStorage.removeItem(choiceKey);
    TestBed.resetTestingModule();
  });

  it('rechecks once when multiple access changes arrive during a pending permission read', async () => {
    const fixture = render('owner', 1440, {id:'main', name:'YatriDeskMain'});
    const load = TestBed.inject(TenantService).loadUserTenants as jasmine.Spy;
    const revision = TestBed.inject(RealtimeAccess).revision;
    const pending = fixture.componentInstance.refreshAccess();
    revision.set(1);
    fixture.detectChanges();
    revision.set(2);
    fixture.detectChanges();
    expect(load).toHaveBeenCalledTimes(1);
    await pending;
    await fixture.whenStable();
    expect(load).toHaveBeenCalledTimes(2);
  });

  it('keeps the workspace mounted once an outlet is selected', () => {
    const fixture = render('owner', 1440, {id:'main', name:'YatriDeskMain'});
    expect(fixture.nativeElement.querySelector('.outlet-prompt')).toBeNull();
    expect(fixture.nativeElement.querySelector('router-outlet')).not.toBeNull();
  });

  it('says which outlet is opening instead of asking for one', () => {
    outletState = { ...noOutlet, loading: true, loaded: false };
    const starting = render('waiter', 1440).nativeElement.querySelector('.outlet-prompt') as HTMLElement;
    expect(starting.textContent).toContain('Opening your workspace…');
    expect(starting.querySelector('button')).toBeNull();
    TestBed.resetTestingModule();
    outletState = { ...outletState, opening: 'Main hall' };
    const opening = render('waiter', 1440).nativeElement.querySelector('.outlet-prompt') as HTMLElement;
    expect(opening.textContent).toContain('Opening Main hall…');
  });

  it('asks staff with several outlets where they are working', () => {
    outletState = { ...noOutlet, choices: [{ id: 'main', name: 'Main hall' }, { id: 'roof', name: 'Rooftop' }] };
    const prompt = render('waiter', 1440).nativeElement.querySelector('.outlet-prompt') as HTMLElement;
    expect(prompt.querySelector('h1')?.textContent).toBe('Where are you working?');
    [...prompt.querySelectorAll('button')].find(button => button.textContent === 'Rooftop')?.click();
    expect(chooseOutlet).toHaveBeenCalledOnceWith('roof');
  });

  it('offers a retry when the outlet could not be opened', () => {
    outletState = { ...noOutlet, loaded: false, error: 'Unable to load outlets. Please retry.' };
    const prompt = render('waiter', 1440).nativeElement.querySelector('.outlet-prompt') as HTMLElement;
    expect(prompt.querySelector('[role=alert]')?.textContent).toContain('Unable to load outlets');
    expect(prompt.querySelector('button')?.textContent).toBe('Try again');
  });

  it('tells staff without an outlet to ask their owner', () => {
    const prompt = render('waiter', 1440).nativeElement.querySelector('.outlet-prompt') as HTMLElement;
    expect(prompt.textContent).toContain('Ask your owner to assign you an active outlet.');
  });

  it('offers Change my PIN only to someone signed in with a PIN', () => {
    for (const pin of [false, true]) {
      staffSession = pin;
      const fixture = render('waiter', 1440);
      (fixture.nativeElement.querySelector('[aria-label="Signed-in level"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('#desk-account-actions').textContent.includes('Change my PIN')).toBe(pin);
      fixture.destroy();
      TestBed.resetTestingModule();
    }
    staffSession = false;
  });

  it('offers Switch user only on a till', () => {
    for (const till of [null, { id: 't1' }]) {
      onTill = till;
      const fixture = render('waiter', 1440);
      (fixture.nativeElement.querySelector('[aria-label="Signed-in level"]') as HTMLButtonElement).click();
      fixture.detectChanges();
      const button = [...fixture.nativeElement.querySelectorAll('#desk-account-actions button')]
        .find(item => (item as HTMLElement).textContent?.includes('Switch user')) as HTMLButtonElement | undefined;
      expect(!!button).toBe(!!till);
      button?.click();
      fixture.destroy();
      TestBed.resetTestingModule();
    }
    expect(switchUser).toHaveBeenCalledTimes(1);
    onTill = null;
  });

  it('shows the outlet as plain text when there is nothing to choose between', () => {
    const header = render('waiter', 1440, { id: 'main', name: 'Main hall' }).nativeElement.querySelector('app-outlet-context-selector') as HTMLElement;
    expect(header.textContent).toContain('Main hall');
    expect(header.querySelector('select')).toBeNull();
  });

  it('offers to switch restaurant only to people who have several', () => {
    const fixture = render('owner', 1440, { id: 'main', name: 'Main hall' });
    fixture.componentInstance.accountOpen.set(true);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href="/select-tenant"]')).toBeNull();
    restaurants.set([{ tenantId: '1' }, { tenantId: '2' }]);
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('a[href="/select-tenant"]')?.textContent).toContain('Switch restaurant');
  });

  it('shows how many orders are ready to serve on the Kitchen link', () => {
    readyCount.set(null);
    const fixture = render('owner', 1440);
    const kitchen = fixture.nativeElement.querySelector('a[aria-label="Kitchen"]') as HTMLElement;
    expect(kitchen.querySelector('.nav-pill')).toBeNull();
    readyCount.set(2);
    fixture.detectChanges();
    expect(kitchen.querySelector('.nav-pill')?.textContent?.trim()).toBe('2 ready');
    readyCount.set(null);
  });

  it('tells staff on every page that guest orders are waiting, and only those who can accept them', () => {
    const fixture = render('waiter', 1440, {id:'main', name:'YatriDeskMain'});
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('a[aria-label="Guest orders"]')).toBeNull();
    guestOrders.enabled.set(true);
    guestOrders.orders.set([{ tableLabel: '7' }, { tableLabel: '7' }, { tableLabel: '9' }]);
    fixture.detectChanges();
    expect(root.querySelector('a[aria-label="Guest orders"] .nav-pill')?.textContent).toBe('3 new');
    expect(root.querySelector('.guest-order-alert')?.textContent).toContain('3 guest orders are waiting · Table 7, 9');
    guestOrders.canDecide.set(false);
    fixture.detectChanges();
    expect(root.querySelector('.guest-order-alert')).toBeNull();
    expect(root.querySelector('a[aria-label="Guest orders"]')).toBeNull();
    guestOrders.enabled.set(false); guestOrders.canDecide.set(true); guestOrders.orders.set([]);
  });

  it('does not poll access on pages that never connected live updates', () => {
    render('owner', 1440, {id:'main', name:'YatriDeskMain'});
    expect(window.setInterval).not.toHaveBeenCalled();
  });

  it('shows the Roles & Permissions entry to an owner', () => {
    const fixture = render('owner', 1440);
    const labels = [...fixture.nativeElement.querySelectorAll('nav .platform-link-label')].map(
      (node: Element) => node.textContent?.trim()
    );
    expect(labels).toEqual(['Today', 'Floor and tables', 'Take order', 'Kitchen', 'Print station', 'Bills', 'Due Amount', 'Shift close', 'Reports', 'Menu', 'Customers', 'Inventory', 'Team', 'Roles and permissions', 'Activity log', 'Setup']);
    expect(fixture.nativeElement.querySelectorAll('a[href="/setup"]').length).toBe(1);
    const header = fixture.nativeElement.querySelector('.desk-header');
    expect(header.textContent).toContain('Amber House');
    expect(header.textContent).toContain('Asha');
    expect(header.textContent).toContain('Owner');
  });

  it('navigates directly to Setup from the icon rail', async () => {
    const fixture = render('owner', 1000);
    const setup: HTMLAnchorElement = fixture.nativeElement.querySelector('[aria-label="Setup"]');
    expect(setup.getAttribute('href')).toBe('/setup');
    expect(setup.getAttribute('data-tooltip')).toBe('Setup');
    setup.click();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(TestBed.inject(Router).url).toBe('/setup');
    expect(fixture.nativeElement.querySelector('#setup-flyout')).toBeNull();
    expect(fixture.componentInstance.mode()).toBe('rail');
  });

  it('keeps Setup active on a child route', async () => {
    const fixture = render('owner', 1440);
    await TestBed.inject(Router).navigateByUrl('/setup/general');
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('[aria-label="Setup"]').classList).toContain('is-active');
  });

  it('folds Team, Roles and Setup under Admin away from those pages', () => {
    const fixture = render('owner', 1440);
    const toggle: HTMLButtonElement = fixture.nativeElement.querySelector('.platform-group-toggle');
    const group: HTMLElement = fixture.nativeElement.querySelector('#desk-admin-links');
    expect(toggle.getAttribute('aria-expanded')).toBe('false');
    expect(group.hidden).toBeTrue();
    toggle.click();
    fixture.detectChanges();
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(group.hidden).toBeFalse();
  });

  it('opens the Admin group on Setup and always shows it on the icon rail', async () => {
    const fixture = render('owner', 1440);
    await TestBed.inject(Router).navigateByUrl('/setup');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#desk-admin-links').hidden).toBeFalse();
    fixture.componentInstance.toggleSidebar();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.platform-group-toggle')).toBeNull();
    fixture.componentInstance.toggleAdmin();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('#desk-admin-links').hidden).toBeFalse();
  });

  it('closes the mobile drawer when Setup is selected', async () => {
    const fixture = render('owner', 700);
    fixture.nativeElement.querySelector('[aria-label="Open navigation"]').click();
    fixture.detectChanges();
    expect(fixture.componentInstance.navOpen()).toBeTrue();
    fixture.nativeElement.querySelector('[aria-label="Setup"]').click();
    await fixture.whenStable();
    expect(fixture.componentInstance.navOpen()).toBeFalse();
    expect(TestBed.inject(Router).url).toBe('/setup');
  });

  it('shows read-only Pantry and hides Setup from a staff user', () => {
    const fixture = render('staff', 1440);
    const labels = [...fixture.nativeElement.querySelectorAll('nav .platform-link-label')].map(
      (node: Element) => node.textContent?.trim()
    );
    expect(labels).toEqual(['Today', 'Menu', 'Inventory']);
    expect(fixture.nativeElement.querySelector('a[href="/setup"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/pos"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('a[href="/settings/roles"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.desk-header')?.textContent).toContain('Staff');
  });

  function navLabels(fixture: ComponentFixture<RestaurantShellComponent>): string[] {
    return [...fixture.nativeElement.querySelectorAll('nav .platform-link-label')].map((node: Element) => node.textContent?.trim() ?? '');
  }

  it('shows only Live Tables and Menu for a waiter on desktop', () => {
    const fixture = render('waiter', 1440);
    expect(navLabels(fixture)).toEqual(['Floor and tables', 'Menu']);
    expect(fixture.nativeElement.querySelector('a[href="/waiter"]')).toBeNull();
    expect(fixture.nativeElement.querySelector('.desk-header')?.textContent).toContain('Waiter');
  });

  it('uses the same waiter links in the mobile drawer and closes it on selection', async () => {
    const fixture = render('waiter', 360);
    fixture.nativeElement.querySelector('[aria-label="Open navigation"]').click();
    fixture.detectChanges();
    expect(navLabels(fixture)).toEqual(['Floor and tables', 'Menu']);
    fixture.nativeElement.querySelector('[aria-label="Floor and tables"]').click();
    await fixture.whenStable();
    expect(fixture.componentInstance.navOpen()).toBeFalse();
    expect(TestBed.inject(Router).url).toBe('/live-tables');
  });

  it('reacts to revoked grants and a changed role without deriving permissions from the label', () => {
    const fixture = render('waiter', 1440);
    membership.update(m => ({...m,permissions:['menu:read']}));
    fixture.detectChanges();
    expect(navLabels(fixture)).toEqual(['Menu']);
    membership.update(m => ({...m,permissions:[]}));
    fixture.detectChanges();
    expect(navLabels(fixture)).toEqual([]);
    membership.update(m => ({...m,role:'cashier',permissions:[...ROLE_PERMISSIONS.cashier]}));
    fixture.detectChanges();
    expect(navLabels(fixture)).toEqual(['Today','Floor and tables','Take order','Bills','Due Amount','Shift close','Menu']);
  });

  it('preserves manager navigation and adds Team for registering staff', () => {
    const fixture = render('manager', 1440);
    expect(navLabels(fixture)).toEqual(['Today','Floor and tables','Take order','Kitchen','Print station','Bills','Due Amount','Shift close','Menu','Customers','Inventory','Team']);
  });

  it('keeps the first and last links reachable on a short icon rail', () => {
    const fixture = render('owner', 1000);
    const sidebar: HTMLElement = fixture.nativeElement.querySelector('.platform-sidebar');
    const nav = sidebar.querySelector<HTMLElement>('.platform-nav')!;
    const links = nav.querySelectorAll<HTMLElement>('.platform-link');
    sidebar.style.height = '320px';
    expect(nav.scrollHeight).toBeGreaterThan(nav.clientHeight);
    nav.scrollTop = 0;
    expect(links[0].getBoundingClientRect().top).toBeGreaterThanOrEqual(nav.getBoundingClientRect().top);
    nav.scrollTop = nav.scrollHeight;
    const last = links[links.length - 1].getBoundingClientRect();
    expect(last.bottom).toBeLessThanOrEqual(nav.getBoundingClientRect().bottom + 1);
    expect(last.top).toBeGreaterThanOrEqual(nav.getBoundingClientRect().top);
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

  it('locks the sidebar to icons on the POS pages and restores it on other pages', async () => {
    const fixture = render('owner', 1440, { id: 'o', name: 'Main hall' });
    const router = TestBed.inject(Router);
    for (const url of ['/pos?mode=takeaway', '/ticket/session/s1?outlet=o']) {
      await router.navigateByUrl(url);
      fixture.detectChanges();
      expect(fixture.componentInstance.mode()).toBe('rail');
      expect(fixture.nativeElement.querySelector('.sidebar-edge')).toBeNull();
      fixture.componentInstance.toggleSidebar();
      expect(fixture.componentInstance.mode()).toBe('rail');
    }
    expect(sessionStorage.getItem(choiceKey)).toBeNull();

    await router.navigateByUrl('/live-tables');
    fixture.detectChanges();
    expect(fixture.componentInstance.mode()).toBe('full');
    expect(fixture.nativeElement.querySelector('[aria-label="Collapse navigation"]')).not.toBeNull();
  });

  it('keeps the drawer and its menu button on a phone POS page', async () => {
    const fixture = render('owner', 700, { id: 'o', name: 'Main hall' });
    await TestBed.inject(Router).navigateByUrl('/ticket/session/s1?outlet=o');
    fixture.detectChanges();
    expect(fixture.componentInstance.mode()).toBe('drawer');
    fixture.nativeElement.querySelector('header [aria-label="Open navigation"]').click();
    expect(fixture.componentInstance.navOpen()).toBeTrue();
  });

  it('opens sign out from the signed-in level', () => {
    const fixture = render('owner', 1000);
    expect(fixture.nativeElement.querySelector('#desk-account-actions button')).toBeNull();

    fixture.nativeElement.querySelector('[aria-label="Signed-in level"]').click();
    fixture.detectChanges();

    const signOut: HTMLButtonElement = fixture.nativeElement.querySelector('#desk-account-actions button');
    expect(signOut.textContent?.trim()).toBe('Sign out');
    signOut.click();
    expect(TestBed.inject(AuthService).logout).toHaveBeenCalled();
  });
});
