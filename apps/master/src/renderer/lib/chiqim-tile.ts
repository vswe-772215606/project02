import { formatMoney } from './format';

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
