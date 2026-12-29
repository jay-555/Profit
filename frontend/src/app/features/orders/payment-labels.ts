/** Stable numeric wire order from PaymentMethod. */
export const paymentLabels = ['Cash','UPI','Debit card','Credit card','Due Amount','Bank transfer','Card','Net banking','Wallet','Online payment','Other'];

/** "Other: Paytm wallet" for a payment that says what it was, else the plain name. */
export function paymentName(method: number, note?: string | null): string {
  const label = paymentLabels[method] ?? 'Payment';
  return note?.trim() ? `${label}: ${note.trim()}` : label;
}

const CODES: Record<string, string> = {
  cash: 'Cash', upi: 'UPI', debit_card: 'Debit card', credit_card: 'Credit card', due: 'Due Amount', bank_transfer: 'Bank transfer',
  card: 'Card', netbanking: 'Net banking', wallet: 'Wallet', other_gateway: 'Online payment', other: 'Other',
};
/** Staff-facing name for a payment type as reports send it, such as "debit_card" or "other: Paytm wallet". */
export function paymentCodeLabel(code: string): string {
  return CODES[code] ?? (code.startsWith('other: ') ? 'Other: ' + code.slice(7) : code);
}
