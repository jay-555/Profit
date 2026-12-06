import { check, progress, SetupStep } from './onboarding-progress';
describe('Onboarding progress', () => {
  const step = (status: SetupStep['status']): SetupStep => ({title:'Test',description:'',route:'/',status});
  it('counts only verified complete steps', () => expect(progress([step('complete'),step('unknown'),step('incomplete')])).toBe(33));
  it('handles empty steps', () => expect(progress([])).toBe(0));
  it('distinguishes missing configuration from failed requests', async () => {
    expect(await check(async () => false)).toBe('incomplete');
    expect(await check(async () => { throw new Error('offline'); })).toBe('unknown');
    expect(await check(async () => true)).toBe('complete');
  });
});
