import { AuditEntry, CATEGORIES, facts, roleName, whatHappened, whoDidIt } from './audit-entry';

/** Spreadsheets run a cell that starts like a formula, and staff and guests can type names and reasons. */
function cell(value: string | number | null): string {
  let text = String(value ?? '');
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Year first, so the column sorts by time as text too. */
const indiaTime = (at: string) => new Date(Date.parse(at) + 330 * 60_000).toISOString().slice(0, 19).replace('T', ' ');

/** The log as a spreadsheet file, in the same words as the page. */
export function auditCsv(entries: AuditEntry[], platform: boolean): string {
  const head = ['Entry number', 'Date and time (India)', 'Type', 'What happened', 'About', 'Who', 'Role', ...(platform ? ['Restaurant'] : []),
    'Outlet', 'Details', 'Reason', 'Device', 'Customer record', 'Copied from older history'];
  const rows = entries.map(entry => [
    entry.id, indiaTime(entry.at), CATEGORIES.find(c => c.key === entry.category)?.name ?? entry.category, whatHappened(entry), entry.subjectName,
    whoDidIt(entry), entry.actorRole ? roleName(entry.actorRole) : '', ...(platform ? [entry.tenantName] : []),
    entry.outletName ?? (entry.tenantId ? 'Whole restaurant' : ''), facts(entry).map(fact => `${fact.name}: ${fact.value}`).join('; '),
    entry.reason, entry.device, String(entry.details?.['customerId'] ?? ''), entry.imported ? 'Yes' : ''
  ]);
  // Excel reads the rupee sign and Indian names correctly only with the mark in front.
  return '\uFEFF' + [head, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
}
