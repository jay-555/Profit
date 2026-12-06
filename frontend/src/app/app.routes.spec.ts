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
