import { countedMinor } from './shift-close.component';

describe('Shift close cash count', () => {
  it('converts a counted drawer to paise and rejects incomplete amounts', () => {
    expect(countedMinor('98.00')).toBe(9800);
    expect(countedMinor('0')).toBe(0);
    expect(countedMinor('98.001')).toBeNull();
    expect(countedMinor('-1')).toBeNull();
  });
});
