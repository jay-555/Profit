import { deskLandingPath } from './desk-access';
import { ROLE_PERMISSIONS } from '../models/rbac.models';

describe('Restaurant landing paths', () => {
  it('selects the operational workspace for each restaurant role', () => {
    expect(deskLandingPath('manager', ROLE_PERMISSIONS.manager)).toBe('/live-tables');
    expect(deskLandingPath('waiter', ROLE_PERMISSIONS.waiter)).toBe('/live-tables');
    expect(deskLandingPath('cashier', ROLE_PERMISSIONS.cashier)).toBe('/pos');
    expect(deskLandingPath('kitchen_staff', ROLE_PERMISSIONS.kitchen_staff)).toBe('/kitchen');
    expect(deskLandingPath('accountant', ROLE_PERMISSIONS.accountant)).toBe('/billing/history');
    expect(deskLandingPath('owner', ROLE_PERMISSIONS.owner)).toBe('/');
  });
  it('never derives grants from role names', () => {
    expect(deskLandingPath('cashier', [])).toBe('/unauthorized');
    expect(deskLandingPath('cashier', ['billing:read'])).toBe('/billing/history');
    expect(deskLandingPath('waiter', ['tenant:read'])).toBe('/unauthorized');
    expect(deskLandingPath('waiter', ['menu:read'])).toBe('/menu');
    expect(deskLandingPath('waiter', ['tables:read'])).toBe('/live-tables');
    expect(deskLandingPath('waiter', ['billing:read'])).toBe('/unauthorized');
  });
});
