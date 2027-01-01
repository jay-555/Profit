/** One printed card on a table: where it goes and the link its code opens. */
export interface QrCard { area: string; table: string; link: string; }

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));

export function guestLink(origin: string, token: string): string {
  return `${origin}/q/${token}`;
}

/** A code printed from a developer's own computer opens nothing on a guest's phone. */
export function opensOnGuestPhones(origin: string): boolean {
  const host = new URL(origin).hostname;
  return !(host === 'localhost' || host.endsWith('.localhost') || host.startsWith('127.') || host === '0.0.0.0' || host === '[::1]');
}

/** Draws the link as a QR image. The drawing library loads only when a code is needed. */
export async function qrImage(link: string): Promise<string> {
  const { default: qrcode } = await import('qrcode-generator');
  const code = qrcode(0, 'M');
  code.addData(link);
  code.make();
  // Scanners need a blank border four modules wide around the code.
  const svg = code.createSvgTag({ cellSize: 4, margin: 16, scalable: true });
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
}

/** An A4 page with six table cards to a sheet. Every value is escaped. */
export async function qrSheetHtml(outletName: string, cards: readonly QrCard[]): Promise<string> {
  const images = await Promise.all(cards.map(card => qrImage(card.link)));
  const body = cards.map((card, index) => `
    <section class="card">
      <p class="outlet">${escapeHtml(outletName)}</p>
      <h1>Table ${escapeHtml(card.table)}</h1>
      <img src="${images[index]}" alt="QR code for table ${escapeHtml(card.table)}">
      <p class="how">Scan to see the menu and order</p>
      <p class="area">${escapeHtml(card.area)}</p>
    </section>`).join('');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Table QR codes</title><style>
    @page { size: A4; margin: 10mm; }
    * { box-sizing: border-box; }
    body { margin: 0; font-family: Arial, sans-serif; color: #000; background: #fff; }
    .card { float: left; width: 50%; height: 91mm; padding: 4mm; border: 1px dashed #999; text-align: center; overflow: hidden; break-inside: avoid; }
    p { margin: 0; }
    h1 { margin: 1mm 0; font-size: 20pt; line-height: 1.1; overflow-wrap: anywhere; }
    img { width: 48mm; height: 48mm; }
    .outlet { font-size: 11pt; font-weight: bold; }
    .how { font-size: 11pt; }
    .area { margin-top: 1mm; font-size: 8pt; color: #444; }
  </style></head><body>${body}</body></html>`;
}
