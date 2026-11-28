import { formatUZS } from './server/lib/format';
import type { DayMoney } from './server/lib/day-money';

/**
 * The daily PDF's money blocks in the ledger's words (money rules D17). Pure: every figure is read
 * from the day ledger (`money` first) and formatted with `formatUZS`; nothing is added up here, so
 * the lines of a block add up as printed because the ledger's do.
 */

export type KvRow = { label: string; value: string; bold?: boolean; tone?: 'good' | 'danger' | 'warn' | 'muted' };
export type KvBlock = { title: string; rows: KvRow[] };

/** The structural subset of `reportsService.daily().ledger` the blocks read. */
export type PdfLedger = {
  sales: { gross: string; discount: string; debtSales: string };
  cashflow: { orderCash: string; orderCard: string; debtRepaidCash: string; debtRepaidCard: string; expenseReturns: string };
  outflow: { expenseGross: string; expenseSameDayReversal: string };
  money: DayMoney;
};

const som = (value: string): string => `${formatUZS(value)} so'm`;
const minus = (value: string): string => `-${som(value)}`;
const signTone = (value: string): 'good' | 'danger' => (Number(value) >= 0 ? 'good' : 'danger');

export function ledgerBlocks(ledger: PdfLedger): { foyda: KvBlock; sotuv: KvBlock; kirim: KvBlock; chiqim: KvBlock; natija: KvBlock } {
  const { money: m, sales, cashflow, outflow } = ledger;
  return {
    foyda: {
      title: 'Foyda hisobi',
      rows: [
        { label: 'Sotuv', value: som(m.sotuv) },
        { label: '- Tan narx', value: minus(m.tanNarx), tone: 'muted' },
        { label: '- Xarajat', value: minus(m.xarajat), tone: 'muted' },
        { label: 'Foyda', value: som(m.foyda), bold: true, tone: signTone(m.foyda) },
        { label: 'Xizmat haqi (alohida)', value: som(m.xizmatHaqi), tone: 'muted' },
      ],
    },
    sotuv: {
      title: 'Sotuv',
      rows: [
        { label: 'Ovqat jami', value: som(sales.gross) },
        { label: 'Chegirma', value: minus(sales.discount), tone: 'muted' },
        { label: 'Sotuv', value: som(m.sotuv), bold: true },
        { label: 'Xizmat haqi (ofitsiantlarniki)', value: som(m.xizmatHaqi) },
        { label: 'Nasiyaga sotildi', value: som(sales.debtSales), ...(Number(sales.debtSales) > 0 ? { tone: 'warn' as const } : {}) },
      ],
    },
    kirim: {
      title: 'Kirim',
      rows: [
        { label: 'Naqd sotuv', value: som(cashflow.orderCash) },
        { label: 'Karta sotuv', value: som(cashflow.orderCard) },
        { label: "Nasiya to'lovi (naqd)", value: som(cashflow.debtRepaidCash) },
        { label: "Nasiya to'lovi (karta)", value: som(cashflow.debtRepaidCard) },
        { label: 'Qaytgan avans', value: som(cashflow.expenseReturns) },
        { label: 'Kirim', value: som(m.kirim.jami), bold: true },
      ],
    },
    chiqim: {
      title: 'Chiqim',
      rows: [
        { label: 'Kiritilgan', value: som(outflow.expenseGross) },
        { label: 'Bekor qilingan (shu kun)', value: minus(outflow.expenseSameDayReversal), tone: 'muted' },
        { label: 'Naqd', value: som(m.chiqim.naqd) },
        { label: 'Karta', value: som(m.chiqim.karta) },
        { label: 'Chiqim', value: som(m.chiqim.jami), bold: true },
      ],
    },
    natija: {
      title: 'Yakuniy natija',
      rows: [
        { label: 'FOYDA', value: som(m.foyda), bold: true, tone: signTone(m.foyda) },
        { label: 'KASSA (naqd)', value: som(m.kassa), bold: true, tone: signTone(m.kassa) },
        { label: 'Karta kirim', value: som(m.kirim.karta), tone: 'muted' },
      ],
    },
  };
}

export type DishMeal = { mealName: string; categoryName: string | null; qtyOrdered: number; ordersCount: number; grossSales: string; avgPerOrder: string };
export type DishCell = string | { text: string; bold?: boolean; tone?: 'muted' };
export type DishTable = { title: string; subtitle: string; headers: string[]; rows: DishCell[][]; footer: string[] };

/**
 * The dish table. Its money column is what the dishes were rung up at before the bill's discount,
 * which is the ledger's Ovqat jami (not Sotuv, which is net of discount). The footer is the
 * ledger's Ovqat jami, read, not re-summed. `counts` are quantities, not money.
 */
export function dishTable(meals: DishMeal[], sales: Pick<PdfLedger['sales'], 'gross'>, counts: { qty: number; orders: number }): DishTable {
  return {
    title: "Taomlar bo'yicha sotuv",
    subtitle: 'Har bir taom necha marta va qancha summaga (chegirmadan oldin) sotilgan',
    headers: ['Taom', 'Turkum', 'Miqdor', 'Buyurtmalarda', 'Ovqat jami', "O'rt. 1 buyurtma"],
    rows: meals.map((m) => [
      m.mealName,
      m.categoryName ?? '—',
      `${m.qtyOrdered}`,
      `${m.ordersCount}`,
      { text: formatUZS(m.grossSales), bold: true },
      { text: formatUZS(m.avgPerOrder), tone: 'muted' },
    ]),
    footer: [`JAMI (${meals.length} ta turdagi taom)`, '', `${counts.qty} dona`, `${counts.orders} ta`, formatUZS(sales.gross), ''],
  };
}
