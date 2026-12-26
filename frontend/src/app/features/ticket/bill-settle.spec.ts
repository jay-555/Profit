import { CashDesk, billView, quickNotes, rupeesToMinor, validCashAttempt } from './bill-settle';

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

  describe('tips and dues', () => {
    const id = () => crypto.randomUUID();
    it('accepts tips and dues only on a one-step settle, with amounts that add up', () => {
      const base = { operationId: id(), expectedVersion: 1, method: 'cash' as const, settleOperationId: id() };
      expect(validCashAttempt({ ...base, amountMinor: 1000, cashTenderedMinor: 1500, tipMinor: 300 })).toBeTrue();
      expect(validCashAttempt({ ...base, amountMinor: 1000, cashTenderedMinor: 1200, tipMinor: 300 })).toBeFalse();
      expect(validCashAttempt({ ...base, amountMinor: 0, cashTenderedMinor: 0, dueMinor: 1000 })).toBeTrue();
      expect(validCashAttempt({ ...base, amountMinor: 0, cashTenderedMinor: 0 })).toBeFalse();
      expect(validCashAttempt({ ...base, amountMinor: 600, cashTenderedMinor: 600, dueMinor: 400 })).toBeFalse();
      expect(validCashAttempt({ ...base, amountMinor: 600, cashTenderedMinor: 600, dueMinor: 400, dueOperationId: id() })).toBeTrue();
      const { settleOperationId, ...twoStep } = base; void settleOperationId;
      expect(validCashAttempt({ ...twoStep, amountMinor: 1000, cashTenderedMinor: 1500, tipMinor: 300 })).toBeFalse();
      expect(validCashAttempt({ ...twoStep, amountMinor: 1000, cashTenderedMinor: 1500 })).toBeTrue();
    });

    it('works out change after the tip, and what is left due', () => {
      const desk = new CashDesk();
      desk.ledger.set({ billId: 'b', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] });
      desk.tender.set('1300');
      expect(desk.changeMinor()).toBe(6000);
      desk.tip.set('20');
      expect(desk.changeMinor()).toBe(4000);
      desk.keepChangeAsTip();
      expect([desk.tipMinor(), desk.changeMinor()]).toEqual([6000, 0]);
      desk.tip.set('abc');
      expect(desk.covered()).toBeFalse();
      desk.setMode('due');
      expect([desk.tender(), desk.tip(), desk.owedMinor()]).toEqual(['', '', 124000]);
      desk.tender.set('1000');
      expect([desk.owedMinor(), desk.covered()]).toEqual([24000, true]);
      desk.tender.set('1240');
      expect([desk.owedMinor(), desk.covered()]).toEqual([null, false]);
    });

    it('takes a part cash amount and leaves the rest to collect', () => {
      const desk = new CashDesk();
      desk.ledger.set({ billId: 'b', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] });
      desk.setAmount(40000);
      expect(desk.partPayment()).toBeTrue();
      expect(desk.balanceAfter()).toBe(84000);
      desk.tender.set('400');
      expect(desk.covered()).toBeTrue();
      expect(desk.changeMinor()).toBe(0);
      desk.tender.set('500');
      expect(desk.changeMinor()).toBe(10000);
    });
  });
});
