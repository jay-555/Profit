/** A sales return and its credit note, with the words shown on screen, on paper and in reports. */
export interface ReturnableLine { billLineId: string; orderItemId: string; name: string; quantity: number; share: boolean; returned: number; totalMinor: number; amounts: number[]; }
export interface CreditNoteLine { billLineId: string; orderItemId: string; name: string; quantity: number; taxableMinor: number; totalMinor: number; taxComponents: { code: string; rateBps: number; amountMinor: number }[]; }
export interface CreditNote {
  id: string; creditNoteNumber: string; createdAt: string; reasonCode: string; note: string | null; refundMethod: string;
  taxableMinor: number; taxMinor: number; roundingMinor: number; totalMinor: number; lines: CreditNoteLine[];
}
export interface ReturnView {
  billId: string; billNumber: string; issuedAt: string; totalMinor: number; roundingMinor: number; refundableMinor: number;
  blocked: string | null; refundMethod: string; lines: ReturnableLine[]; returns: CreditNote[];
}

export const RETURN_NOTE_MAX = 100;
/** Why a dish came back. The server keeps the same list. */
export const RETURN_REASONS: readonly { code: string; label: string }[] = [
  { code: 'wrong_dish', label: 'Wrong dish served' }, { code: 'quality', label: 'Food quality' }, { code: 'not_delivered', label: 'Not delivered' },
  { code: 'billed_by_mistake', label: 'Billed by mistake' }, { code: 'guest_changed_mind', label: 'Guest changed their mind' }, { code: 'other', label: 'Other' }];
export const REFUND_WAYS: readonly { code: string; label: string }[] = [
  { code: 'cash', label: 'Cash' }, { code: 'upi', label: 'UPI' }, { code: 'card', label: 'Card' }, { code: 'other', label: 'Other' }];
export const returnReason = (code: string) => RETURN_REASONS.find(r => r.code === code)?.label ?? 'Other';
export const refundWay = (code: string) => REFUND_WAYS.find(w => w.code === code)?.label ?? 'Other';
