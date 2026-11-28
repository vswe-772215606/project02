import { describe, expect, it } from 'vitest';
import { debtLedgerTotals } from './debt-ledger-totals';

describe('debtLedgerTotals', () => {
  it('adds each money column of the ledger rows as exact whole-so\'m strings', () => {
    const rows = [
      { originalAmount: '100000', repaidToday: '20000', totalRepaid: '30000', remainingAmount: '70000' },
      { originalAmount: '45000', repaidToday: '0', totalRepaid: '0', remainingAmount: '45000' },
    ];
    expect(debtLedgerTotals(rows)).toEqual({ original: '145000', repaidToday: '20000', totalRepaid: '30000', remaining: '115000' });
  });
  it('is all zeros for no rows', () => {
    expect(debtLedgerTotals([])).toEqual({ original: '0', repaidToday: '0', totalRepaid: '0', remaining: '0' });
  });
});
