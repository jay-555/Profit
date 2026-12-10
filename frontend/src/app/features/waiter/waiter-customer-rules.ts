import { DiningCustomer } from '../../core/tenant/live-tables.service';

// Mirrors DiningCustomerRules on the server; server validation remains authoritative.
export function normalizeWaiterCustomer(phone: string, name: string): DiningCustomer | null {
  if (!phone.trim() || phone.length > 40) return null;
  const raw = phone.trim(), body = raw.startsWith('+') ? raw.slice(1) : raw;
  if (/[^0-9 ()-]/.test(body)) return null;
  const digits = body.replace(/[^0-9]/g, '');
  const normalizedName = name.trim();
  if (normalizedName.length > 120 || /[\x00-\x1f\x7f-\x9f]/.test(normalizedName)) return null;
  let normalizedPhone: string;
  if (digits.length === 10 && !raw.startsWith('+')) normalizedPhone = '+91' + digits;
  else {
    if (!raw.startsWith('+') && (digits.length !== 12 || !digits.startsWith('91'))) return null;
    if (digits.length < 8 || digits.length > 15 || digits.startsWith('0')) return null;
    normalizedPhone = '+' + digits;
  }
  return {phone:normalizedPhone,name:normalizedName || null};
}
