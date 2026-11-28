import { describe, expect, it } from 'vitest';

import { payoutAmountText, payoutLine, payoutsTotal, writeOffLine, writeOffsTotal } from './payout-view';

const NB = ' ';
const writeOffs = [
  { kind: 'NASIYA' as const, id: 'd1', name: 'Karim aka', reason: 'Shahardan ketgan', amount: '100000', writtenOffAt: '2026-10-10T09:00:00.000Z', writtenOffByName: 'Admin' },
  { kind: 'AVANS' as const, id: 'e1', name: 'Oshpazga avans', reason: 'Ishdan ketdi', amount: '50000', writtenOffAt: '2026-10-10T10:00:00.000Z', writtenOffByName: null },
];
const payouts = [
  { id: 'p1', waiterId: 'w1', waiterName: 'Aziz', amount: '10000', note: 'Avans', paidAt: '2026-10-10T11:00:00.000Z' },
  { id: 'p2', waiterId: 'w1', waiterName: 'Aziz', amount: '-4000', note: null, paidAt: '2026-10-10T12:00:00.000Z' },
];

describe('writeOffLine', () => {
  it('names the debtor or the avans and the reason', () => {
    expect(writeOffLine(writeOffs[0]!)).toBe('Nasiya: Karim aka — Shahardan ketgan');
    expect(writeOffLine(writeOffs[1]!)).toBe('Avans: Oshpazga avans — Ishdan ketdi');
  });
});

describe('payoutLine', () => {
  it('is the waiter, with the note when there is one', () => {
    expect(payoutLine(payouts[0]!)).toBe('Aziz — Avans');
    expect(payoutLine(payouts[1]!)).toBe('Aziz');
  });
});

describe('payoutAmountText', () => {
  it('takes a real minus for cash taken back', () => {
    expect(payoutAmountText('10000')).toBe(`10${NB}000`);
    expect(payoutAmountText('-4000')).toBe(`−4${NB}000`);
  });
});

describe('totals', () => {
  // Hand computed: 100 000 + 50 000 = 150 000; 10 000 - 4 000 = 6 000.
  it('add the rows that are listed', () => {
    expect(writeOffsTotal(writeOffs)).toBe(150000);
    expect(payoutsTotal(payouts)).toBe(6000);
  });
});
