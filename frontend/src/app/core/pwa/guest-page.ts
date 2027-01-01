/** The menu a guest opens from a table's QR code. */
export function isGuestPage(path: string): boolean { return /^\/q\//.test(path); }

/** Takes away what would let a guest install the staff app. */
export function hideInstallFromGuests(doc: Document, path: string): void {
  if (isGuestPage(path)) doc.querySelectorAll('[data-install]').forEach(element => element.remove());
}
