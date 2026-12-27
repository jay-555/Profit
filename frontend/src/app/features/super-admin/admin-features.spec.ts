import { ACTION_KEYS, FEATURES, PRESETS, accessSummary, describeActions, toggleAction, toggleFeature } from './admin-features';

describe('admin features', () => {
  const orders = FEATURES.find(item => item.name === 'Orders')!;
  const menu = FEATURES.find(item => item.name === 'Menu')!;

  it('lists each permission once', () => {
    expect(new Set(ACTION_KEYS).size).toBe(ACTION_KEYS.length);
    expect(FEATURES.length).toBe(12);
  });

  it('closes a feature when its first action goes and opens it when another is added', () => {
    expect([...toggleAction(orders, 'orders:read', new Set(orders.actions.map(a => a.key)))]).toEqual([]);
    expect(toggleAction(orders, 'orders:cancel', new Set())).toEqual(new Set(['orders:read', 'orders:cancel']));
    expect(toggleAction(orders, 'orders:cancel', new Set(['orders:read', 'orders:cancel']))).toEqual(new Set(['orders:read']));
  });

  it('switches a partly open feature off, then fully on', () => {
    const off = toggleFeature(menu, new Set(['menu:read', 'reports:read']));
    expect(off).toEqual(new Set(['reports:read']));
    expect(toggleFeature(menu, off).size).toBe(4);
  });

  it('names a whole feature or the actions in it', () => {
    expect(describeActions(new Set(['reports:read', 'menu:manage']), () => false))
      .toEqual(['Reports', 'Menu: Add and edit dishes and prices']);
    expect(describeActions(new Set(['menu:read']), item => item === menu)).toEqual(['Menu']);
  });

  it('sums up access for the list', () => {
    expect(accessSummary([...ACTION_KEYS, 'tenant:read']).label).toBe('Full access');
    const view = accessSummary([...PRESETS[2].keys]);
    expect(view.label).toBe('11 of 12 features');
    expect(view.off).toBe('Setup');
    expect(view.limited).toContain('Orders');
    expect(view.limited).not.toContain('Reports');
  });
});
