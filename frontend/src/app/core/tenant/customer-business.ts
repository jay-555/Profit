/**
 * The business a customer wants on their GST bill: all three fields, or none. The server sends no object at all until its
 * customer_gstin database update is applied; screens then hide GST details.
 */
export interface CustomerBusiness { gstin: string | null; name: string | null; address: string | null }
export interface CustomerBusinessEdit { gstin: string; name: string; address: string }
export const BUSINESS_NAME_MAX = 200;
export const BUSINESS_ADDRESS_MAX = 300;

const characters = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const oneLine = (text: string) => text.trim().split(/\s+/).join(' ');

/** Checks the GSTIN format and its last character, which catches most typing mistakes. Mirrors the server. */
export function validGstin(value: string): boolean {
  if (!/^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/.test(value)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const product = characters.indexOf(value[i]) * (i % 2 ? 2 : 1);
    sum += Math.floor(product / 36) + product % 36;
  }
  return value[14] === characters[(36 - sum % 36) % 36];
}

/** Capital letters without spaces, and names on one line, as the server saves them. */
export function cleanBusiness(edit: CustomerBusinessEdit): CustomerBusiness {
  return { gstin: edit.gstin.replace(/\s+/g, '').toUpperCase() || null, name: oneLine(edit.name) || null, address: oneLine(edit.address) || null };
}

/** The first problem with the details, or '' when the server will accept them. All blank removes them. */
export function businessError(edit: CustomerBusinessEdit): string {
  const { gstin, name, address } = cleanBusiness(edit);
  if (!gstin && !name && !address) return '';
  if (!gstin || !validGstin(gstin)) return 'This GSTIN is not valid. Check all 15 characters.';
  if (!name || name.length > BUSINESS_NAME_MAX) return `Enter the business name, up to ${BUSINESS_NAME_MAX} characters.`;
  if (!address || address.length < 5 || address.length > BUSINESS_ADDRESS_MAX) return `Enter the business address, 5 to ${BUSINESS_ADDRESS_MAX} characters.`;
  return '';
}

/** Null when the server does not support GST details or sent something unexpected. */
export function readBusiness(raw: unknown): CustomerBusiness | null {
  if (!raw || typeof raw !== 'object') return null;
  const text = (key: string) => { const v = (raw as Record<string, unknown>)[key]; return typeof v === 'string' && v.trim() ? v : null; };
  return { gstin: text('gstin'), name: text('name'), address: text('address') };
}
