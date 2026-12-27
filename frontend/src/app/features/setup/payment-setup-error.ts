import { HttpErrorResponse } from '@angular/common/http';
import { TimeoutError } from 'rxjs';

type PaymentTarget = 'Cashfree' | 'Razorpay' | 'Outlet settings';

/** Only use server details to identify known errors. Never display raw provider responses. */
export function paymentSetupError(error: unknown, target: PaymentTarget): string {
  if (error instanceof TimeoutError) return 'This is taking longer than expected. Refresh the status before trying again.';
  const response = error instanceof HttpErrorResponse ? error : null;
  const detail = String(response?.error?.detail ?? response?.error?.message ?? '');
  const status = response?.status;
  if (status === 0) return 'We couldn’t reach the server. Check your connection and try again.';
  if (status === 401) return 'Your session has expired. Sign in again to manage payments.';
  if (status === 429) return 'Too many attempts. Wait a minute before trying again.';
  if (target === 'Cashfree') {
    if (/email.*match/i.test(detail)) return 'The merchant uses another email. Cancel this form and choose Connect with OAuth to sign in with that account.';
    if (/disabled onboarding links|feature_not_enabled/i.test(detail)) return 'Cashfree has disabled KYC links for this test account. Link an active merchant or ask Cashfree to enable onboarding.';
    if (/must both be active|pending_kyc|not yet active/i.test(detail)) return 'In Cashfree Test, check that both the merchant and payment gateway are active. Complete any pending verification, then try again.';
    if (/different merchant/i.test(detail)) return 'Cashfree returned a different merchant. Check the merchant ID before trying again.';
    if (/merchant id/i.test(detail) && (status === 400 || status === 404)) return 'Check the merchant ID in Cashfree Test → Merchants and enter it again.';
    if (/already (assigned|linked|connected)/i.test(detail)) return 'That merchant is already linked. Check the selected restaurant or contact support.';
  }
  if (target === 'Razorpay' && /test keys|key secret|key id/i.test(detail)) {
    return 'Razorpay couldn’t verify the test keys. Ask your administrator to check the key ID and secret for this restaurant.';
  }
  if (status === 403) return 'You don’t have permission to change these settings. Ask the restaurant owner for help.';
  if (status === 409) return 'These settings conflict with the current account. Reload the page and check the connection before trying again.';
  if (target === 'Outlet settings') return 'We couldn’t save these payment methods. Check your entries and try again.';
  return `We couldn’t verify the ${target} connection. Refresh the status before trying again. If this continues, contact support.`;
}
