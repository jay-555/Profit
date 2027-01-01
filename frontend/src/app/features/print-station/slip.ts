/** What the print station needs to put one kitchen slip on paper. Mirrors the API's print queue. */
export interface SlipLine { quantity: number; name: string; variant: string | null; notes: string | null; modifiers: string[]; }
export interface PrintSlip {
  jobId: string; kind: 'kot' | 'cancelled' | string; attempt: number; ticketId: string; kotNumber: number;
  stationName: string; tables: string; createdAt: string; lines: SlipLine[]; waiterName?: string | null; guestQr?: boolean;
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
/** Dine-in slips still say Table; takeaway and delivery already carry their own label. */
export function slipPlace(tables: string): string {
  const place = (tables || '').trim();
  if (!place) return 'Table -';
  return /^(token|takeaway|delivery)\b/i.test(place) ? place : 'Table ' + place;
}

/** Reads the queue reply, dropping anything that is not a complete slip so a bad row never reaches the printer. */
export function validSlips(raw: unknown): PrintSlip[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((s): s is PrintSlip => {
    const x = s as PrintSlip;
    return !!x && typeof x.jobId === 'string' && typeof x.kind === 'string' && typeof x.stationName === 'string' &&
      typeof x.tables === 'string' && typeof x.kotNumber === 'number' && typeof x.createdAt === 'string' &&
      Array.isArray(x.lines) && x.lines.every(l => !!l && typeof l.name === 'string' && Number.isInteger(l.quantity) && Array.isArray(l.modifiers));
  });
}

/** One slip as a small page for an 80 mm thermal printer. Every value is escaped; nothing from the server is trusted as markup. */
export function slipHtml(slip: PrintSlip, time: Date = new Date(slip.createdAt)): string {
  const cancelled = slip.kind === 'cancelled';
  const stamp = time.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const lines = slip.lines.map(l => `
    <div class="line"><span class="qty">${l.quantity} ×</span> <span class="name">${escapeHtml(l.name)}${l.variant ? ` (${escapeHtml(l.variant)})` : ''}</span></div>
    ${l.modifiers.map(m => `<div class="sub">+ ${escapeHtml(m)}</div>`).join('')}
    ${l.notes ? `<div class="sub note">${escapeHtml(l.notes)}</div>` : ''}`).join('');
  return `<!doctype html><html><head><meta charset="utf-8"><title>KOT ${slip.kotNumber}</title><style>
    @page { size: 80mm auto; margin: 2mm; }
    body { width: 72mm; margin: 0; font: 14px/1.35 "Courier New", monospace; color: #000; }
    h1 { font-size: 20px; margin: 0 0 4px; text-align: center; }
    .banner { text-align: center; font-weight: bold; border: 2px solid #000; margin: 4px 0; padding: 2px; }
    .meta { display: flex; justify-content: space-between; border-bottom: 1px dashed #000; padding-bottom: 4px; margin-bottom: 4px; }
    .line { font-weight: bold; font-size: 16px; margin-top: 4px; }
    .sub { margin-left: 22px; }
    .note { font-style: italic; }
    .foot { border-top: 1px dashed #000; margin-top: 8px; padding-top: 4px; text-align: center; font-size: 12px; }
  </style></head><body>
    <h1>${escapeHtml(slip.stationName)}</h1>
    ${cancelled ? '<div class="banner">*** CANCELLED - DO NOT MAKE ***</div>' : ''}
    <div class="meta"><span>KOT #${slip.kotNumber}</span><span>${escapeHtml(slipPlace(slip.tables))}</span><span>${escapeHtml(stamp)}</span></div>
    ${slip.guestQr === true ? '<div class="sub">QR order</div>' : ''}
    ${slip.waiterName ? `<div class="sub">Waiter ${escapeHtml(slip.waiterName)}</div>` : ''}
    ${lines}
    <div class="foot">${slip.attempt > 1 ? 'REPRINT · ' : ''}${cancelled ? 'Cancelled items' : 'Kitchen order'}</div>
  </body></html>`;
}
