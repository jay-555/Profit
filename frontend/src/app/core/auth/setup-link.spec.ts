import { readSetupLink, setupLink } from './setup-link';

describe('setup link', () => {
  const person = { mobile: '98765 43210', employeeId: 'W04', setupCode: 'ABCD1234ABCD1234', newDevice: false, newPinDigits: null };
  const fragment = (link: string) => decodeURIComponent(new URL(link).hash.slice(1));

  it('carries the code behind the # so it is never sent to a server', () => {
    const link = new URL(setupLink('https://app.example.com', person));
    expect(link.pathname + link.search).toBe('/login');
    expect(readSetupLink(link.hash.slice(1))).toEqual({ signInName: '9876543210', setupCode: 'ABCD1234ABCD1234', newDevice: false, choose: null });
  });

  it('keeps a + in the number, and falls back to the employee ID', () => {
    expect(readSetupLink(fragment(setupLink('https://a.example', { ...person, mobile: '+919876543210', newDevice: true }))))
      .toEqual({ signInName: '+919876543210', setupCode: 'ABCD1234ABCD1234', newDevice: true, choose: null });
    expect(readSetupLink(fragment(setupLink('https://a.example', { ...person, mobile: '' })))?.signInName).toBe('W04');
  });

  it('says how long a PIN to choose, and only 4 or 6', () => {
    expect(readSetupLink(fragment(setupLink('https://a.example', { ...person, newPinDigits: 4 })))?.choose).toBe(4);
    expect(readSetupLink('setup=ABCD1234&as=W04&choose=1')?.choose).toBeNull();
  });

  it('ignores anything else after the #', () => {
    for (const other of [null, '', 'section', 'setup=ABCD', 'setup=<b>&as=W04', 'setup=ABCD1234&as=' + 'x'.repeat(40)]) {
      expect(readSetupLink(other)).toBeNull();
    }
  });
});
