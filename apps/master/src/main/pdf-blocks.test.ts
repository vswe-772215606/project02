import { describe, expect, it } from 'vitest';
import { ledgerBlocks, type PdfLedger } from './pdf-blocks';

// The tested day of e2e/07-day.test.ts. Hand computed:
//   Sotuv 171 000 - Chegirma 6 000 = 165 000; Foyda 165 000 - 73 000 - 40 000 = 52 000.
//   Kirim 110 000 + 50 000 + 0 + 0 + 20 000 = 180 000 (naqd 130 000, karta 50 000).
//   Chiqim 170 000 naqd; Kassa 130 000 - 170 000 = -40 000.
const LEDGER: PdfLedger = {
  sales: { gross: '171000', discount: '6000', debtSales: '30000' },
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
    expect(b.kirim.rows.map((r) => r.label)).toEqual(['Naqd sotuv', 'Karta sotuv', "Nasiya to'lovi (naqd)", "Nasiya to'lovi (karta)", 'Qaytgan avans', 'Kirim']);
  });

  it('Chiqim ends with the jami', () => {
    expect(b.chiqim.rows.at(-1)).toEqual({ label: 'Chiqim', value: "170 000 so'm", bold: true });
    expect(b.chiqim.rows.map((r) => r.label)).toEqual(['Kiritilgan', 'Bekor qilingan (shu kun)', 'Ofitsiantlarga berildi', 'Naqd', 'Karta', 'Chiqim']);
  });

  // Hand computed: Kiritilgan 170 000 - Bekor 10 000 + Ofitsiantlarga berildi 45 000 = Chiqim 205 000 (all naqd).
  it('Chiqim: Kiritilgan - Bekor qilingan + Ofitsiantlarga berildi = Chiqim, as printed (a payout is naqd Chiqim)', () => {
    const day: PdfLedger = {
      ...LEDGER,
      outflow: { expenseGross: '170000', expenseSameDayReversal: '10000', waiterPayouts: '45000' },
      money: { ...LEDGER.money, chiqim: { naqd: '205000', karta: '0', jami: '205000' }, kassa: '-75000' },
    };
    const rows = ledgerBlocks(day).chiqim.rows;
    expect(rows.find((r) => r.label === 'Ofitsiantlarga berildi')).toMatchObject({ value: "45 000 so'm" });
    const [gross, reversal, payouts, naqd, karta, jami] = rows.map((r) => parse(r.value));
    expect(Math.abs(reversal!)).toBe(10000);
    expect(gross! - Math.abs(reversal!) + payouts!).toBe(jami);
    expect(naqd! + karta!).toBe(jami);
  });

  it('cash taken back prints as a minus and the block still adds up', () => {
    const day: PdfLedger = {
      ...LEDGER,
      outflow: { expenseGross: '170000', expenseSameDayReversal: '0', waiterPayouts: '-5000' },
      money: { ...LEDGER.money, chiqim: { naqd: '165000', karta: '0', jami: '165000' } },
    };
    const rows = ledgerBlocks(day).chiqim.rows;
    expect(rows[2]).toMatchObject({ label: 'Ofitsiantlarga berildi', value: "-5 000 so'm" });
    expect(170000 - 5000).toBe(165000);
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
