import { billView, quickNotes, rupeesToMinor } from './bill-settle';

describe('Bill & Settle helpers', () => {
  it('reads rupees typed by the cashier', () => {
    expect(rupeesToMinor('1300')).toBe(130000);
    expect(rupeesToMinor(' 1300.5 ')).toBe(130050);
    expect(rupeesToMinor('12.345')).toBeNull();
    expect(rupeesToMinor('')).toBeNull();
    expect(rupeesToMinor('-5')).toBeNull();
  });

  it('suggests the next notes above the bill', () => {
    expect(quickNotes(124000)).toEqual([125000, 130000, 150000]);
    expect(quickNotes(50000)).toEqual([200000]);
    expect(quickNotes(0)).toEqual([]);
  });

  it('splits tax by code and rate, and falls back to one GST line when the split does not add up', () => {
    const lines = [
      { orderItemId: 'a', itemName: 'Dal', quantity: 2, unitMinor: 10000, totalMinor: 21000, modifiers: [{ groupName: 'Spice', optionName: 'Hot' }],
        taxComponents: [{ code: 'CGST', rateBps: 250, amountMinor: 500 }, { code: 'SGST', rateBps: 250, amountMinor: 500 }] },
    ];
    const v = billView(lines, { subtotalMinor: 20000, taxableMinor: 20000, taxMinor: 1000, roundingMinor: 0, totalMinor: 21000 }, 'INV/1');
    expect(v.taxes).toEqual([{ label: 'CGST 2.5%', amountMinor: 500 }, { label: 'SGST 2.5%', amountMinor: 500 }]);
    expect(v.lines[0].extras).toEqual(['Spice: Hot']);
    expect(v.billNumber).toBe('INV/1');
    const off = billView(lines, { taxableMinor: 20000, taxMinor: 1200, roundingMinor: 0, totalMinor: 21200 });
    expect(off.taxes).toEqual([{ label: 'GST', amountMinor: 1200 }]);
  });
});
