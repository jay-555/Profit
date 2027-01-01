/** One old and new value from a menu or settings entry, in plain words. */
export interface Change { name: string; value: string }

const FIELDS: Record<string, string> = {
  base_price: 'Price', price_override: 'Price at this outlet', cost_price: 'Cost price', is_available: 'Available', is_active: 'Active',
  active: 'Active', is_enabled: 'Offered at this outlet', is_open_price: 'Price typed at billing', is_bestseller: 'Bestseller',
  prep_time_minutes: 'Preparation time (minutes)', tax_category: 'Tax category', dietary_type: 'Food type', sku: 'SKU', label: 'Table name',
  min_selections: 'Least a guest picks', max_selections: 'Most a guest picks',
  cgst_bps: 'CGST', sgst_bps: 'SGST', igst_bps: 'IGST', price_mode: 'Menu prices', treatment: 'GST treatment', is_approved: 'Approved',
  gst_number: 'GST number', fssai_number: 'FSSAI number', gst_scheme: 'GST scheme', tax_mode: 'Menu prices', pan: 'PAN', pincode: 'PIN code',
  customer_capture: 'Ask for customer details', discount_bps: 'Discount', discount_minor: 'Discount',
  min_subtotal_minor: 'Smallest bill', discount_min_subtotal_minor: 'Smallest bill',
  bill_round_to_rupee: 'Round bills to the rupee', cashier_discount_limit_bps: 'Largest cashier discount',
  cashier_discount_cap_minor: 'Largest cashier discount amount', bill_dues_enabled: 'Pay later allowed',
  loyalty_enabled: 'Loyalty points', loyalty_spend_per_point_minor: 'Spend for one point', loyalty_point_value_minor: 'Value of one point',
  loyalty_min_redeem_points: 'Fewest points to use', loyalty_max_redeem_bps: 'Most of a bill paid with points',
  payment_cash: 'Cash', payment_upi: 'UPI', payment_debit_card: 'Debit card', payment_credit_card: 'Credit card', payment_other: 'Other payments', Upi: 'UPI',
  Online: 'Online payments', Inherit: 'Same as the restaurant', Payee: 'Pays to', merchant: 'Account ID',
  receipt_paper_width: 'Paper width (mm)', receipt_show_gstin: 'Show GST number', receipt_show_fssai: 'Show FSSAI number'
};
const DAYS = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
export const rupees = (amount: number) => amount.toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: Number.isInteger(amount) ? 0 : 2 });

const sentence = (text: string) => { const words = text.replace(/_/g, ' ').trim(); return words.charAt(0).toUpperCase() + words.slice(1); };
const nameOf = (field: string) => FIELDS[field]
  ?? sentence(field.replace(/^receipt_/, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_(bps|minor)$/, '').toLowerCase());

function show(field: string, value: unknown): string {
  if (value === null || value === undefined || value === '') return 'none';
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'number') {
    if (field.endsWith('_bps')) return `${value / 100}%`;
    if (field.endsWith('_minor')) return rupees(value / 100);
    if (/(^|_)price(_override)?$/.test(field)) return rupees(value);
    return String(value);
  }
  if (typeof value !== 'string') return JSON.stringify(value);
  // Codes such as intra_state read as words; names and addresses stay exactly as typed.
  return /^(treatment|price_mode|tax_mode|gst_scheme|dietary_type|customer_capture|receipt_(header_align|text_size))$/.test(field)
    ? sentence(value).toLowerCase() : value;
}

/**
 * Reads an entry's `changes`, saved as {"base_price": [180, 200]}. Something added or removed has one side only, so it
 * shows plain values; anything else shows both.
 */
export function changesOf(action: string, details: Record<string, unknown> | null): Change[] {
  const saved = details?.['changes'];
  if (!saved || typeof saved !== 'object') return [];
  let pairs = Object.entries(saved as Record<string, unknown>).filter((pair): pair is [string, [unknown, unknown]] => Array.isArray(pair[1]));
  if (action.startsWith('opening_hours.')) {
    pairs.sort(([a], [b]) => DAYS.indexOf(a) - DAYS.indexOf(b));
    // The settings page keeps one set of hours for the whole week.
    if (pairs.length === 7 && pairs.every(([, days]) => String(days) === String(pairs[0][1]))) pairs = [['every_day', pairs[0][1]]];
  }
  const oneSided = action.endsWith('.added') ? 1 : action.endsWith('.removed') ? 0 : null;
  return pairs.flatMap(([field, both]) => {
    if (field === 'photo') return [{ name: 'Photo', value: both[0] == null ? 'added' : both[1] == null ? 'removed' : 'changed' }];
    if (oneSided === null) return [{ name: nameOf(field), value: `${show(field, both[0])} before, ${show(field, both[1])} now` }];
    const only = both[oneSided];
    return only === null || only === '' ? [] : [{ name: nameOf(field), value: show(field, only) }];
  });
}
