import { deskPathAfterSetup } from './restaurant-setup.models';

describe('deskPathAfterSetup', () => {
  it('sends an owner with unfinished setup to the setup page', () => {
    expect(deskPathAfterSetup('owner', { isComplete: false })).toBe('/setup');
  });

  it('sends an owner who already finished setup to the desk', () => {
    expect(deskPathAfterSetup('owner', { isComplete: true })).toBe('/');
  });

  it('sends other roles to the desk even when setup is unfinished', () => {
    expect(deskPathAfterSetup('staff', { isComplete: false })).toBe('/');
  });
});
