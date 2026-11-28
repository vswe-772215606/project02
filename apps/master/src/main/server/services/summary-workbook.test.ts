// apps/master/src/main/server/services/summary-workbook.test.ts
import { describe, expect, it } from 'vitest';
import { SOM_NUM_FMT, buildSummaryWorkbook, type WorkbookSummary } from './summary-workbook';

// The tested day of e2e/07-day.test.ts, as GET /api/reports/summary returns it.
const DAY: WorkbookSummary = {
  from: '2026-09-29',
  to: '2026-09-29',
  incomes: {
    byMenuCategory: [
      { categoryName: 'Taomlar', qty: 8, revenue: '160000', cogs: '70000', profit: '90000' },
      { categoryName: 'Choy va non', qty: 5, revenue: '11000', cogs: '3000', profit: '8000' },
    ],
    totals: { qty: 13, revenue: '171000', cogs: '73000' },
  },
  pnl: { expensesByCategory: [{ categoryName: 'Operatsion', amount: '40000' }], grossRevenue: '171000', discount: '6000' },
  cash: { expensesByCategory: [{ categoryName: 'Mahsulot xaridi', amount: '80000' }, { categoryName: 'Operatsion', amount: '90000' }] },
  waiterPayouts: '0',
  money: {
    sotuv: '165000', xizmatHaqi: '25000', tanNarx: '73000',
    kirim: { naqd: '130000', karta: '50000', jami: '180000' },
    chiqim: { naqd: '170000', karta: '0', jami: '170000' },
    xarajat: '40000', kassa: '-40000', foyda: '52000',
  },
};

const rowsOf = (sheet: { eachRow: (cb: (row: { getCell: (c: number) => { value: unknown; numFmt?: string } }) => void) => void }) => {
  const out: Array<{ label: unknown; value: unknown; numFmt?: string }> = [];
  sheet.eachRow((row) => out.push({ label: row.getCell(1).value, value: row.getCell(2).value, numFmt: row.getCell(2).numFmt }));
  return out;
};

describe('buildSummaryWorkbook (money rules D17, §4 33)', () => {
  it('names its sheets in the ledger\'s words', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    expect(wb.worksheets.map((s) => s.name)).toEqual(['Sotuv', 'Xarajat', 'Kirim va chiqim', 'Yakun']);
  });

  it('Yakun shows the day\'s words as numbers, space-grouped', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    const yakun = rowsOf(wb.getWorksheet('Yakun')!).filter((r) => typeof r.value === 'number');
    expect(yakun.map((r) => [r.label, r.value])).toEqual([
      ['Sotuv', 165000], ['Xizmat haqi', 25000], ['Tan narx', 73000], ['Xarajat', 40000], ['Foyda', 52000],
      ['Kirim', 180000], ['Chiqim', 170000], ['Kassa (naqd)', -40000], ['Karta kirim', 50000],
    ]);
    expect(new Set(yakun.map((r) => r.numFmt))).toEqual(new Set([SOM_NUM_FMT]));
  });

  it('no money cell anywhere is formatted with a comma', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    const formats = wb.worksheets.flatMap((s) => rowsOf(s).map((r) => r.numFmt ?? ''));
    expect(formats.filter((f) => f.includes(','))).toEqual([]);
  });

  it('Kirim va chiqim ends with the cash-only Kassa', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    const last = rowsOf(wb.getWorksheet('Kirim va chiqim')!).at(-1)!;
    expect([last.label, last.value]).toEqual(['KASSA (naqd)', -40000]);
  });

  // Hand-computed: 171 000 - 6 000 = 165 000 Sotuv; 165 000 - 73 000 - 40 000 = 52 000 Foyda;
  // Kirim 130 000 + 50 000 = 180 000; Chiqim 170 000; Kassa 130 000 - 170 000 = -40 000.
  it('Xarajat and Kirim va chiqim lines add up as printed', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    const x = rowsOf(wb.getWorksheet('Xarajat')!).slice(-6).map((r) => [r.label, r.value]);
    expect(x).toEqual([['Ovqat jami', 171000], ['Chegirma', -6000], ['Sotuv', 165000], ['Tan narx', -73000], ['Xarajat', -40000], ['FOYDA', 52000]]);
    expect(171000 - 6000).toBe(165000);
    expect(165000 - 73000 - 40000).toBe(52000);
    const kc = Object.fromEntries(rowsOf(wb.getWorksheet('Kirim va chiqim')!).map((r) => [r.label, r.value]));
    expect(kc['Kirim (naqd)'] as number + (kc['Kirim (karta)'] as number)).toBe(kc['Kirim']);
    expect(kc['Chiqim (naqd)'] as number + (kc['Chiqim (karta)'] as number)).toBe(kc['Chiqim']);
    const sotuv = rowsOf(wb.getWorksheet('Sotuv')!).at(-1)!;
    expect(sotuv.label).toBe('JAMI');
  });
});

// Hand-computed: expense categories 80 000 + 90 000 = 170 000, and 45 000 paid to waiters, so Chiqim
// (naqd) = 215 000 and the rows above it add up to it.
describe('buildSummaryWorkbook, a period with waiter payouts (D16)', () => {
  const PAID: WorkbookSummary = {
    ...DAY,
    waiterPayouts: '45000',
    money: { ...DAY.money, chiqim: { naqd: '215000', karta: '0', jami: '215000' }, kassa: '-85000' },
  };

  it('Kirim va chiqim lists Ofitsiantlarga berildi between the categories and Chiqim, and the rows add up', async () => {
    const wb = await buildSummaryWorkbook(PAID);
    const rows = rowsOf(wb.getWorksheet('Kirim va chiqim')!);
    const labels = rows.map((r) => r.label);
    expect(labels.indexOf('Ofitsiantlarga berildi')).toBeGreaterThan(labels.indexOf('Operatsion'));
    expect(labels.indexOf('Ofitsiantlarga berildi')).toBeLessThan(labels.indexOf('Chiqim (naqd)'));
    const kc = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(kc['Ofitsiantlarga berildi']).toBe(45000);
    expect((kc['Mahsulot xaridi'] as number) + (kc['Operatsion'] as number) + (kc['Ofitsiantlarga berildi'] as number)).toBe(kc['Chiqim']);
  });

  it('a day without payouts shows no such row', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    expect(rowsOf(wb.getWorksheet('Kirim va chiqim')!).map((r) => r.label)).not.toContain('Ofitsiantlarga berildi');
  });
});
