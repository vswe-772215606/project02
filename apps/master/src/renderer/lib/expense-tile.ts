import { formatMoney } from './format';

export type ExpensePaymentMethod = 'CASH' | 'CARD';

export function paymentMethodLabel(method: ExpensePaymentMethod): 'Naqd' | 'Karta' {
  return method === 'CARD' ? 'Karta' : 'Naqd';
}

type DayTotals = { cashOut: string; cashOutNaqd?: string; cashOutKarta?: string };

/**
 * The Chiqim tile on the Chiqimlar page. For the day it is the server's
 * `cashOut` split Naqd/Karta (never a sum of rows, D17); while searching it
 * is the visible expense entries' sum, labelled `Yozuvlar jami` (it is not Chiqim: it leaves out payouts and
 * is a sum of the matching entries). `label` is what the tile is called while searching.
 */
export function chiqimTile(input: {
  searching: boolean;
  totals: DayTotals | undefined;
  rowsNet: number;
}): { amount: number; note: string; label: 'Chiqim' | 'Yozuvlar jami' } {
  if (input.searching) return { amount: input.rowsNet, note: 'Qidiruv natijasi', label: 'Yozuvlar jami' };
  const t = input.totals;
  // Naqd + Karta always equals the total, so with either half absent there is no note.
  const hasSplit = t?.cashOutNaqd !== undefined && t?.cashOutKarta !== undefined;
  return {
    label: 'Chiqim',
    amount: Number(t?.cashOut ?? 0),
    note: hasSplit ? `Naqd ${formatMoney(t.cashOutNaqd ?? 0)} · Karta ${formatMoney(t.cashOutKarta ?? 0)}` : '',
  };
}

type DayTiles = { pendingAvans: string; reversedToday: string };
type SearchTiles = { net: string; pendingAvans: string; reversed: string };

/**
 * Chiqimlar' Qaytishi kutilayotgan avans and Bekor qilingan tiles: the server's figures for the set on
 * screen, the day list's `totals` or the search response's `totals`. Nothing is added up here.
 */
export function expenseSideTiles(input: {
  searching: boolean;
  day: DayTiles | undefined;
  search: SearchTiles | undefined;
}): { pendingAvans: number; reversed: number } {
  if (input.searching) {
    return { pendingAvans: Number(input.search?.pendingAvans ?? 0), reversed: Number(input.search?.reversed ?? 0) };
  }
  return { pendingAvans: Number(input.day?.pendingAvans ?? 0), reversed: Number(input.day?.reversedToday ?? 0) };
}

/** The search tile's Yozuvlar jami: the search response's own sum of the matching entries. */
export function searchNet(totals: SearchTiles | undefined): number {
  return Number(totals?.net ?? 0);
}
