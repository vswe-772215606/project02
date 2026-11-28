// apps/master/src/main/server/lib/day-money.test.ts
import { describe, expect, it } from 'vitest';
import { cogsForProfit, dayMoney, type MoneyParts } from './day-money';

// The day of e2e/07-day.test.ts and money rules §3.9.
const TESTED_DAY: MoneyParts = {
  netSales: '165000',
  serviceCharge: '25000',
  cogs: '73000',
  operatingExpense: '40000',
  orderCash: '110000',
  orderCard: '50000',
  debtRepaidCash: '0',
  debtRepaidCard: '0',
  expenseReturns: '20000',
  cashOutNaqd: '170000',
  cashOutKarta: '0',
};

const ZERO: MoneyParts = {
  netSales: '0', serviceCharge: '0', cogs: '0', operatingExpense: '0',
  orderCash: '0', orderCard: '0', debtRepaidCash: '0', debtRepaidCard: '0',
  expenseReturns: '0', cashOutNaqd: '0', cashOutKarta: '0',
};

describe('dayMoney (money rules §3.9)', () => {
  it('names the tested day the way §3.9 does', () => {
    expect(dayMoney(TESTED_DAY)).toEqual({
      sotuv: '165000',
      xizmatHaqi: '25000',
      tanNarx: '73000',
      kirim: { naqd: '130000', karta: '50000', jami: '180000' },
      chiqim: { naqd: '170000', karta: '0', jami: '170000' },
      xarajat: '40000',
      kassa: '-40000',
      foyda: '52000',
    });
  });

  it('[D10] a 40 000 gas bill paid by Karta lowers Foyda but not Kassa', () => {
    const m = dayMoney({ ...TESTED_DAY, cashOutNaqd: '130000', cashOutKarta: '40000' });
    expect({ kassa: m.kassa, chiqim: m.chiqim, foyda: m.foyda })
      .toEqual({ kassa: '0', chiqim: { naqd: '130000', karta: '40000', jami: '170000' }, foyda: '52000' });
  });

  it('[D9] a nasiya sale is neither Kirim nor Kassa, only Sotuv', () => {
    const m = dayMoney({ ...ZERO, netSales: '45000', cogs: '25000' });
    expect({ sotuv: m.sotuv, kirim: m.kirim.jami, kassa: m.kassa, foyda: m.foyda })
      .toEqual({ sotuv: '45000', kirim: '0', kassa: '0', foyda: '20000' });
  });

  it('[D9] an old nasiya repaid by card is Karta Kirim, not Kassa', () => {
    const m = dayMoney({ ...ZERO, debtRepaidCard: '30000' });
    expect({ kirim: m.kirim, kassa: m.kassa }).toEqual({ kirim: { naqd: '0', karta: '30000', jami: '30000' }, kassa: '0' });
  });

  it('keeps the ledger core: Kirim is realCashIn, Chiqim is cashOut, Foyda is profit', () => {
    const p = { ...TESTED_DAY, debtRepaidCash: '7000', debtRepaidCard: '3000', cashOutKarta: '9000' };
    const m = dayMoney(p);
    const realCashIn = 110000 + 50000 + 7000 + 3000 + 20000;
    const cashOut = 170000 + 9000;
    expect({ kirim: Number(m.kirim.jami), chiqim: Number(m.chiqim.jami), foyda: Number(m.foyda) })
      .toEqual({ kirim: realCashIn, chiqim: cashOut, foyda: 165000 - 73000 - 40000 });
  });
});

describe('cogsForProfit', () => {
  it('is the cost that makes Sotuv - Tan narx - Xarajat equal the profit', () => {
    expect(cogsForProfit('165000', '40000', '52000')).toBe('73000');
  });
  it('absorbs a half so\'m the profit was rounded by', () => {
    // Sotuv 45 000, cost 25 000.5 -> profit rounds to 20 000, so the day's Tan narx reads 25 000.
    expect(cogsForProfit('45000', '0', '20000')).toBe('25000');
  });
  it('a loss day gives a cost above Sotuv', () => {
    expect(cogsForProfit('10000', '5000', '-3000')).toBe('8000');
  });
  it('is zero for an empty day', () => {
    expect(cogsForProfit('0', '0', '0')).toBe('0');
  });
});
