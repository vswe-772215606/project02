import type { DayMoney } from '@/api/reports';
import type { FinanceDaily, WriteOffRow } from '@/api/finance';
import { writtenOffSubLine } from './debt-view';
import { formatMoney } from './format';

/**
 * What Bugun and Kunlik moliya print, in the ledger's words (money rules D17).
 * Every figure is read from `money` or a named payload field; nothing is subtracted here.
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
 * The drawer panel's figures that are not a plain read of one field. Chiqim (naqd) is shown as three
 * indented rows that add up to it: Mahsulot xaridi and Boshqa, both sent by the server from the expense
 * loop that builds the Naqd/Karta split, and Ofitsiantlarga berildi, the day's net waiter payouts that
 * the ledger adds to naqd Chiqim (D16). Nothing is subtracted here; each row is signed as money out.
 */
export function drawerFigures(
  money: DayMoney,
  naqdParts: { cashOutNaqdIngredient: string; cashOutNaqdOther: string },
  waiterPayouts: string,
) {
  return {
    mahsulotXaridi: signedOut(naqdParts.cashOutNaqdIngredient),
    ofitsiantlarga: signedOut(waiterPayouts),
    boshqa: signedOut(naqdParts.cashOutNaqdOther),
    kartaKirim: formatMoney(money.kirim.karta),
    kartaChiqim: formatMoney(money.chiqim.karta),
  };
}

/**
 * Money paid out, shown with a minus; zero is a plain `0`, never `-0`. A negative figure is money that
 * came back (more payout taken back than paid): `+`, never a doubled minus.
 */
export function signedOut(value: string | number): string {
  const n = Number(value);
  if (n > 0) return `-${formatMoney(n)}`;
  if (n < 0) return `+${formatMoney(-n)}`;
  return formatMoney(n);
}

/** The colour of a figure shown with `signedOut`: owed for a `-` (paid out), settled for a `+` (taken back), none at zero. */
export function outTone(value: string | number): 'text-owed' | 'text-success-ink' | undefined {
  const n = Number(value);
  return n > 0 ? 'text-owed' : n < 0 ? 'text-success-ink' : undefined;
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

/** `sub` is the second line: the debtor, or `hisobdan chiqarilgan: …` (with the debtor on the first line) when a later payment moved the loss. */
export type XarajatWriteOffRow = { key: string; label: string; name: string; amount: string; title: string; sub: string };
export type XarajatExpense = FinanceDaily['operatingExpenses'][number];
/** An Xarajat row at what it contributes. A same-day cancelled expense is one `cancelled` row at 0. */
export type XarajatRow = {
  id: string; reason: string; occurredAt: string; categoryName: string; paymentMethod: 'CASH' | 'CARD';
  amount: string; cancelled: boolean;
};
/**
 * An avans row at what it counts in the block: its full amount (Chiqim), or 0 when it was undone the same day (`CANCELLED`).
 * An avans undone on a LATER day still counts in full here (the cash left today): `UNDONE_LATER`, not struck through.
 * The undo of an EARLIER day's avans (old databases hold such rows) counts 0: `EARLIER_DAY_UNDO`, not struck either.
 */
export type AvansRow = {
  id: string; reason: string; occurredAt: string; categoryName: string; paymentMethod: 'CASH' | 'CARD';
  amount: string; status: XarajatExpense['repayStatus'] | 'CANCELLED' | 'UNDONE_LATER' | 'EARLIER_DAY_UNDO';
};

/**
 * Kunlik moliya's Xarajat section. Every row is shown at the contribution the server computed for it
 * (`operating`, lib/expense-contribution); nothing is recomputed here. The rows plus the write-off
 * losses add up to `money.xarajat`. An avans is Chiqim, not Xarajat, so it goes to its own block; an
 * expense and its undo row from the same day fold into one cancelled row at 0.
 */
export function xarajatSection(data: {
  money: DayMoney;
  operatingExpenses: XarajatExpense[];
  writeOffs: WriteOffRow[];
  avansTotal: string;
}): { rows: XarajatRow[]; writeOffRows: XarajatWriteOffRow[]; total: string; count: number; avansRows: AvansRow[]; avansTotal: string } {
  const byId = new Map(data.operatingExpenses.map((e) => [e.id, e]));
  // An undo row whose original is in the same list is folded into that original.
  const foldedUndo = new Set(
    data.operatingExpenses.filter((e) => e.status === 'REVERSAL' && e.reversedExpenseId && byId.has(e.reversedExpenseId)).map((e) => e.id),
  );
  const undoneToday = new Set(
    data.operatingExpenses.filter((e) => e.status === 'REVERSAL' && e.reversedExpenseId && byId.has(e.reversedExpenseId)).map((e) => e.reversedExpenseId as string),
  );
  const rows: XarajatRow[] = [];
  const avansRows: AvansRow[] = [];
  for (const e of data.operatingExpenses) {
    if (foldedUndo.has(e.id) && !e.isAvans) continue;
    const base = { id: e.id, reason: e.reason, occurredAt: e.occurredAt, categoryName: e.categoryName, paymentMethod: e.paymentMethod };
    if (e.isAvans) {
      if (foldedUndo.has(e.id)) continue;
      // Each avans row shows the `counted` the server sent (the rows add up to `avansTotal`); the status only names it:
      // an undo row of an earlier day, an avans undone the same day (CANCELLED), or undone on a later day.
      const status: AvansRow['status'] = e.status === 'REVERSAL' ? 'EARLIER_DAY_UNDO'
        : e.status === 'ACTIVE' ? e.repayStatus
        : undoneToday.has(e.id) ? 'CANCELLED' : 'UNDONE_LATER';
      avansRows.push({ ...base, amount: e.counted ?? '0', status });
      continue;
    }
    if (undoneToday.has(e.id)) rows.push({ ...base, amount: '0', cancelled: true });
    else rows.push({ ...base, amount: e.operating, cancelled: false });
  }
  const writeOffRows = data.writeOffs.map((w) => {
    const label = w.kind === 'AVANS' ? 'Hisobdan chiqarilgan avans' : 'Hisobdan chiqarilgan qarz';
    const held = writtenOffSubLine(w.writtenOffAmount);
    // The amount is the loss as it stands (what money.xarajat counts); `held` says what was written off.
    return { key: `${w.kind}-${w.id}`, label, name: w.name, amount: w.amount, title: held ? `${label} · ${w.name}` : label, sub: held ?? w.name };
  });
  return { rows, writeOffRows, total: data.money.xarajat, count: rows.length + writeOffRows.length, avansRows, avansTotal: data.avansTotal };
}

/**
 * Kunlik moliya's dish table head. The last column is a dish's own margin (revenue less tan narx):
 * Ustama. Foyda is the day's profit (Sotuv - Tan narx - Xarajat) and stays on the tile.
 */
export const MEAL_TABLE_HEAD = ['Ovqat / Kategoriya', 'Soni', 'Ovqat jami', 'Tan narx', 'Ustama'] as const;

/** One Mahsulot xaridi row at what it counts in the block. A same-day cancelled purchase is one `cancelled` row at 0. */
export type FoodPurchaseRow = {
  id: string; reason: string; occurredAt: string; paymentMethod: 'CASH' | 'CARD'; amount: string;
  /** Undone the same day: struck through, `Bekor qilingan`. */
  cancelled: boolean;
  /** The undo of an earlier day's purchase (counts 0 here): not struck, `Oldingi kun yozuvi bekor qilingan`. */
  earlierDayUndo: boolean;
};

/**
 * Kunlik moliya's Mahsulot xaridi block. Rows are read from `foodPurchases`: each shows its `counted` share of
 * the total, a purchase and its same-day undo fold into one cancelled row at 0, so the rows add up to `total`.
 * `naqd` is the cash panel's Mahsulot xaridi row and `karta` the part paid by card; nothing is added here.
 */
export function foodPurchasesBlock(fp: FinanceDaily['foodPurchases']): {
  rows: FoodPurchaseRow[]; total: string; naqd: string; karta: string; count: number;
  /** The Shundan naqd / Shundan karta pair adds nothing when no card was used, so it is shown only when `karta` is not 0. */
  showSplit: boolean;
} | null {
  if (fp.items.length === 0) return null;
  const ids = new Set(fp.items.map((i) => i.id));
  const undone = new Set(fp.items.filter((i) => i.status === 'REVERSAL' && i.reversedExpenseId && ids.has(i.reversedExpenseId)).map((i) => i.reversedExpenseId as string));
  const rows: FoodPurchaseRow[] = [];
  for (const i of fp.items) {
    if (i.status === 'REVERSAL' && i.reversedExpenseId && ids.has(i.reversedExpenseId)) continue; // folded into its original
    const base = { id: i.id, reason: i.reason, occurredAt: i.occurredAt, paymentMethod: i.paymentMethod };
    if (undone.has(i.id)) rows.push({ ...base, amount: '0', cancelled: true, earlierDayUndo: false });
    else rows.push({ ...base, amount: i.counted, cancelled: false, earlierDayUndo: i.status === 'REVERSAL' }); // a cross-day undo counts 0 and says so
  }
  return { rows, total: fp.total, naqd: fp.naqd, karta: fp.karta, count: rows.length, showSplit: Number(fp.karta) !== 0 };
}

/** Where the Tan narxsiz taomlar line sends the reader: Ombor's Tan narxsiz filter. */
export const TANNARXSIZ_PATH = '/ombor?filter=tannarx';

/** The to-do line on Kunlik moliya: dishes without a tan narx. Shown only when there are some. */
export function tannarxsizLine(count: number): { label: string; note: string; action: string; to: string } | null {
  if (!(count > 0)) return null;
  return {
    label: `Tan narxsiz taomlar: ${count}`,
    note: "Bu taomlar sotilganda tan narx 0 deb olinadi, shuning uchun kunlik Foyda haqiqatdan katta ko'rinadi.",
    action: 'Omborda kiritish',
    to: TANNARXSIZ_PATH,
  };
}
