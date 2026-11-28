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
    totals: { qty: 13, revenue: '171000', cogs: '73000', profit: '98000', rounding: null },
  },
  pnl: { expensesByCategory: [{ categoryName: 'Operatsion', amount: '40000' }], grossRevenue: '171000', discount: '6000' },
  chiqimByCategory: [{ categoryName: 'Mahsulot xaridi', amount: '80000' }, { categoryName: 'Operatsion', amount: '90000' }],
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

  it("the Sotuv sheet's per-category margin is Ustama; Foyda is only the day's profit", async () => {
    const wb = await buildSummaryWorkbook(DAY);
    const head = wb.getWorksheet('Sotuv')!.getRow(1).values as unknown[];
    expect(head.slice(1)).toEqual(['Kategoriya', 'Soni', 'Ovqat jami', 'Tan narx', 'Ustama (chegirmagacha)']);
  });

  // Two-day range 16-17 Nov: Gaz 15 000 Naqd on the 16th undone on the 17th (the cash left on the 16th, so
  // the undo offsets nothing), an avans 50 000 Naqd, Servis 7 000 Karta undone the same day.
  //   Chiqim = Naqd 15 000 + 50 000 + (7 000 - 7 000 on karta) = 65 000. Per category (same rule): Operatsion 65 000.
  // The list's own sum is what the sheet must show under 'Chiqim turkumlari'.
  it("range sheet: the 'Chiqim turkumlari' rows sum to Chiqim", async () => {
    const range: WorkbookSummary = {
      ...DAY,
      from: '2026-11-16', to: '2026-11-17',
      chiqimByCategory: [{ categoryName: 'Operatsion', amount: '55000' }, { categoryName: 'Avans', amount: '10000' }],
      money: { ...DAY.money, chiqim: { naqd: '65000', karta: '0', jami: '65000' }, kassa: '65000' },
    };
    const rows = rowsOf((await buildSummaryWorkbook(range)).getWorksheet('Kirim va chiqim')!);
    const labels = rows.map((r) => r.label);
    const head = labels.indexOf('Chiqim turkumlari');
    const jami = labels.indexOf('Chiqim');
    expect(head).toBeGreaterThan(-1);
    const listed = rows.slice(head + 1, jami);
    expect(listed.map((r) => [r.label, r.value])).toEqual([['Operatsion', 55000], ['Avans', 10000]]);
    expect(listed.reduce((sum, r) => sum + (r.value as number), 0)).toBe(rows[jami]!.value);
    // C7: Naqd and Karta are the split of that total, after it, never parts listed beside the categories.
    expect(rows.slice(jami + 1, jami + 3).map((r) => [r.label, r.value])).toEqual([['Shundan naqd', 65000], ['Shundan karta', 0]]);
  });

  // Hand-computed: Taomlar cost 70 000.5 (its row shows 70 001, Ustama 160 000 - 70 000.5 = 89 999.5 -> 90 000); Choy 3 000 / 8 000.
  // The day's one Tan narx: profit 165 000 - 73 000.5 - 40 000 = 51 999.5 -> 52 000, so money.tanNarx = 165 000 - 40 000 - 52 000
  // = 73 000. JAMI reads it: Tan narx 73 000 (the Xarajat sheet's), Ustama 171 000 - 73 000 = 98 000. The rows add up to
  // 73 001 / 98 000, so the server's Yaxlitlash farqi row is -1 / 0 and rows + it = JAMI in every column.
  it("the Sotuv JAMI row carries the one Tan narx, and a Yaxlitlash farqi row makes the rows add up to it", async () => {
    const tie: WorkbookSummary = {
      ...DAY,
      incomes: {
        byMenuCategory: [
          { categoryName: 'Taomlar', qty: 8, revenue: '160000', cogs: '70001', profit: '90000' },
          { categoryName: 'Choy va non', qty: 5, revenue: '11000', cogs: '3000', profit: '8000' },
        ],
        totals: { qty: 13, revenue: '171000', cogs: '73000', profit: '98000', rounding: { cogs: '-1', profit: '0' } },
      },
    };
    const ws = (await buildSummaryWorkbook(tie)).getWorksheet('Sotuv')!;
    const rows = [2, 3, 4, 5].map((i) => ws.getRow(i).values as unknown[]);
    expect(rows.map((r) => r.slice(1))).toEqual([
      ['Taomlar', 8, 160000, 70001, 90000],
      ['Choy va non', 5, 11000, 3000, 8000],
      ['Yaxlitlash farqi', undefined, undefined, -1, 0],
      ['JAMI', 13, 171000, 73000, 98000],
    ]);
    expect(ws.getRow(5).getCell(5).numFmt).toBe(SOM_NUM_FMT);
    // JAMI's Tan narx is the Xarajat sheet's Tan narx: one word, one number.
    const xarajat = rowsOf((await buildSummaryWorkbook(tie)).getWorksheet('Xarajat')!);
    expect(xarajat.find((r) => r.label === 'Tan narx')!.value).toBe(-73000);
  });

  it('Sotuv hand-computed day: category rows and JAMI', async () => {
    const ws = (await buildSummaryWorkbook(DAY)).getWorksheet('Sotuv')!;
    expect([2, 3, 4].map((i) => (ws.getRow(i).values as unknown[]).slice(1))).toEqual([
      ['Taomlar', 8, 160000, 70000, 90000],
      ['Choy va non', 5, 11000, 3000, 8000],
      ['JAMI', 13, 171000, 73000, 98000],
    ]);
  });

  it('a money cell is a number with the literal-space format; a negative keeps its own sign', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    const kassa = wb.getWorksheet('Yakun')!.getRows(1, 20)!.map((r) => r.getCell(1).value === 'Kassa (naqd)' ? r.getCell(2) : null).find(Boolean)!;
    expect(kassa.value).toBe(-40000);
    expect(kassa.numFmt).toBe('# ### ### ##0');
    // One section only: Excel prefixes the minus itself, so -40 000 shows as "-40 000", with no comma anywhere.
    const sotuv = wb.getWorksheet('Xarajat')!.getRows(1, 20)!.map((r) => r.getCell(1).value === 'Tan narx' ? r.getCell(2) : null).find(Boolean)!;
    expect([sotuv.value, sotuv.numFmt]).toEqual([-73000, '# ### ### ##0']);
    expect(kassa.numFmt).not.toMatch(/[,;]/);
  });

  it('on every sheet no money cell has a number format with a comma (a viewer would show its own separator)', async () => {
    for (const summary of [DAY, { ...DAY, from: '2026-09-28', waiterPayouts: '25000' }]) {
      const wb = await buildSummaryWorkbook(summary);
      const formats: string[] = [];
      for (const ws of wb.worksheets) {
        ws.eachRow((row) => row.eachCell((cell) => {
          if (typeof cell.value === 'number' && cell.numFmt) formats.push(cell.numFmt);
        }));
      }
      expect(formats.length).toBeGreaterThan(10);
      expect(formats.filter((f) => f.includes(','))).toEqual([]);
    }
  });

  it('Davr boshi and Davr oxiri read as dd.mm.yyyy like the PDF and Telegram', async () => {
    const wb = await buildSummaryWorkbook({ ...DAY, from: '2026-09-28', to: '2026-09-29' });
    const rows = Object.fromEntries(rowsOf(wb.getWorksheet('Yakun')!).map((r) => [r.label, r.value]));
    expect([rows['Davr boshi'], rows['Davr oxiri']]).toEqual(['28.09.2026', '29.09.2026']);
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
    expect(kc['Shundan naqd'] as number + (kc['Shundan karta'] as number)).toBe(kc['Chiqim']);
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
    expect(labels.indexOf('Ofitsiantlarga berildi')).toBeLessThan(labels.indexOf('Chiqim'));
    // C7: the parts, then Chiqim, then its Naqd/Karta split.
    const head = labels.indexOf('Chiqim turkumlari');
    expect(labels.slice(head + 1, head + 7)).toEqual(['Mahsulot xaridi', 'Operatsion', 'Ofitsiantlarga berildi', 'Chiqim', 'Shundan naqd', 'Shundan karta']);
    const kc = Object.fromEntries(rows.map((r) => [r.label, r.value]));
    expect(kc['Ofitsiantlarga berildi']).toBe(45000);
    expect((kc['Mahsulot xaridi'] as number) + (kc['Operatsion'] as number) + (kc['Ofitsiantlarga berildi'] as number)).toBe(kc['Chiqim']);
  });

  it('a day without payouts shows no such row', async () => {
    const wb = await buildSummaryWorkbook(DAY);
    expect(rowsOf(wb.getWorksheet('Kirim va chiqim')!).map((r) => r.label)).not.toContain('Ofitsiantlarga berildi');
  });
});
