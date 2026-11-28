import { describe, expect, it } from 'vitest';
import { DebtStatus, OrderStatus } from '@prisma/client';
import PDFDocument from 'pdfkit';
import { ORDERS_COLUMN_WEIGHTS, PDF_TEXT, STATUS_LABEL_UZ, debtTable, dishTable, expenseTables, ledgerBlocks, ordersTable, type PdfLedger } from './pdf-blocks';

// The tested day of e2e/07-day.test.ts. Hand computed:
//   Sotuv 171 000 - Chegirma 6 000 = 165 000; Foyda 165 000 - 73 000 - 40 000 = 52 000.
//   Kirim 110 000 + 50 000 + 0 + 0 + 20 000 = 180 000 (naqd 130 000, karta 50 000).
//   Chiqim 170 000 naqd; Kassa 130 000 - 170 000 = -40 000.
const LEDGER: PdfLedger = {
  sales: { gross: '171000', discount: '6000', debtSales: '30000', serviceCharge: '25000' },
  cashflow: { orderCash: '110000', orderCard: '50000', debtRepaidCash: '0', debtRepaidCard: '0', expenseReturns: '20000' },
  outflow: { expenseGross: '170000', expenseSameDayReversal: '0', waiterPayouts: '0' },
  money: {
    sotuv: '165000', xizmatHaqi: '25000', tanNarx: '73000',
    kirim: { naqd: '130000', karta: '50000', jami: '180000' },
    chiqim: { naqd: '170000', karta: '0', jami: '170000' },
    xarajat: '40000', kassa: '-40000', foyda: '52000',
  },
};

const parse = (v: string) => Number(v.replace(/ so'm$/, '').replace(/ /g, ''));

describe('ledgerBlocks (money rules D17, issue 13)', () => {
  const b = ledgerBlocks(LEDGER);

  it('Kirim prints every line, zeros included, and they add up', () => {
    expect(b.kirim.rows.map((r) => r.value)).toEqual(["110 000 so'm", "50 000 so'm", "0 so'm", "0 so'm", "20 000 so'm", "180 000 so'm"]);
    expect(b.kirim.rows.slice(0, 5).reduce((s, r) => s + parse(r.value), 0)).toBe(parse(b.kirim.rows[5]!.value));
    expect(b.kirim.rows.map((r) => r.label)).toEqual(["Naqd to'lov", "Karta to'lov", "Nasiya to'lovi (naqd)", "Nasiya to'lovi (karta)", 'Qaytgan avans', 'Kirim']);
  });

  // An avans day (e2e/17): Kiritilgan 50 000 avans + 7 000 Servis (Karta) = 57 000; the Servis undone the
  // same day, 7 000; Chiqim 57 000 - 7 000 = 50 000 = Naqd 50 000 + Karta 7 000 - 7 000 = 0.
  const AVANS_DAY: PdfLedger = {
    ...LEDGER,
    outflow: { expenseGross: '57000', expenseSameDayReversal: '7000', waiterPayouts: '0' },
    money: { ...LEDGER.money, chiqim: { naqd: '50000', karta: '0', jami: '50000' } },
  };

  it('Chiqim: Kiritilgan - Bekor = Chiqim, then the Naqd/Karta split of the same total', () => {
    const c = ledgerBlocks(AVANS_DAY).chiqim;
    expect(c.rows.map((r) => [r.label, r.value])).toEqual([
      ['Kiritilgan', "57 000 so'm"],
      ['Bekor qilingan (shu kun)', "-7 000 so'm"],
      ['Chiqim', "50 000 so'm"],
      ['Shundan naqd', "50 000 so'm"],
      ['Shundan karta', "0 so'm"],
    ]);
    expect(c.rows[2]).toMatchObject({ bold: true });
  });

  it('Chiqim parts are signed {label, amount} rows whose sum is the total, so a row can be inserted before it', () => {
    const c = ledgerBlocks(AVANS_DAY).chiqim;
    expect(c.parts).toEqual([{ label: 'Kiritilgan', amount: '57000' }, { label: 'Bekor qilingan (shu kun)', amount: '-7000' }]);
    expect(c.parts.reduce((s, p) => s + Number(p.amount), 0)).toBe(Number(AVANS_DAY.money.chiqim.jami));
    expect(Number(AVANS_DAY.money.chiqim.naqd) + Number(AVANS_DAY.money.chiqim.karta)).toBe(Number(AVANS_DAY.money.chiqim.jami));
    // The 07 day, nothing undone: parts 170 000 + 0 = 170 000.
    const plain = b.chiqim;
    expect(plain.parts.reduce((s, p) => s + Number(p.amount), 0)).toBe(170000);
    expect(plain.rows.map((r) => r.label)).toEqual(['Kiritilgan', 'Bekor qilingan (shu kun)', 'Chiqim', 'Shundan naqd', 'Shundan karta']);
  });

  // Hand computed: Kiritilgan 170 000 - Bekor 10 000 + Ofitsiantlarga berildi 45 000 = Chiqim 205 000 (all naqd).
  it('Chiqim: Kiritilgan - Bekor qilingan + Ofitsiantlarga berildi = Chiqim, as printed (a payout is naqd Chiqim)', () => {
    const day: PdfLedger = {
      ...LEDGER,
      outflow: { expenseGross: '170000', expenseSameDayReversal: '10000', waiterPayouts: '45000' },
      money: { ...LEDGER.money, chiqim: { naqd: '205000', karta: '0', jami: '205000' }, kassa: '-75000' },
    };
    const c = ledgerBlocks(day).chiqim;
    expect(c.rows.map((r) => [r.label, r.value])).toEqual([
      ['Kiritilgan', "170 000 so'm"],
      ['Bekor qilingan (shu kun)', "-10 000 so'm"],
      ['Ofitsiantlarga berildi', "45 000 so'm"],
      ['Chiqim', "205 000 so'm"],
      ['Shundan naqd', "205 000 so'm"],
      ['Shundan karta', "0 so'm"],
    ]);
    expect(c.parts).toEqual([
      { label: 'Kiritilgan', amount: '170000' },
      { label: 'Bekor qilingan (shu kun)', amount: '-10000' },
      { label: 'Ofitsiantlarga berildi', amount: '45000' },
    ]);
    // The parts sum to Chiqim; the printed rows above it do too.
    expect(c.parts.reduce((sum, p) => sum + Number(p.amount), 0)).toBe(205000);
    const [gross, reversal, payouts, jami, naqd, karta] = c.rows.map((r) => parse(r.value));
    expect(gross! + reversal! + payouts!).toBe(jami);
    expect(naqd! + karta!).toBe(jami);
  });

  it('cash taken back prints as a minus and the block still adds up', () => {
    const day: PdfLedger = {
      ...LEDGER,
      outflow: { expenseGross: '170000', expenseSameDayReversal: '0', waiterPayouts: '-5000' },
      money: { ...LEDGER.money, chiqim: { naqd: '165000', karta: '0', jami: '165000' } },
    };
    const c = ledgerBlocks(day).chiqim;
    expect(c.rows[2]).toMatchObject({ label: 'Ofitsiantlarga berildi', value: "-5 000 so'm" });
    expect(c.rows[2]!.value).not.toMatch(/--/);
    expect(c.parts.reduce((sum, p) => sum + Number(p.amount), 0)).toBe(Number(day.money.chiqim.jami));
  });

  it('Foyda hisobi: Sotuv - Tan narx - Xarajat = Foyda', () => {
    expect(b.foyda.title).toBe('Foyda hisobi');
    expect(b.foyda.rows.map((r) => r.label)).toEqual(['Sotuv', '- Tan narx', '- Xarajat', 'Foyda', 'Xizmat haqi (alohida)']);
    const [s, t, x, f] = b.foyda.rows.map((r) => parse(r.value));
    expect(s! + t! + x!).toBe(f);
    expect(b.foyda.rows[3]).toEqual({ label: 'Foyda', value: "52 000 so'm", bold: true, tone: 'good' });
  });

  it('Sotuv block and Yakuniy natija', () => {
    expect(b.sotuv.rows.map((r) => r.label)).toEqual(['Ovqat jami', 'Chegirma', 'Sotuv', 'Xizmat haqi (ofitsiantlarniki)', 'Nasiyaga sotildi']);
    expect(b.sotuv.rows[1]!.value).toBe("-6 000 so'm");
    expect(b.sotuv.rows[4]).toMatchObject({ value: "30 000 so'm", tone: 'warn' });
    expect(b.natija.title).toBe('Yakuniy natija');
    expect(b.natija.rows[1]).toEqual({ label: 'KASSA (naqd)', value: "-40 000 so'm", bold: true, tone: 'danger' });
    expect(b.natija.rows[2]).toMatchObject({ label: 'Karta kirim', value: "50 000 so'm" });
  });

  it('no value is grouped with a comma', () => {
    for (const block of Object.values(b)) for (const r of block.rows) expect(r.value).not.toMatch(/\d,\d{3}/);
  });
});

// Dish table of the tested day. Hand computed: 160 000 + 11 000 = 171 000 = Ovqat jami (before the
// 6 000 discount); the day's Sotuv is 165 000, so the column must not be called Sotuv.
describe('dishTable (money rules D17, X2)', () => {
  const meals = [
    { mealName: 'Osh', categoryName: 'Taomlar', qtyOrdered: 8, ordersCount: 5, grossSales: '160000', avgPerOrder: '32000' },
    { mealName: 'Choy', categoryName: null, qtyOrdered: 5, ordersCount: 3, grossSales: '11000', avgPerOrder: '3667' },
  ];
  const t = dishTable(meals, LEDGER.sales, { qty: 13, orders: 8 });

  it('names the money column Ovqat jami, in the header, the footer and the subtitle', () => {
    expect(t.headers).toEqual(['Taom', 'Turkum', 'Miqdor', 'Buyurtmalarda', 'Ovqat jami', "O'rt. 1 buyurtma"]);
    expect(t.subtitle).toBe("Har bir taom necha marta va qancha summaga (chegirmadan oldin) sotilgan");
    expect(t.subtitle).not.toMatch(/Sotuv/);
    expect(t.footer).toEqual(['JAMI (2 ta turdagi taom)', '', '13 dona', '8 ta', '171 000', '']);
  });

  it('prints each dish row from the payload, the footer from the ledger', () => {
    expect(t.rows.map((r) => r.map((c) => (typeof c === 'string' ? c : c.text)))).toEqual([
      ['Osh', 'Taomlar', '8', '5', '160 000', '32 000'],
      ['Choy', '—', '5', '3', '11 000', '3 667'],
    ]);
    expect(t.footer[4]).toBe('171 000');
  });
});

describe('sign display (minors a)', () => {
  const foyda = (over: Partial<PdfLedger['money']>) => ledgerBlocks({ ...LEDGER, money: { ...LEDGER.money, ...over } }).foyda.rows;
  it('a zero is printed without a sign', () => {
    expect(foyda({ tanNarx: '0', xarajat: '0' }).slice(1, 3).map((r) => r.value)).toEqual(["0 so'm", "0 so'm"]);
  });
  it('a minus is shown once, whatever the sign of the figure', () => {
    expect(foyda({ tanNarx: '73000' })[1]!.value).toBe("-73 000 so'm");
    expect(foyda({ tanNarx: '-73000' })[1]!.value).toBe("-73 000 so'm");
    expect(ledgerBlocks({ ...LEDGER, sales: { ...LEDGER.sales, discount: '0' } }).sotuv.rows[1]!.value).toBe("0 so'm");
  });
});

describe('a negative Xarajat (old cross-day reversal)', () => {
  const rows = (over: Partial<PdfLedger['money']>) =>
    ledgerBlocks({ ...LEDGER, money: { ...LEDGER.money, ...over } }).foyda.rows;
  it('prints the ledger figure once, with no operator in front of the label', () => {
    const r = rows({ xarajat: '-70000' })[2]!;
    expect(r.label).toBe('Xarajat');
    expect(r.value).toBe("-70 000 so'm");
    expect(`${r.label}  ${r.value}`).not.toMatch(/- Xarajat/);
    expect(r.value).not.toMatch(/--/);
  });
  it('a positive or zero Xarajat keeps the minus operator and one minus', () => {
    expect(rows({ xarajat: '70000' })[2]).toMatchObject({ label: '- Xarajat', value: "-70 000 so'm" });
    expect(rows({ xarajat: '0' })[2]).toMatchObject({ label: '- Xarajat', value: "0 so'm" });
  });
  it('Tan narx follows the same rule', () => {
    expect(rows({ tanNarx: '-5000' })[1]).toMatchObject({ label: 'Tan narx', value: "-5 000 so'm" });
  });
});

describe('PDF vocabulary (minors b, d)', () => {
  it('table headings use the ledger words or plain descriptions', () => {
    expect(PDF_TEXT.ordersMoney).toEqual(['Ovqat jami', 'Cheg. keyin']);
    expect(PDF_TEXT.waiterMoney).toBe('Sotuv');
    // The entry list holds expense entries only (C1): it is never called Chiqim.
    expect(PDF_TEXT.expenseList).toBe('Chiqim yozuvlari');
  });
  it('Kassa is only named for the cash-only figure', () => {
    expect(PDF_TEXT.moneySubtitle).toBe("Kirim va Chiqim: naqd va karta birga. Kassa (faqat naqd) — Yakuniy natija blokida.");
    expect(PDF_TEXT.moneySubtitle).not.toMatch(/^Kassa/);
  });
});

// The Chiqimlar page of a payout day (C1). Hand computed: Operatsion 50 000 + Mahsulot xaridi 30 000 = 80 000
// of expense entries (one 5 000 entry undone the same day: entries 85 000 - 5 000 = 80 000); 45 000 paid to
// waiters; the ledger's Chiqim 125 000 = 80 000 + 45 000.
describe('expenseTables (C1)', () => {
  const ledger: Pick<PdfLedger, 'outflow' | 'money'> = {
    outflow: { expenseGross: '85000', expenseSameDayReversal: '5000', waiterPayouts: '45000' },
    money: { ...LEDGER.money, chiqim: { naqd: '125000', karta: '0', jami: '125000' } },
  };
  const expenses = {
    byCategory: [{ categoryName: 'Operatsion', amount: '50000' }, { categoryName: 'Mahsulot xaridi', amount: '30000' }],
    net: '80000',
    items: [
      { occurredAt: '2026-11-03T05:00:00.000Z', categoryName: 'Operatsion', reason: 'Gaz', createdByName: 'Admin', signedAmount: '55000', status: 'ACTIVE' },
      { occurredAt: '2026-11-03T05:30:00.000Z', categoryName: 'Mahsulot xaridi', reason: 'Keldi: Osh', createdByName: 'Admin', signedAmount: '30000', status: 'ACTIVE' },
      { occurredAt: '2026-11-03T06:00:00.000Z', categoryName: 'Operatsion', reason: 'REVERSAL: Xato', createdByName: 'Admin', signedAmount: '-5000', status: 'REVERSAL' },
    ],
  };
  const t = expenseTables(expenses, ledger);
  const text = (c: string | { text: string }) => (typeof c === 'string' ? c : c.text);

  it('the category table lists the parts of the ledger Chiqim, Ofitsiantlarga berildi included, and its footer is Chiqim', () => {
    expect(t.categories.rows.map((r) => r.map(text))).toEqual([
      ['Operatsion', '50 000'], ['Mahsulot xaridi', '30 000'], ['Ofitsiantlarga berildi', '45 000'],
    ]);
    expect(t.categories.footer).toEqual(['Chiqim', '125 000']);
    expect(50000 + 30000 + 45000).toBe(Number(ledger.money.chiqim.jami));
  });

  it('on a day without payouts the category table has no payout row and still ends with the ledger Chiqim', () => {
    const plain = expenseTables(expenses, { ...ledger, outflow: { ...ledger.outflow, waiterPayouts: '0' }, money: { ...ledger.money, chiqim: { naqd: '80000', karta: '0', jami: '80000' } } });
    expect(plain.categories.rows.map((r) => text(r[0]!))).toEqual(['Operatsion', 'Mahsulot xaridi']);
    expect(plain.categories.footer).toEqual(['Chiqim', '80 000']);
  });

  it('the entry list holds expense entries only: it is Chiqim yozuvlari, its total Yozuvlar jami, never Chiqim or JAMI', () => {
    expect(t.items.title).toBe('Chiqim yozuvlari');
    expect(t.items.footer[0]).toBe('Yozuvlar jami');
    expect(t.items.footer.at(-1)).toBe('80 000');
    expect(t.items.rows.map((r) => text(r.at(-1)!))).toEqual(['55 000', '30 000', '-5 000']);
    expect(55000 + 30000 - 5000).toBe(80000);
    expect(t.items.footer.join(' ')).not.toMatch(/Chiqim|JAMI/);
  });
});

// The orders register of a day with one cancelled bill (C2). Hand computed over the CLOSED bills only:
// Ovqat jami 60 000 + 40 000 = 100 000; after the discount 55 000 + 40 000 = 95 000; Xizmat haqi 5 000; Naqd 60 000,
// Karta 20 000, Nasiya 20 000. Chegirmadan keyin 95 000 + Xizmat haqi 5 000 = 100 000 = Naqd + Karta + Nasiya.
// The cancelled 30 000 bill is listed with dashes and never summed. The footer is READ from the ledger (sales.gross,
// money.sotuv, sales.serviceCharge, cashflow.orderCash/orderCard, sales.debtSales), not added up from the rows.
describe('ordersTable (C2)', () => {
  const rows = [
    { at: '2026-11-03T07:00:00.000Z', orderNumber: 'A1', tableName: 'Stol 1', waiterName: 'Aziz', status: 'CLOSED', gross: '60000', net: '55000', service: '5000', cash: '60000', card: '0', debt: '0' },
    { at: '2026-11-03T08:00:00.000Z', orderNumber: 'A2', tableName: null, waiterName: 'Bekzod', status: 'CANCELED', gross: '30000', net: '30000', service: '3000', cash: '0', card: '0', debt: '0' },
    { at: '2026-11-03T09:00:00.000Z', orderNumber: 'A3', tableName: 'Stol 2', waiterName: 'Aziz', status: 'CLOSED', gross: '40000', net: '40000', service: '0', cash: '0', card: '20000', debt: '20000' },
  ];
  const ledger: Pick<PdfLedger, 'sales' | 'cashflow' | 'money'> = {
    sales: { gross: '100000', discount: '5000', debtSales: '20000', serviceCharge: '5000' },
    cashflow: { ...LEDGER.cashflow, orderCash: '60000', orderCard: '20000' },
    money: { ...LEDGER.money, sotuv: '95000' },
  };
  const t = ordersTable(rows, ledger);
  const num = (v: unknown) => Number(String(v).replace(/ /g, ''));
  const text = (c: unknown) => (typeof c === 'string' ? c : (c as { text: string }).text);

  it('the footer is the ledger figures and the listed closed rows add up to it', () => {
    expect(t.headers.slice(5)).toEqual(['Ovqat jami', 'Cheg. keyin', 'Xizmat haqi', 'Naqd', 'Karta', 'Nasiya']);
    expect(t.footer).toEqual(['JAMI', '2 ta', '', '', '', '100 000', '95 000', '5 000', '60 000', '20 000', '20 000']);
    expect(t.rows).toHaveLength(3);
    const closedRows = t.rows.filter((r) => text(r[4]) === 'Yopilgan');
    for (let col = 5; col <= 10; col++) {
      expect(closedRows.reduce((s, r) => s + num(text(r[col])), 0)).toBe(num(t.footer[col]));
    }
  });

  it('the footer adds up as printed: Chegirmadan keyin + Xizmat haqi = Naqd + Karta + Nasiya', () => {
    const f = t.footer.map(num);
    expect(f[6]! + f[7]!).toBe(f[8]! + f[9]! + f[10]!);
  });

  it('the footer is read from the ledger, not summed from the rows', () => {
    const drift = ordersTable(rows, { ...ledger, sales: { ...ledger.sales, serviceCharge: '7000' } });
    expect(drift.footer[7]).toBe('7 000'); // the rows' closed Xizmat haqi add up to 5 000
  });

  it('a cancelled row prints its money cells as a dash and the page says what the total covers', () => {
    const cancelled = t.rows.find((r) => text(r[4]) === 'Bekor')!;
    expect(cancelled.slice(5).map(text)).toEqual(['—', '—', '—', '—', '—', '—']);
    expect(t.subtitle).toBe('Jami — faqat yopilgan buyurtmalar');
  });

  it("the bill's debt column is Nasiya, as on the screen", () => {
    expect(t.headers.at(-1)).toBe('Nasiya');
    expect(t.headers).not.toContain('Qarz');
    expect(t.headers.slice(5, 7)).toEqual(['Ovqat jami', 'Cheg. keyin']);
  });
});

describe('STATUS_LABEL_UZ', () => {
  it('names every debt and order status in Uzbek: none falls through to its raw token', () => {
    const all = [...Object.values(DebtStatus), ...Object.values(OrderStatus)] as string[];
    for (const status of all) {
      expect(STATUS_LABEL_UZ[status], status).toBeDefined();
      expect(STATUS_LABEL_UZ[status], status).not.toBe(status);
    }
    expect(STATUS_LABEL_UZ.WRITTEN_OFF).toBe('Hisobdan chiqarildi');
  });
});

// Nasiya table (n1). Karim aka: 100 000 written off on 10.10, 40 000 paid on 25.10; Salim: open 50 000, 10 000 paid
// today. The footer is READ from the day's ledger (debt.repaidTodayAmount, debt.outstandingAsOfEod), not summed from rows.
describe('debtTable', () => {
  const row = (o: Record<string, unknown>) => ({
    debtId: 'x', openedAt: '2026-10-05T07:00:00.000Z', orderNumber: 'A1', debtorName: 'Karim aka', debtorPhone: null,
    originalAmount: '100000', repaidToday: '0', totalRepaid: '0', remainingAmount: '0', writtenOffAmount: '0', status: 'OPEN', ...o,
  });
  const rows = [
    row({ debtId: 'k', status: 'WRITTEN_OFF', repaidToday: '40000', totalRepaid: '40000', writtenOffAmount: '60000', writtenOffAtWriteOff: '100000' }),
    row({ debtId: 's', debtorName: 'Salim', originalAmount: '50000', repaidToday: '10000', totalRepaid: '10000', remainingAmount: '40000', status: 'PARTIAL' }),
  ];
  const ledgerDebt = { repaidTodayAmount: '50000', outstandingAsOfEod: '40000' };
  const totals = { original: '150000', totalRepaid: '50000' };
  const t = debtTable(rows, ledgerDebt, totals);

  it('prints the status words, never the English token', () => {
    expect(t.rows.map((r) => r.at(-1))).toEqual(['Hisobdan chiqarildi', 'Qisman']);
  });

  it('the footer reads the payload: Nasiya and Jami qaytgan from the totals, Bugun qaytgan and Qoldiq from the ledger', () => {
    expect(t.footer).toEqual(['JAMI (2)', '', '', '150 000', '50 000', '50 000', '40 000', '']);
  });

  // The payload's figures differ from what the rows add up to (150 000 / 50 000 / 50 000 / 40 000): the footer shows the
  // payload's, so it is read and not summed.
  it('shows the payload figures even when they differ from the row sum', () => {
    const f = debtTable(rows, { repaidTodayAmount: '49000', outstandingAsOfEod: '41000' }, { original: '999000', totalRepaid: '77000' }).footer;
    expect(f.slice(3, 7)).toEqual(['999 000', '49 000', '77 000', '41 000']);
  });

  it('a written-off debt prints the labelled pair under the table', () => {
    expect(t.notes).toEqual(["Karim aka: hisobdan chiqarilgan: 100 000 so'm · kun oxirida: 60 000 so'm"]);
  });

  it('on the write-off day with the same figure for the day end and the loss now, only zarar hozir is printed', () => {
    const same = debtTable(rows.map((r) => (r.status === 'WRITTEN_OFF' ? { ...r, lossNow: '60000' } : r)), ledgerDebt, totals);
    expect(same.notes).toEqual(["Karim aka: hisobdan chiqarilgan: 100 000 so'm · zarar hozir: 60 000 so'm"]);
  });
});

// The orders table header is one line at 8.5 pt bold with 4 pt padding each side (pdf-report.ts table()), on A4 with 36 pt
// margins; a header that does not fit is cut with an ellipsis. Each header must fit its column. The full 'Chegirmadan
// keyin' (about 78 pt) needs a column wider than the table can spare, so the PDF prints 'Cheg. keyin' (the screen keeps
// the full words).
describe('orders table header fits its column', () => {
  it('every header is narrower than its column text width', () => {
    const doc = new PDFDocument({ size: 'A4', margin: 36 });
    const tableWidth = doc.page.width - 72;
    const total = ORDERS_COLUMN_WEIGHTS.reduce((a, b) => a + b, 0);
    const headers = ordersTable([], LEDGER).headers;
    expect(headers).toHaveLength(ORDERS_COLUMN_WEIGHTS.length);
    doc.font('Helvetica-Bold').fontSize(8.5);
    headers.forEach((h, i) => {
      const room = (ORDERS_COLUMN_WEIGHTS[i]! / total) * tableWidth - 8;
      expect(doc.widthOfString(h), `${h} in ${room.toFixed(1)} pt`).toBeLessThanOrEqual(room);
    });
  });
});
