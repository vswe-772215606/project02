import { formatMoney } from './format';

export type ExpensePaymentMethod = 'CASH' | 'CARD';

export function paymentMethodLabel(method: ExpensePaymentMethod): 'Naqd' | 'Karta' {
  return method === 'CARD' ? 'Karta' : 'Naqd';
}

type DayTotals = { cashOut: string; cashOutNaqd?: string; cashOutKarta?: string };

/**
 * The Chiqim tile on the Chiqimlar page. For the day it is the server's
 * `cashOut` split Naqd/Karta (never a sum of rows, D17); while searching it
 * is the visible rows' sum, labelled as such.
 */
export function chiqimTile(input: {
  searching: boolean;
  totals: DayTotals | undefined;
  rowsNet: number;
}): { amount: number; note: string } {
  if (input.searching) return { amount: input.rowsNet, note: 'Qidiruv natijasi' };
  const t = input.totals;
  // Naqd + Karta always equals the total, so with either half absent there is no note.
  const hasSplit = t?.cashOutNaqd !== undefined && t?.cashOutKarta !== undefined;
  return {
    amount: Number(t?.cashOut ?? 0),
    note: hasSplit ? `Naqd ${formatMoney(t.cashOutNaqd ?? 0)} · Karta ${formatMoney(t.cashOutKarta ?? 0)}` : '',
  };
}
