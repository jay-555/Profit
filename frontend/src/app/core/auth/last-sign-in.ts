const EMPLOYEE_ID_KEY = 'profit.staff.last-employee';
const PIN_DIGITS_KEY = 'profit.staff.pin-digits';

/** The employee ID last used with a PIN on this browser, or '' when the last sign-in was by email. */
export function lastEmployeeId(): string {
  try { return localStorage.getItem(EMPLOYEE_ID_KEY) ?? ''; } catch { return ''; }
}

/** How long that person's PIN is, so the last digit signs them in. Null when not known. */
export function lastPinDigits(): number | null {
  try {
    const digits = Number(localStorage.getItem(PIN_DIGITS_KEY));
    return digits === 4 || digits === 6 ? digits : null;
  } catch { return null; }
}

export function rememberEmployeeId(employeeId: string, pinDigits: number): void {
  try {
    localStorage.setItem(EMPLOYEE_ID_KEY, employeeId);
    localStorage.setItem(PIN_DIGITS_KEY, String(pinDigits));
  } catch { /* Sign-in still works when storage is blocked. */ }
}

export function forgetPinDigits(): void {
  try { localStorage.removeItem(PIN_DIGITS_KEY); } catch { /* Nothing was remembered. */ }
}

export function forgetEmployeeId(): void {
  forgetPinDigits();
  try { localStorage.removeItem(EMPLOYEE_ID_KEY); } catch { /* Nothing was remembered. */ }
}
