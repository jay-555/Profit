import { correctionEffect } from './bill-correction.component';

describe('Bill correction review', () => {
  it('shows kitchen, tax, inventory and balance before a void is confirmed', () => {
    expect(correctionEffect('void')).toContain('Kitchen ticket stays sent');
    expect(correctionEffect('void')).toContain('Issued tax stays unchanged');
    expect(correctionEffect('void')).toContain('Inventory is not restocked');
    expect(correctionEffect('void')).toContain('does not change the paid balance');
    expect(correctionEffect('comp')).toContain('comp');
    expect(correctionEffect('refund')).toContain('original payment');
  });
});
