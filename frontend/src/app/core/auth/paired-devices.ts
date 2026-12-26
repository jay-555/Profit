/**
 * Device pairings held by this browser. Employee codes repeat between restaurants and can be changed,
 * so a pairing is not tied to a code: the server picks the person whose pairing matches.
 */
const LIST_KEY = 'profit.staff.devices';
const CODE_KEY = 'profit.staff.device.';
/** The server accepts one device and twenty others. */
const LIMIT = 21;

function storedList(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(LIST_KEY) ?? '[]');
    return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  } catch { return []; }
}

/** The pairings to offer for a code, the one last used with it first. */
export function pairedDevices(employeeId: string): string[] {
  try {
    const perCode = Object.keys(localStorage).filter(key => key.startsWith(CODE_KEY)).map(key => localStorage.getItem(key));
    const all = [localStorage.getItem(CODE_KEY + employeeId), ...storedList(), ...perCode];
    return [...new Set(all.filter((item): item is string => !!item))].slice(0, LIMIT);
  } catch { return []; }
}

export function rememberDevice(employeeId: string, device: string): void {
  try {
    localStorage.setItem(CODE_KEY + employeeId, device);
    localStorage.setItem(LIST_KEY, JSON.stringify([device, ...storedList().filter(item => item !== device)].slice(0, LIMIT)));
  } catch { /* Sign-in still works; this browser will need a setup code next time. */ }
}
