import type { DayMoney } from '@/api/reports';
import { formatMoney } from './format';

/**
 * What Bugun and Kunlik moliya print, in the ledger's words (money rules D17).
 * Every figure is read from `money`; the only subtraction here is the panel's
 * "boshqa" sub-line, Chiqim (naqd) less Mahsulot xaridi.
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

/** The drawer panel's figures that are not a plain read of one field. */
export function drawerFigures(money: DayMoney, purchasesTotal: number | string, waiterPayouts: number | string = 0) {
  // Naqd Chiqim = Mahsulot xaridi + Ofitsiantlarga berildi (its own row) + boshqa.
  const other = Number(money.chiqim.naqd) - Number(purchasesTotal) - Number(waiterPayouts);
  return {
    kassa: formatMoney(money.kassa),
    chiqimSub: `Mahsulot xaridi ${formatMoney(purchasesTotal)} · boshqa ${formatMoney(other)}`,
    kartaKirim: formatMoney(money.kirim.karta),
    kartaChiqim: formatMoney(money.chiqim.karta),
  };
}
