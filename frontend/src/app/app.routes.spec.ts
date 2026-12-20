import { routes } from './app.routes';

describe('Setup route configuration', () => {
  const desk = routes.find(route => route.path === '' && route.children)!;
  const setup = desk.children!.find(route => route.path === 'setup')!;

  it('loads a hub while retaining the protected setup parent', () => {
    expect(setup.canActivate?.length).toBe(1);
    expect(setup.canActivateChild?.length).toBe(1);
    expect(desk.children!.find(route => route.path === '')?.canActivate?.length).toBe(2);
    const hub = setup.children!.find(route => route.path === '')!;
    expect(hub.loadComponent).toBeDefined();
    expect(hub.redirectTo).toBeUndefined();
  });

  it('retains existing general and table destinations and redirects legacy links', () => {
    expect(setup.children!.find(route => route.path === 'general')?.loadComponent).toBeDefined();
    expect(setup.children!.find(route => route.path === 'outlets')?.loadComponent).toBeDefined();
    expect(setup.children!.find(route => route.path === 'billing')?.loadComponent).toBeDefined();
    expect(setup.children!.find(route => route.path === 'tables')?.loadComponent).toBeDefined();
    expect(setup.children!.find(route => route.path === 'menu')?.redirectTo).toBe('/menu/settings');
    expect(desk.children!.find(route => route.path === 'menu/settings')?.data?.['menuSettings']).toBeTrue();
    expect(desk.children!.find(route => route.path === 'menu/settings')?.canActivate?.length).toBe(2);
    expect(desk.children!.find(route => route.path === 'settings')?.redirectTo).toBe('setup/general');
  });
});

describe('Waiter route configuration', () => {
  const desk = routes.find(route => route.path === '' && route.children)!;
  it('protects both future waiter routes while retaining shared POS and order routes', () => {
    expect(desk.canActivate?.length).toBe(2);
    const waiter = desk.children!.find(route => route.path === 'waiter')!;
    const session = desk.children!.find(route => route.path === 'waiter/session/:sessionId')!;
    expect(waiter.canActivate?.length).toBe(1);
    expect(session.canActivate?.length).toBe(2); // ticket redirect first, then the waiter guard
    expect(session.runGuardsAndResolvers).toBe('always');
    expect(session.canDeactivate?.length).toBe(1);
    expect(session.data?.['pos']).toBeFalse();
    expect(desk.children!.find(route => route.path === 'pos/session/:sessionId')?.data?.['pos']).toBeTrue();
    expect(desk.children!.find(route => route.path === 'orders/session/:sessionId')?.canActivate?.length).toBe(3);
    expect(desk.children!.find(route => route.path === 'live-tables')?.canActivate?.length).toBe(2);
  });
});
