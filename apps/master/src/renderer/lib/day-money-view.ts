import type { DayMoney } from '@/api/reports';
import type { WriteOffRow } from '@/api/finance';
import { formatMoney } from './format';

/**
 * What Bugun and Kunlik moliya print, in the ledger's words (money rules D17).
 * Every figure is read from `money`; the only subtraction here is the panel's
 * Boshqa row, Chiqim (naqd) less Mahsulot xaridi.
 */

export type Figure = { label: string; value: string; note: string };

/** Bugun's four ledger fields, in order. `—` while the ledger loads. */
export function bugunFigures(money: DayMoney | undefined): Figure[] {
  const show = (v: string | undefined) => (money && v !== undefined ? formatMoney(v) : '—');
  return [
    { label: 'Sotuv', value: show(money?.sotuv), note: money ? `Xizmat haqi ${formatMoney(money.xizmatHaqi)} alohida` : '' },
    { label: 'Kassa', value: show(money?.kassa), note: 'Naqd: kirim − chiqim' },
    {
      label: 'Chiqim',
      value: show(money?.chiqim.jami),
      note: money ? `Naqd ${formatMoney(money.chiqim.naqd)} · Karta ${formatMoney(money.chiqim.karta)}` : '',
    },
    { label: 'Foyda', value: show(money?.foyda), note: 'Sotuv − Tan narx − Xarajat' },
  ];
}

/** The pinned Kassa figure: `+` on zero and above, an ASCII minus below. */
export function signedKassa(kassa: string): string {
  return `${Number(kassa) >= 0 ? '+' : ''}${formatMoney(kassa)}`;
}

/** Kunlik moliya's lead tiles: Sotuv, Tan narx, Xarajat, Foyda. */
export function financeTiles(money: DayMoney, portions: number): Figure[] {
  return [
    { label: 'Sotuv', value: formatMoney(money.sotuv), note: `${portions} ta porsiya` },
    { label: 'Tan narx', value: formatMoney(money.tanNarx), note: 'Sotilgan ovqat tan narxi' },
    { label: 'Xarajat', value: formatMoney(money.xarajat), note: 'Mahsulot xaridi va ochiq avanssiz' },
    { label: 'Foyda', value: formatMoney(money.foyda), note: 'Sotuv − Tan narx − Xarajat' },
  ];
}

/**
 * The drawer panel's figures that are not a plain read of one field. Chiqim (naqd) is shown as two
 * indented rows that add up to it: Mahsulot xaridi, and Boshqa (the rest of the naqd Chiqim).
 */
export function drawerFigures(money: DayMoney, purchasesTotal: number | string) {
  const other = Number(money.chiqim.naqd) - Number(purchasesTotal);
  return {
    mahsulotXaridi: formatMoney(purchasesTotal),
    boshqa: formatMoney(other),
    kartaKirim: formatMoney(money.kirim.karta),
    kartaChiqim: formatMoney(money.chiqim.karta),
  };
}

/** Money paid out, shown with a minus; zero is a plain `0`, never `-0`. */
export function signedOut(value: string | number): string {
  return Number(value) > 0 ? `-${formatMoney(value)}` : formatMoney(value);
}

/** The Xizmat haqi row under the dish table: the waiters' money, not part of the food `Jami`. */
export function xizmatRow(serviceLine: { qty: number; amount: string }): { label: string; sub: string; value: string } | null {
  if (serviceLine.qty <= 0) return null;
  return { label: 'Xizmat haqi', sub: `ofitsiantlarniki · ${serviceLine.qty} kishi`, value: formatMoney(serviceLine.amount) };
}

/** The Chegirma row between the dish `Jami` (gross food) and the Sotuv tile (net): read from the payload, on a discount day only. */
export function chegirmaRow(discounts: string): { label: string; sub: string; value: string } | null {
  if (!(Number(discounts) > 0)) return null;
  return { label: 'Chegirma', sub: 'Sotuv = Ovqat jami − Chegirma', value: signedOut(discounts) };
}

export type XarajatWriteOffRow = { key: string; label: string; name: string; amount: string };

/**
 * Kunlik moliya's Xarajat section beyond the expense rows: one row per write-off loss of the day
 * (it is Xarajat but no money moved) and the section total, which is the Xarajat tile's own
 * figure `money.xarajat`. The rows come from the ledger's own write-off list; nothing is summed here.
 */
export function xarajatSection(data: {
  money: DayMoney;
  operatingExpensesTotal: { count: number };
  writeOffs: WriteOffRow[];
}): { writeOffRows: XarajatWriteOffRow[]; total: string; count: number } {
  return {
    writeOffRows: data.writeOffs.map((w) => ({
      key: `${w.kind}-${w.id}`,
      label: w.kind === 'AVANS' ? 'Hisobdan chiqarilgan avans' : 'Hisobdan chiqarilgan qarz',
      name: w.name,
      amount: w.amount,
    })),
    total: data.money.xarajat,
    count: data.operatingExpensesTotal.count + data.writeOffs.length,
  };
}

/**
 * Kunlik moliya's dish table head. The last column is a dish's own margin (revenue less tan narx):
 * Ustama. Foyda is the day's profit (Sotuv - Tan narx - Xarajat) and stays on the tile.
 */
export const MEAL_TABLE_HEAD = ['Ovqat / Kategoriya', 'Soni', 'Ovqat jami', 'Tan narx', 'Ustama'] as const;
