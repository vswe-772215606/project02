import type { DailyLedger } from '@/api/reports';
import { formatMoney } from './format';
import { dayWord, tradingDayKey } from './trading-day';

/**
 * Chiqimlar' Chiqim tile for a day: the ledger's `money.chiqim` (payouts included), so it is the
 * figure Kunlik moliya shows (money rules D17). The expense totals stay expense-only.
 */
export function chiqimTile(money: { chiqim: { naqd: string; karta: string; jami: string } }): { value: number; note: string } {
  const { chiqim } = money;
  return { value: Number(chiqim.jami), note: `Naqd ${formatMoney(chiqim.naqd)} · Karta ${formatMoney(chiqim.karta)}` };
}

/** The read-only row of a waiter payout in the day's Chiqimlar list. */
export function payoutRowLabel(waiterName: string): string {
  return `Ofitsiantga berildi: ${waiterName}`;
}

type PayoutLedger = {
  money: { chiqim: { naqd: string; karta: string; jami: string } };
  outflow: { waiterPayouts: string };
  lines: { waiterPayouts: DailyLedger['lines']['waiterPayouts'] };
};

/**
 * The day's Chiqim tile as text: the ledger's figure once `/api/finance/daily` answered, `Yuklanmoqda…`
 * while it is in flight, and the error state when it failed, so the tile never waits forever.
 */
export function dayTileValue(input: { ledger: Pick<PayoutLedger, 'money'> | undefined; isError: boolean }): { value: string; note: string } {
  if (input.ledger) {
    const t = chiqimTile(input.ledger.money);
    return { value: formatMoney(t.value), note: t.note };
  }
  return input.isError ? { value: "Yuklab bo'lmadi", note: '' } : { value: 'Yuklanmoqda…', note: '' };
}

/**
 * The payout rows of the day's Chiqimlar list, under their own heading with the ledger's subtotal
 * (`outflow.waiterPayouts`, the sum of the rows). Null on a day without payouts.
 */
export function payoutBlock(ledger: Pick<PayoutLedger, 'outflow' | 'lines'>): {
  title: 'Ofitsiantlarga berildi';
  rows: DailyLedger['lines']['waiterPayouts'];
  subtotal: string;
} | null {
  const rows = ledger.lines.waiterPayouts;
  if (rows.length === 0) return null;
  return { title: 'Ofitsiantlarga berildi', rows, subtotal: ledger.outflow.waiterPayouts };
}

/**
 * What the expense list says when it has no rows. "Bugun chiqimlar yo'q" only when the day has neither
 * expenses nor payouts: a payout is Chiqim too, listed under the expense rows.
 */
export function expenseEmptyText(input: { isLoading: boolean; searching: boolean; payoutCount: number; /** The day on screen; leave out for the current one. */ day?: string }): string | null {
  if (input.isLoading) return 'Yuklanmoqda…';
  if (input.searching) return 'Hech narsa topilmadi';
  if (input.payoutCount > 0) return null;
  const today = tradingDayKey();
  return `${dayWord(input.day ?? today, today)} chiqimlar yo'q`;
}
