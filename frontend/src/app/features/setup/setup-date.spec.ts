import { formatSetupDate, parseSetupDate } from './setup-date';

describe('Setup date entry', () => {
  it('round-trips dates without shifting the calendar day', () => {
    expect(parseSetupDate('29/02/2028')).toBe('2028-02-29');
    expect(formatSetupDate('2026-12-25')).toBe('25/12/2026');
    expect(parseSetupDate('31/03/2027')).toBe('2027-03-31');
    expect(parseSetupDate('01/04/2027')).toBe('2027-04-01');
  });

  it('rejects malformed and impossible calendar dates', () => {
    for (const invalid of ['29/02/2027', '31/04/2027', '30/00/2027', '01/01/0000', '2027-04-01']) {
      expect(parseSetupDate(invalid)).withContext(invalid).toBeNull();
    }
  });
});
