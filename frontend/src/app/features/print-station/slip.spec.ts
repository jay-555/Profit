import { PrintSlip, slipHtml, validSlips } from './slip';

const slip = (extra: Partial<PrintSlip> = {}): PrintSlip => ({
  jobId: 'j1', kind: 'kot', attempt: 1, ticketId: 't1', kotNumber: 3, stationName: 'Tandoor', tables: 'T4, T5',
  createdAt: '2026-12-20T10:05:00Z', lines: [{ quantity: 2, name: 'Butter Naan', variant: null, notes: 'Less spicy', modifiers: ['Extra butter'] }], ...extra,
});

describe('Kitchen slip', () => {
  it('shows the station, KOT number, tables, quantity, dish, add-ons and note', () => {
    const html = slipHtml(slip());
    for (const text of ['Tandoor', 'KOT #3', 'Table T4, T5', '2 ×', 'Butter Naan', '+ Extra butter', 'Less spicy', 'Kitchen order']) expect(html).toContain(text);
    expect(html).not.toContain('CANCELLED');
  });
  it('prints a delivery place without calling it a table', () => {
    expect(slipHtml(slip({ tables: 'Delivery 1 · Asha Verma · 12 MG Road, Jaipur' }))).toContain('Delivery 1 · Asha Verma · 12 MG Road, Jaipur');
    expect(slipHtml(slip({ tables: 'Delivery 1 · Asha Verma · 12 MG Road, Jaipur' }))).not.toContain('Table Delivery');
  });
  it('says when guests ordered from the table QR code', () => {
    expect(slipHtml(slip({ guestQr: true }))).toContain('QR order');
    expect(slipHtml(slip())).not.toContain('QR order');
  });
  it('is loud about a cancelled slip', () => {
    const html = slipHtml(slip({ kind: 'cancelled' }));
    expect(html).toContain('CANCELLED - DO NOT MAKE');
    expect(html).toContain('Cancelled items');
  });
  it('marks a repeat of a failed print', () => {
    expect(slipHtml(slip({ attempt: 2 }))).toContain('REPRINT');
  });
  it('never lets a dish name or note become markup', () => {
    const html = slipHtml(slip({ lines: [{ quantity: 1, name: '<img src=x onerror=alert(1)>', variant: null, notes: '</div><script>1</script>', modifiers: [] }] }));
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<script>1');
    expect(html).toContain('&lt;img');
  });
  it('drops rows that are not complete slips', () => {
    expect(validSlips([slip(), { jobId: 'x' }, null, 'junk']).map(s => s.jobId)).toEqual(['j1']);
    expect(validSlips({})).toEqual([]);
  });
});
