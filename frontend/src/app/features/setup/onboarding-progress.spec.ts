import { check, progress, SetupStep, readiness, nextStep } from './onboarding-progress';
describe('Onboarding progress', () => {
  const step = (status: SetupStep['status']): SetupStep => ({title:'Test',description:'',route:'/',status});
  it('counts only verified complete steps', () => expect(progress([step('complete'),step('unknown'),step('incomplete')])).toBe(33));
  it('does not treat unknown checks as ready', () => { expect(readiness([step('complete'),step('unknown')])).toBe('unknown'); expect(readiness([])).toBe('unknown'); });
  it('prioritizes known missing configuration', () => { const missing = step('incomplete'); expect(nextStep([step('unknown'),missing])).toBe(missing); expect(readiness([missing,step('unknown')])).toBe('incomplete'); });
  it('recognizes all complete checks', () => { expect(readiness([step('complete')])).toBe('complete'); expect(nextStep([step('complete')])).toBeUndefined(); });
  it('handles empty steps', () => expect(progress([])).toBe(0));
  it('distinguishes missing configuration from failed requests', async () => {
    expect(await check(async () => false)).toBe('incomplete');
    expect(await check(async () => { throw new Error('offline'); })).toBe('unknown');
    expect(await check(async () => true)).toBe('complete');
  });
});
