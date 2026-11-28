// apps/master/src/main/server/lib/day-money.ts
/**
 * The day's money in the words every surface uses (money rules D9, D10, D17; §3.9).
 *
 * The day ledger works out the raw sums; this turns them into the seven words.
 * Screens, Telegram, the PDF and Excel read the result and never do this
 * arithmetic themselves — that duplication is how "Kassa" came to include card
 * money on one screen and not another.
 *
 *   Sotuv       = food after Chegirma; never Xizmat haqi
 *   Xizmat haqi = the waiters' money, always its own line
 *   Kirim       = every so'm received, split Naqd / Karta   (jami = realCashIn)
 *   Chiqim      = every so'm paid out, split Naqd / Karta   (jami = cashOut for a day; for a
 *                 range or month the sum of its days, because a reversal gives money back only on
 *                 its original's trading day, see lib/reversal-day, so it can differ from the
 *                 range-widened `cash.totalOut`)
 *   Xarajat     = what reduces profit (operating expense)
 *   Kassa       = naqd Kirim − naqd Chiqim: the drawer, cash only
 *   Foyda       = Sotuv − Tan narx − Xarajat               (= profit)
 *
 * Nasiya is in none of them; it is Kirim on the day it is repaid. An avans
 * return is naqd. Every part is a whole-so'm `Decimal.toFixed(0)` string, so
 * BigInt is exact.
 */
export type MoneyParts = {
  netSales: string;
  serviceCharge: string;
  cogs: string;
  operatingExpense: string;
  orderCash: string;
  orderCard: string;
  debtRepaidCash: string;
  debtRepaidCard: string;
  expenseReturns: string;
  cashOutNaqd: string;
  cashOutKarta: string;
};

export type MoneySplit = { naqd: string; karta: string; jami: string };

export type DayMoney = {
  sotuv: string;
  xizmatHaqi: string;
  tanNarx: string;
  kirim: MoneySplit;
  chiqim: MoneySplit;
  xarajat: string;
  kassa: string;
  foyda: string;
};

const som = (value: string): bigint => BigInt(value);
const str = (value: bigint): string => value.toString();

/**
 * The Tan narx term that keeps Foyda equal to the profit figure to the so'm.
 *
 * A day's cost is a sum of paid / quantity splits, so it can end in .5. The ledger's profit rounds
 * Sotuv - Tan narx - Xarajat once; rounding the cost first and then subtracting can land 1 so'm
 * away. Pass the already-rounded profit and Tan narx becomes whatever makes Sotuv - Tan narx -
 * Xarajat equal it (the cost itself when every term is whole).
 */
export function cogsForProfit(netSales: string, operatingExpense: string, profit: string): string {
  return str(som(netSales) - som(operatingExpense) - som(profit));
}

export function dayMoney(p: MoneyParts): DayMoney {
  const kirimNaqd = som(p.orderCash) + som(p.debtRepaidCash) + som(p.expenseReturns);
  const kirimKarta = som(p.orderCard) + som(p.debtRepaidCard);
  const chiqimNaqd = som(p.cashOutNaqd);
  const chiqimKarta = som(p.cashOutKarta);
  return {
    sotuv: str(som(p.netSales)),
    xizmatHaqi: str(som(p.serviceCharge)),
    tanNarx: str(som(p.cogs)),
    kirim: { naqd: str(kirimNaqd), karta: str(kirimKarta), jami: str(kirimNaqd + kirimKarta) },
    chiqim: { naqd: str(chiqimNaqd), karta: str(chiqimKarta), jami: str(chiqimNaqd + chiqimKarta) },
    xarajat: str(som(p.operatingExpense)),
    kassa: str(kirimNaqd - chiqimNaqd),
    foyda: str(som(p.netSales) - som(p.cogs) - som(p.operatingExpense)),
  };
}

/**
 * The total shown under day rows: each word the sum of the rows' own figures, exactly (BigInt).
 * Each row already rounded its day, so a total rounded once could sit 1 so'm off the rows above it
 * (two days of cost 25 000.5: rows 25 000 + 25 000 over a once-rounded 50 001). Rows that each hold
 * Foyda = Sotuv - Tan narx - Xarajat and Kassa = naqd Kirim - naqd Chiqim keep both in the sum.
 */
export function sumDayMoney(rows: DayMoney[]): DayMoney {
  const add = (pick: (m: DayMoney) => string) => str(rows.reduce((total, m) => total + som(pick(m)), BigInt(0)));
  const split = (pick: (m: DayMoney) => MoneySplit): MoneySplit => ({
    naqd: add((m) => pick(m).naqd),
    karta: add((m) => pick(m).karta),
    jami: add((m) => pick(m).jami),
  });
  return {
    sotuv: add((m) => m.sotuv),
    xizmatHaqi: add((m) => m.xizmatHaqi),
    tanNarx: add((m) => m.tanNarx),
    kirim: split((m) => m.kirim),
    chiqim: split((m) => m.chiqim),
    xarajat: add((m) => m.xarajat),
    kassa: add((m) => m.kassa),
    foyda: add((m) => m.foyda),
  };
}
