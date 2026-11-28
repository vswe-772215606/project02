import { DebtStatus, Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { debtLedgerRow, debtStatusAfterRepayment, writtenOffAmountOf } from './debt-ledger-row';

const d = (value: number) => new Prisma.Decimal(value);
/** Tashkent wall-clock time, e.g. at('2026-10-10T11:00'). */
const at = (local: string) => new Date(`${local}:00+05:00`);
/** The Tashkent calendar day as a half-open range. */
const day = (key: string) => {
  const start = at(`${key}T00:00`);
  return { start, end: new Date(start.getTime() + 24 * 60 * 60 * 1000) };
};
const numbers = (row: ReturnType<typeof debtLedgerRow>) => ({
  repaidToday: row.repaidToday.toNumber(),
  totalRepaid: row.totalRepaid.toNumber(),
  remaining: row.remaining.toNumber(),
  writtenOff: row.writtenOff.toNumber(),
  status: row.status,
});
const lossNow = (row: ReturnType<typeof debtLedgerRow>) => row.lossNow?.toNumber() ?? null;

describe('debtStatusAfterRepayment', () => {
  it.each([
    [0, false, DebtStatus.PAID],
    [40000, false, DebtStatus.PARTIAL],
    [40000, true, DebtStatus.WRITTEN_OFF],
    [0, true, DebtStatus.PAID],
  ])('%s left, written off %s → %s', (remaining, writtenOff, status) => {
    expect(debtStatusAfterRepayment({ remaining: d(remaining), writtenOff })).toBe(status);
  });
});

describe('debtLedgerRow', () => {
  // Karim aka: 100 000 opened on 05.10, written off on 10.10 at 11:00, 40 000 paid on 25.10
  // and 60 000 on 26.10 — the P6 table, viewed on each of the four days. Today he owes nothing
  // (remainingAmount 0). Every day's row is as of that day's end, so original = repaid + written off holds on
  // each; the write-off day also carries `lossNow`, the loss as it stands (write-off.service lossesForRange).
  const karim = {
    originalAmount: d(100000),
    remainingAmount: d(0),
    writtenOffAt: at('2026-10-10T11:00'),
    repayments: [
      { amount: d(40000), paidAt: at('2026-10-25T12:00') },
      { amount: d(60000), paidAt: at('2026-10-26T12:00') },
    ],
  };

  it.each([
    ['2026-10-05', { repaidToday: 0, totalRepaid: 0, remaining: 100000, writtenOff: 0, status: 'OPEN' }],
    ['2026-10-10', { repaidToday: 0, totalRepaid: 0, remaining: 0, writtenOff: 100000, status: 'WRITTEN_OFF' }],
    ['2026-10-25', { repaidToday: 40000, totalRepaid: 40000, remaining: 0, writtenOff: 60000, status: 'WRITTEN_OFF' }],
    ['2026-10-26', { repaidToday: 60000, totalRepaid: 100000, remaining: 0, writtenOff: 0, status: 'WRITTEN_OFF' }],
  ])('Karim aka on %s', (key, expected) => {
    const { start, end } = day(key);
    expect(numbers(debtLedgerRow(karim, start, end))).toEqual(expected);
  });

  it.each([
    ['2026-10-10', 0],
    ['2026-10-25', null],
    ['2026-10-26', null],
    ['2026-10-05', null],
  ])('Karim aka on %s: lossNow %s (only the write-off day, only when it differs from the row)', (key, expected) => {
    const { start, end } = day(key);
    expect(lossNow(debtLedgerRow(karim, start, end))).toBe(expected);
  });

  // After only the 40 000 late payment Karim aka still owes 60 000: the write-off day's row keeps its day's figure
  // (100 000 = 0 repaid + 100 000 written off) and says the loss now is 60 000. Before any payment nothing differs.
  it.each([
    ['before the late payment', d(100000), [], null],
    ['after the 40 000 late payment', d(60000), 1, 60000],
  ])("the write-off day's row keeps 100 000 and carries lossNow, %s", (_name, remainingAmount, paid, expected) => {
    const { start, end } = day('2026-10-10');
    const row = debtLedgerRow({ ...karim, remainingAmount, repayments: Array.isArray(paid) ? [] : karim.repayments.slice(0, paid) }, start, end);
    expect(numbers(row)).toEqual({ repaidToday: 0, totalRepaid: 0, remaining: 0, writtenOff: 100000, status: 'WRITTEN_OFF' });
    expect(lossNow(row)).toBe(expected);
    expect(row.totalRepaid.plus(row.writtenOff).toNumber()).toBe(100000);
  });

  // Written off at 11:00, 40 000 paid at 12:00 the same day: the day's end figure (100 000 - 40 000 = 60 000) equals the loss
  // now (the debt still owes 60 000). The write-off day's row sends lossNow anyway because a payment reduced it.
  it("the write-off day sends lossNow when a same-day payment reduced it, also when it equals the day's end figure", () => {
    const { start, end } = day('2026-10-10');
    const row = debtLedgerRow({ ...karim, remainingAmount: d(60000), repayments: [{ amount: d(40000), paidAt: at('2026-10-10T12:00') }] }, start, end);
    expect(row.writtenOff.toNumber()).toBe(60000);
    expect(lossNow(row)).toBe(60000);
    // The next day it is no longer the write-off day.
    const next = day('2026-10-11');
    expect(lossNow(debtLedgerRow({ ...karim, remainingAmount: d(60000), repayments: [{ amount: d(40000), paidAt: at('2026-10-10T12:00') }] }, next.start, next.end))).toBeNull();
  });

  it('a debt never written off: 45 000 with 5 000 paid is PARTIAL with 40 000 left', () => {
    const { start, end } = day('2026-10-05');
    const row = debtLedgerRow(
      { originalAmount: d(45000), remainingAmount: d(40000), writtenOffAt: null, repayments: [{ amount: d(5000), paidAt: at('2026-10-05T12:00') }] },
      start,
      end,
    );
    expect(numbers(row)).toEqual({ repaidToday: 5000, totalRepaid: 5000, remaining: 40000, writtenOff: 0, status: 'PARTIAL' });
  });

  it('a debt never written off and never paid is OPEN; paid in full it is PAID', () => {
    const { start, end } = day('2026-10-05');
    const open = debtLedgerRow({ originalAmount: d(45000), remainingAmount: d(45000), writtenOffAt: null, repayments: [] }, start, end);
    const paid = debtLedgerRow(
      { originalAmount: d(45000), remainingAmount: d(0), writtenOffAt: null, repayments: [{ amount: d(45000), paidAt: at('2026-10-05T12:00') }] },
      start,
      end,
    );
    expect(numbers(open)).toEqual({ repaidToday: 0, totalRepaid: 0, remaining: 45000, writtenOff: 0, status: 'OPEN' });
    expect(numbers(paid)).toEqual({ repaidToday: 45000, totalRepaid: 45000, remaining: 0, writtenOff: 0, status: 'PAID' });
  });

  it('a payment on the write-off day, before the write-off, is repaid; the rest is what was written off', () => {
    // 100 000; 5 000 paid at 10:00, written off at 11:00 the same day → 95 000 written off
    const { start, end } = day('2026-10-10');
    const row = debtLedgerRow(
      {
        originalAmount: d(100000),
        remainingAmount: d(95000),
        writtenOffAt: at('2026-10-10T11:00'),
        repayments: [{ amount: d(5000), paidAt: at('2026-10-10T10:00') }],
      },
      start,
      end,
    );
    expect(numbers(row)).toEqual({ repaidToday: 5000, totalRepaid: 5000, remaining: 0, writtenOff: 95000, status: 'WRITTEN_OFF' });
  });
});

// What the write-off took off (writtenOffAmountOf, the figure Qarzlar shows) rides on every row of a written-off debt
// whenever it differs from the row's own as-of-day figure `writtenOff`: Karim aka, 100 000 written off 10.10 at 11:00.
//   10.10 no payment      : taken 100 000, day's end 100 000 -> equal, field null
//   25.10 40 000 paid     : taken 100 000, day's end 100 000 - 40 000 = 60 000 -> field 100 000
//   26.10 the rest paid   : taken 100 000, day's end 100 000 - 100 000 = 0      -> field 100 000
// Same trading day, a later payment: written off 14:00, 40 000 paid 18:00 -> day's end 60 000, field 100 000.
describe('debtLedgerRow: writtenOffAtWriteOff', () => {
  const karim = {
    originalAmount: d(100000),
    remainingAmount: d(0),
    writtenOffAt: at('2026-10-10T11:00'),
    repayments: [
      { amount: d(40000), paidAt: at('2026-10-25T12:00') },
      { amount: d(60000), paidAt: at('2026-10-26T12:00') },
    ],
  };
  const taken = (row: ReturnType<typeof debtLedgerRow>) => (row as unknown as { writtenOffAtWriteOff: Prisma.Decimal | null }).writtenOffAtWriteOff?.toNumber() ?? null;

  it.each([
    ['2026-10-05', null],
    ['2026-10-10', null],
    ['2026-10-25', 100000],
    ['2026-10-26', 100000],
  ])('Karim aka on %s: %s', (key, expected) => {
    const { start, end } = day(key);
    expect(taken(debtLedgerRow(karim, start, end))).toBe(expected);
  });

  it('the same day, payment after the write-off: 100 000 taken, 60 000 at the end', () => {
    const { start, end } = day('2026-10-10');
    const row = debtLedgerRow(
      { originalAmount: d(100000), remainingAmount: d(60000), writtenOffAt: at('2026-10-10T14:00'), repayments: [{ amount: d(40000), paidAt: at('2026-10-10T18:00') }] },
      start,
      end,
    );
    expect(row.writtenOff.toNumber()).toBe(60000);
    expect(taken(row)).toBe(100000);
  });
});

describe('writtenOffAmountOf', () => {
  it('is null for a debt never written off', () => {
    expect(writtenOffAmountOf({ originalAmount: d(45000), writtenOffAt: null, repayments: [{ amount: d(5000), paidAt: at('2026-10-05T12:00') }] })).toBeNull();
  });

  it('is the balance held at the write-off: the original less what was paid before it', () => {
    // 100 000; 30 000 paid on 08.10; written off on 10.10; 40 000 paid on 25.10 → 70 000 was written off
    const amount = writtenOffAmountOf({
      originalAmount: d(100000),
      writtenOffAt: at('2026-10-10T11:00'),
      repayments: [
        { amount: d(30000), paidAt: at('2026-10-08T12:00') },
        { amount: d(40000), paidAt: at('2026-10-25T12:00') },
      ],
    });
    expect(amount?.toNumber()).toBe(70000);
  });

  it('counts a payment at the very instant of the write-off as made after it', () => {
    const amount = writtenOffAmountOf({
      originalAmount: d(45000),
      writtenOffAt: at('2026-10-10T11:00'),
      repayments: [{ amount: d(5000), paidAt: at('2026-10-10T11:00') }],
    });
    expect(amount?.toNumber()).toBe(45000);
  });

  it('never goes below 0', () => {
    const amount = writtenOffAmountOf({
      originalAmount: d(45000),
      writtenOffAt: at('2026-10-10T11:00'),
      repayments: [{ amount: d(50000), paidAt: at('2026-10-08T12:00') }],
    });
    expect(amount?.toNumber()).toBe(0);
  });
});
