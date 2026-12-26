const EMPLOYEE_ID_KEY = 'profit.staff.last-employee';

/** The employee ID last used with a PIN on this browser, or '' when the last sign-in was by email. */
export function lastEmployeeId(): string {
  try { return localStorage.getItem(EMPLOYEE_ID_KEY) ?? ''; } catch { return ''; }
}

export function rememberEmployeeId(employeeId: string): void {
  try { localStorage.setItem(EMPLOYEE_ID_KEY, employeeId); } catch { /* Sign-in still works when storage is blocked. */ }
}

export function forgetEmployeeId(): void {
  try { localStorage.removeItem(EMPLOYEE_ID_KEY); } catch { /* Nothing was remembered. */ }
}
