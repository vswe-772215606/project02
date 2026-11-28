import type { Worksheet } from 'exceljs';
import type { DayMoney } from '../lib/day-money';
import { formatDayKeyUZ } from '../lib/format';

/**
 * The /excel workbook of the Telegram bot, built from `reportsService.summary()` (money rules D9,
 * D17; §4 33). Every figure is read from `money` or the summary's own fields; the lines of a sheet
 * are the ledger's words, so Kirim naqd + karta = Kirim and Sotuv - Tan narx - Xarajat = Foyda as
 * printed. Imports nothing that touches Prisma.
 */

/**
 * Literal spaces group the digits, so a phone shows the same figure as the till. Excel's `#,##0`
 * shows the viewer's own separator (a comma on most phones). A negative reads `-  40 000`.
 */
export const SOM_NUM_FMT = '# ### ### ##0';

/** The structural subset of the summary this workbook reads. */
export type WorkbookSummary = {
  from: string;
  to: string;
  incomes: {
    byMenuCategory: Array<{ categoryName: string; qty: number; revenue: string; cogs: string; profit: string }>;
    /** Jami: `cogs` is the period's one Tan narx (money.tanNarx), `profit` Ovqat jami less it; `rounding` is the rows' gap to it. */
    totals: { qty: number; revenue: string; cogs: string; profit: string; rounding: { cogs: string; profit: string } | null };
  };
  pnl: { expensesByCategory: Array<{ categoryName: string; amount: string }>; grossRevenue: string; discount: string };
  /** The Chiqim line's breakdown; adds up to `money.chiqim.jami` with `waiterPayouts`. */
  chiqimByCategory: Array<{ categoryName: string; amount: string }>;
  /** What waiters were paid in the period: naqd Chiqim beside the expense categories (D16). */
  waiterPayouts: string;
  money: DayMoney;
};

export async function buildSummaryWorkbook(report: WorkbookSummary) {
  const ExcelJS = (await import('exceljs')).default;
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Chayxana POS';
  wb.created = new Date();
  const m = report.money;
  const bold = { bold: true };
  const num = (value: string | number): number => Number(value);

  const money = (sheet: Worksheet, label: string, value: string | number, opts?: { bold?: boolean; negate?: boolean }) => {
    const n = num(value);
    const row = sheet.addRow([label, opts?.negate ? -n : n]);
    row.getCell(2).numFmt = SOM_NUM_FMT;
    if (opts?.bold) row.font = bold;
    return row;
  };
  const sheetOf = (name: string, widths: number[], headers: string[]) => {
    const ws = wb.addWorksheet(name);
    ws.columns = headers.map((header, i) => ({ header, width: widths[i] }));
    ws.getRow(1).font = bold;
    return ws;
  };

  // 1) Sotuv — by menu category
  const sotuv = sheetOf('Sotuv', [28, 8, 16, 16, 22], ['Kategoriya', 'Soni', 'Ovqat jami', 'Tan narx', 'Ustama (chegirmagacha)']);
  const addSotuvRow = (label: string, qty: number, revenue: string, cogs: string, profit: string, isBold = false) => {
    const row = sotuv.addRow([label, qty, num(revenue), num(cogs), num(profit)]);
    for (const c of [3, 4, 5]) row.getCell(c).numFmt = SOM_NUM_FMT;
    if (isBold) row.font = bold;
  };
  for (const r of report.incomes.byMenuCategory) addSotuvRow(r.categoryName, r.qty, r.revenue, r.cogs, r.profit);
  const t = report.incomes.totals;
  // Each row rounded its own cost; the server sends the gap to the one Tan narx as its own row, so
  // the rows and it add up to JAMI in every column, and JAMI's Tan narx is the Xarajat sheet's.
  if (t.rounding) {
    const gap = sotuv.addRow(['Yaxlitlash farqi', null, null, num(t.rounding.cogs), num(t.rounding.profit)]);
    for (const c of [4, 5]) gap.getCell(c).numFmt = SOM_NUM_FMT;
  }
  addSotuvRow('JAMI', t.qty, t.revenue, t.cogs, t.profit, true);

  // 2) Xarajat — operating expense and the Foyda line
  const xarajat = sheetOf('Xarajat', [30, 18], ['Kategoriya', 'Summa']);
  for (const r of report.pnl.expensesByCategory) money(xarajat, r.categoryName, r.amount);
  xarajat.addRow([]);
  money(xarajat, 'Ovqat jami', report.pnl.grossRevenue);
  money(xarajat, 'Chegirma', report.pnl.discount, { negate: true });
  money(xarajat, 'Sotuv', m.sotuv);
  money(xarajat, 'Tan narx', m.tanNarx, { negate: true });
  money(xarajat, 'Xarajat', m.xarajat, { negate: true });
  money(xarajat, 'FOYDA', m.foyda, { bold: true });

  // 3) Kirim va chiqim — the money that moved
  const kc = sheetOf('Kirim va chiqim', [30, 18], ["Ko'rsatkich", 'Summa']);
  money(kc, 'Kirim (naqd)', m.kirim.naqd);
  money(kc, 'Kirim (karta)', m.kirim.karta);
  money(kc, 'Kirim', m.kirim.jami, { bold: true });
  kc.addRow([]);
  kc.addRow(['Chiqim turkumlari']).font = bold;
  for (const r of report.chiqimByCategory) money(kc, r.categoryName, r.amount);
  // The categories and this row are the parts of Chiqim: they add up to it.
  if (num(report.waiterPayouts) !== 0) money(kc, 'Ofitsiantlarga berildi', report.waiterPayouts);
  money(kc, 'Chiqim', m.chiqim.jami, { bold: true });
  // The same total split by payment method, after it (not more parts).
  money(kc, 'Shundan naqd', m.chiqim.naqd);
  money(kc, 'Shundan karta', m.chiqim.karta);
  kc.addRow([]);
  money(kc, 'KASSA (naqd)', m.kassa, { bold: true });

  // 4) Yakun
  const yakun = sheetOf('Yakun', [30, 18], ["Ko'rsatkich", 'Summa']);
  yakun.addRow(['Davr boshi', formatDayKeyUZ(report.from)]);
  yakun.addRow(['Davr oxiri', formatDayKeyUZ(report.to)]);
  money(yakun, 'Sotuv', m.sotuv);
  money(yakun, 'Xizmat haqi', m.xizmatHaqi);
  money(yakun, 'Tan narx', m.tanNarx);
  money(yakun, 'Xarajat', m.xarajat);
  money(yakun, 'Foyda', m.foyda);
  money(yakun, 'Kirim', m.kirim.jami);
  money(yakun, 'Chiqim', m.chiqim.jami);
  money(yakun, 'Kassa (naqd)', m.kassa);
  money(yakun, 'Karta kirim', m.kirim.karta);

  return wb;
}
