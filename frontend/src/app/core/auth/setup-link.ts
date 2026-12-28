/** What a scanned setup code fills in on the sign-in page. A PIN is never part of it. */
export interface SetupDetails { signInName: string; setupCode: string; newDevice: boolean;
  /** Length of the first PIN they choose, when they have no temporary PIN to enter. The server has the last word. */
  choose: 4 | 6 | null; }

/** The details follow a #, which browsers keep to themselves, so the code never reaches a server's log. */
export function setupLink(origin: string, setup: { mobile: string; employeeId: string; setupCode: string; newDevice: boolean; newPinDigits: number | null }): string {
  const details = new URLSearchParams({ setup: setup.setupCode, as: setup.mobile.replace(/\s/g, '') || setup.employeeId });
  if (setup.newDevice) details.set('device', 'new');
  if (setup.newPinDigits) details.set('choose', String(setup.newPinDigits));
  return `${origin}/login#${details}`;
}

export function readSetupLink(fragment: string | null): SetupDetails | null {
  // The router has already decoded this once, so a + here is the one in +91 and never a space.
  const details = new URLSearchParams((fragment ?? '').replace(/\+/g, '%2B'));
  const setupCode = details.get('setup')?.trim() ?? '';
  const choose = details.get('choose');
  const signInName = details.get('as')?.trim() ?? '';
  if (!/^[A-Z0-9]{1,64}$/i.test(setupCode) || !/^[+A-Z0-9()-]{2,20}$/i.test(signInName)) return null;
  return { signInName, setupCode, newDevice: details.get('device') === 'new', choose: choose === '4' ? 4 : choose === '6' ? 6 : null };
}
