import { DigitalAttempt, DigitalDesk, cardMethods, enabledPayMethods, tipsOffered, validDigitalAttempt } from './digital-pay';

describe('UPI and card payment helpers', () => {
  const id = () => crypto.randomUUID();
  const ledger = (over: object = {}) => ({ billId: 'b9', status: 'issued', version: 1, totalMinor: 124000, paidMinor: 0, remainingMinor: 124000, payments: [] as { operationId: string }[], ...over });

  it('accepts a UPI or card attempt and rejects cash-shaped or empty amounts', () => {
    const base = { operationId: id(), expectedVersion: 1, method: 'upi' as const, amountMinor: 5000, cashTenderedMinor: null };
    expect(validDigitalAttempt(base)).toBeTrue();
    expect(validDigitalAttempt({ ...base, method: 'debit_card' })).toBeTrue();
    expect(validDigitalAttempt({ ...base, amountMinor: 0 })).toBeFalse();
    expect(validDigitalAttempt({ ...base, cashTenderedMinor: 5000 as unknown as null })).toBeFalse();
  });

  it('shows Card when either debit or credit is enabled, and hides methods the outlet turned off', () => {
    expect(cardMethods({ cash: true, upi: true, debitCard: true, creditCard: false })).toEqual(['debit_card']);
    expect(enabledPayMethods({ cash: true, upi: false, debitCard: false, creditCard: true }, true)).toEqual(['cash', 'card', 'due']);
    expect(enabledPayMethods({ cash: false, upi: true, debitCard: true, creditCard: true }, false)).toEqual(['card', 'upi']);
  });

  it('offers Other and tips only once the server can keep them', () => {
    const types = { cash: true, upi: true, debitCard: false, creditCard: false };
    for (const [other, offered, tips] of [[true, true, true], [false, false, true], [null, false, false], [undefined, false, false]] as const) {
      expect(enabledPayMethods({ ...types, other }, true)).toEqual(offered ? ['cash', 'upi', 'other', 'due'] : ['cash', 'upi', 'due']);
      expect(tipsOffered({ ...types, other })).toBe(tips);
    }
  });

  it('needs a short name on an Other payment and on nothing else', () => {
    const base = { operationId: id(), expectedVersion: 1, method: 'other' as const, amountMinor: 5000, cashTenderedMinor: null };
    expect(validDigitalAttempt({ ...base, note: 'Paytm wallet', tipMinor: 500 })).toBeTrue();
    for (const note of [undefined, '', ' Wallet', 'x'.repeat(41)]) expect(validDigitalAttempt({ ...base, note })).toBeFalse();
    expect(validDigitalAttempt({ ...base, method: 'upi', note: 'Wallet' })).toBeFalse();
    expect(validDigitalAttempt({ ...base, note: 'Wallet', tipMinor: -1 })).toBeFalse();
  });

  it('sends the tip on top of the amount, and the same tip and name again after a lost answer', async () => {
    const desk = new DigitalDesk(), start = ledger(), key = 'hos_payment_v1:u:t:o:b9';
    desk.ledger.set(start); desk.prefill(124000);
    desk.tip.set('abc');
    expect(desk.ready()).toBeFalse();
    desk.tip.set('60'); desk.note.set(' Paytm wallet ');
    expect(desk.chargeMinor()).toBe(130000);
    const sent: DigitalAttempt[] = [];
    await desk.record(key, 'other', async a => { sent.push(a); throw { status: 0 }; }, async () => start);
    const again = new DigitalDesk();
    again.restore(key, start);
    expect([again.tipText(), again.noteText(), again.chargeMinor()]).toEqual(['60.00', 'Paytm wallet', 130000]);
    const paid = ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: sent[0].operationId }] });
    const done = await again.record(key, 'other', async a => { sent.push(a); }, async () => paid);
    expect(done).toEqual(jasmine.objectContaining({ kind: 'recorded', tipMinor: 6000 }));
    expect(sent[0]).toEqual(jasmine.objectContaining({ amountMinor: 124000, tipMinor: 6000, note: 'Paytm wallet' }));
    expect(sent[1]).toEqual(sent[0]);
    localStorage.clear();
  });

  it('prefills the remaining balance and keeps a part amount within it', () => {
    const desk = new DigitalDesk();
    desk.ledger.set(ledger());
    desk.prefill(124000);
    expect(desk.amountMinor()).toBe(124000);
    desk.amount.set('400');
    expect(desk.amountMinor()).toBe(40000);
    expect(desk.balanceAfter()).toBe(84000);
    desk.amount.set('2000');
    expect(desk.amountMinor()).toBeNull();
  });

  it('retries the same operation id after a lost response and does not record twice', async () => {
    const desk = new DigitalDesk();
    const start = ledger();
    desk.ledger.set(start);
    desk.prefill(124000);
    const key = 'hos_payment_v1:u:t:o:b9';
    const sent: string[] = [];
    const first = await desk.record(key, 'upi', async a => { sent.push(a.operationId); throw { status: 0 }; }, async () => start);
    expect(first.kind).toBe('unknown');
    expect(desk.recovery()?.operationId).toBe(sent[0]);
    const paid = ledger({ status: 'paid', version: 2, paidMinor: 124000, remainingMinor: 0, payments: [{ operationId: sent[0] }] });
    const second = await desk.record(key, 'upi', async a => { sent.push(a.operationId); }, async () => paid);
    expect(second.kind).toBe('recorded');
    expect(sent).toEqual([sent[0], sent[0]]);
    expect(localStorage.getItem(key)).toBeNull();
    localStorage.clear();
  });
});
