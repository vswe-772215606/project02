import type { FinanceDaily, ServiceChargeMatrix, WaiterPay, WaiterPayout } from '@/api/finance';
import type { DailyLedger, DayMoney } from '@/api/reports';
import { categoryName, items } from './menu';
import { orders } from './orders';
import { todayStats } from './users';
import { dayKey, errorJson, hoursAgo, json, pseudoRange, splitPath, sum, tradingDayAt, type RouteHandler } from './util';

function parseDayKey(key: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  const [, y, mo, d] = m;
  return new Date(Date.UTC(Number(y), Number(mo) - 1, Number(d)));
}

/**
 * The day's money, derived from the same order records Tasdiqlash and
 * Buyurtmalar show — so Kunlik moliya and Hisobot agree with the order list
 * instead of being an independently-typed set of numbers.
 */
const closedToday = orders.filter((o) => o.status === 'CLOSED');
// orders.ts dates one CANCELED order yesterday on purpose; today's ledger
// only counts the other two.
const canceledToday = orders.filter((o) => o.status === 'CANCELED' && o.id !== 'ord-canceled-03');

type MealFact = {
  menuItemId: string;
  menuItemName: string;
  categoryId: string;
  categoryName: string;
  isService: boolean;
  qty: number;
  revenue: number;
  cogs: number;
  profit: number;
};

function buildMealFacts(): MealFact[] {
  const qtyByItem = new Map<string, number>();
  for (const order of closedToday) {
    for (const line of order.lines ?? []) {
      if (line.isCanceled || !line.menuItemId) continue;
      qtyByItem.set(line.menuItemId, (qtyByItem.get(line.menuItemId) ?? 0) + line.quantity);
    }
  }
  const facts: MealFact[] = [];
  for (const [menuItemId, qty] of qtyByItem) {
    const item = items.find((i) => i.id === menuItemId);
    if (!item) continue;
    const cost = item.costPrice ? Number(item.costPrice) : 0;
    const revenue = item.price * qty;
    const cogs = cost * qty;
    facts.push({
      menuItemId: item.id,
      menuItemName: item.name,
      categoryId: item.categoryId,
      categoryName: categoryName(item.categoryId),
      isService: item.kind === 'SERVICE',
      qty,
      revenue,
      cogs,
      profit: revenue - cogs,
    });
  }
  return facts.sort((a, b) => b.revenue - a.revenue);
}

const mealFacts = buildMealFacts();
// Kunlik moliya's dish tables are food only (money rules D17): the Xizmat haqi rows are their own line.
const foodFacts = mealFacts.filter((f) => !f.isService);
const serviceFacts = mealFacts.filter((f) => f.isService);
const serviceLine = { qty: sum(serviceFacts.map((f) => f.qty)), amount: sum(serviceFacts.map((f) => f.revenue)) };
const foodSalesTotal = {
  qty: sum(foodFacts.map((f) => f.qty)),
  revenue: sum(foodFacts.map((f) => f.revenue)),
  cogs: sum(foodFacts.map((f) => f.cogs)),
  profit: sum(foodFacts.map((f) => f.profit)),
};
const mealSalesTotal = {
  qty: sum(mealFacts.map((f) => f.qty)),
  revenue: sum(mealFacts.map((f) => f.revenue)),
  cogs: sum(mealFacts.map((f) => f.cogs)),
  profit: sum(mealFacts.map((f) => f.profit)),
};

function mealSalesByCategoryRows(facts: MealFact[]) {
  const byCategory = new Map<string, { categoryId: string; categoryName: string; qty: number; revenue: number; cogs: number; profit: number }>();
  for (const f of facts) {
    const row = byCategory.get(f.categoryId) ?? { categoryId: f.categoryId, categoryName: f.categoryName, qty: 0, revenue: 0, cogs: 0, profit: 0 };
    row.qty += f.qty;
    row.revenue += f.revenue;
    row.cogs += f.cogs;
    row.profit += f.profit;
    byCategory.set(f.categoryId, row);
  }
  return [...byCategory.values()].sort((a, b) => b.revenue - a.revenue);
}

// ─── Sales, straight off today's orders ──────────────────────────────────
const grossSales = sum(closedToday.map((o) => o.subtotalSnapshot ?? 0));
const discounts = sum(closedToday.map((o) => o.discountAmountSnapshot ?? 0));
const netSales = grossSales - discounts;
const serviceCharge = sum(closedToday.map((o) => o.serviceChargeSnapshot ?? 0));
const billedTotal = netSales + serviceCharge;
const debtSalesToday = sum(closedToday.filter((o) => o.debt).map((o) => o.debt?.originalAmount ?? 0));

const CASH_SHARE = 0.65;
function paymentSplit(order: (typeof orders)[number]) {
  const total = (order.subtotalSnapshot ?? 0) - (order.discountAmountSnapshot ?? 0) + (order.serviceChargeSnapshot ?? 0);
  const debtPortion = order.debt ? order.debt.originalAmount : 0;
  const payable = Math.max(total - debtPortion, 0);
  const cash = Math.round(payable * CASH_SHARE);
  const card = payable - cash;
  return { cash, card, debt: debtPortion, total };
}

const orderCash = sum(closedToday.map((o) => paymentSplit(o).cash));
const orderCard = sum(closedToday.map((o) => paymentSplit(o).card));

// ─── Expenses today — not modeled off orders.ts, hand-set but self-summing ──
type ExpenseRow = Omit<FinanceDaily['operatingExpenses'][number], 'paymentMethod' | 'operating' | 'isAvans' | 'counted' | 'reversedExpenseId' | 'kind' | 'folded'>;
const operatingExpenses: ExpenseRow[] = [
  { id: 'x-10', occurredAt: hoursAgo(9), reason: 'Oshpazga avans', amount: '200000', categoryName: 'Operatsion', repayable: true, repayStatus: 'PENDING', status: 'ACTIVE' },
  { id: 'x-11', occurredAt: hoursAgo(8), reason: 'Elektr energiyasi to\'lovi', amount: '180000', categoryName: 'Operatsion', repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'ACTIVE' },
  { id: 'x-12', occurredAt: hoursAgo(6), reason: 'Idish-tovoq sotib olindi', amount: '95000', categoryName: 'Operatsion', repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'ACTIVE' },
  { id: 'x-13', occurredAt: hoursAgo(5), reason: 'Gaz balloni', amount: '120000', categoryName: 'Operatsion', repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'ACTIVE' },
  { id: 'x-14', occurredAt: hoursAgo(4), reason: 'Ofitsiantga transport puli', amount: '45000', categoryName: 'Operatsion', repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'ACTIVE' },
  // Entered, then reversed the same day — the pair the reversal math cares about.
  { id: 'x-15', occurredAt: hoursAgo(7), reason: "Taksi puli (xato kiritilgan)", amount: '20000', categoryName: 'Operatsion', repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'REVERSED' },
  { id: 'x-15r', occurredAt: hoursAgo(7), reason: "Taksi puli (xato kiritilgan) — bekor qilindi", amount: '20000', categoryName: 'Operatsion', repayable: false, repayStatus: 'NOT_REPAYABLE', status: 'REVERSAL' },
];
// Which of those rows were paid by card (x-12 only; the rest Naqd), as in expenses.ts.
const cardExpenseIds = new Set(['x-12']);
const methodOf = (id: string): 'CASH' | 'CARD' => (cardExpenseIds.has(id) ? 'CARD' : 'CASH');
const operatingExpensesActive = operatingExpenses.filter((e) => e.status !== 'REVERSAL');
const operatingExpensesReversals = operatingExpenses.filter((e) => e.status === 'REVERSAL');
const expensesGross = sum(operatingExpensesActive.map((e) => e.amount));
const expensesReversal = sum(operatingExpensesReversals.map((e) => e.amount));
const expensesSameDayReversal = expensesReversal;
const operatingExpenseNet = expensesGross - expensesReversal;
const pendingRepayable = 200000; // x-10, still fully outstanding
// Waiter payouts today (naqd Chiqim, never Xarajat): Botir paid 50 000, Aziza gave 10 000 back.
const waiterPayoutRows: DailyLedger['lines']['waiterPayouts'] = [
  { id: 'wp-1', waiterId: 'u-waiter-botir', waiterName: 'Botir Nazarov', amount: '50000', note: 'Avans', paidAt: hoursAgo(3) },
  { id: 'wp-2', waiterId: 'u-waiter-aziza', waiterName: 'Aziza Karimova', amount: '-10000', note: 'Qaytarib oldi', paidAt: hoursAgo(1) },
];
const waiterPayoutsTotal = sum(waiterPayoutRows.map((p) => p.amount));
// Today's write-offs, each a loss of today (money rules D14) booked in Xarajat: one avans, one nasiya.
// No cash moves today (the avans left the till when it was given, the nasiya never came in), so Chiqim,
// Kassa and cashOut do not change. The same rows are the ledger's `lines.writeOffs` and the panel's `writeOffs`.
const writeOffs: FinanceDaily['writeOffs'] = [
  { kind: 'AVANS', id: 'x-3', name: 'Kuryerga avans', reason: 'Qaytarmadi', amount: '60000', writtenOffAt: hoursAgo(1), writtenOffByName: 'Kamola Rashidova' },
  { kind: 'NASIYA', id: 'wo-1', name: 'Karim aka', reason: 'Shahardan ketgan', amount: '110000', writtenOffAmount: '150000', writtenOffAt: tradingDayAt(5, 30), writtenOffByName: 'Kamola Rashidova' },
];
const writeOffLoss = sum(writeOffs.map((w) => w.amount));
const debtWriteOffsToday = sum(writeOffs.filter((r) => r.kind === 'NASIYA').map((r) => r.amount));
const avansWriteOffsToday = sum(writeOffs.filter((r) => r.kind === 'AVANS').map((r) => r.amount));
// Xarajat as the ledger counts it (lib/expense-contribution): the expense rows less the avans still
// waiting to come back (x-10 is cash out, not Xarajat), plus the day's write-off losses. Payouts never.
const xarajatToday = operatingExpenseNet - pendingRepayable + writeOffLoss;

const purchasesTotal = 100000; // matches stock.ts's se-13 restock — today's only ingredient buy
const purchasesCount = 1;
const cashOut = operatingExpenseNet + purchasesTotal + waiterPayoutsTotal;

const debtRepaidCash = 260000;
const debtRepaidCard = 0;
const expenseReturns = 40000;

const cashOutKarta = sum(operatingExpensesActive.filter((e) => methodOf(e.id) === 'CARD').map((e) => e.amount))
  - sum(operatingExpensesReversals.filter((e) => methodOf(e.id.replace(/r$/, '')) === 'CARD').map((e) => e.amount));
// The three parts of naqd Chiqim, as the server sends them: the Keldi purchase (ingredient category, paid
// in cash), the other expense rows paid in cash (expense loop only, no payouts), and the net payouts.
const cashOutNaqdIngredient = purchasesTotal;
const cashOutNaqdOther = operatingExpenseNet - cashOutKarta;
const cashOutNaqd = cashOutNaqdIngredient + cashOutNaqdOther + waiterPayoutsTotal;

const totalIn = sum([orderCash, orderCard, debtRepaidCash, debtRepaidCard, expenseReturns]);
const totalOut = sum([purchasesTotal, operatingExpenseNet, waiterPayoutsTotal]);
const realCashIn = sum([orderCash, debtRepaidCash, expenseReturns]);
const drawerMovement = totalIn - totalOut;

/**
 * The day in the ledger's words, from the numbers above. Kassa is the drawer's
 * cash alone (naqd Kirim - naqd Chiqim); Foyda is the profit figure.
 */
function moneyWords(p: {
  sotuv: number; xizmat: number; tanNarx: number; xarajat: number; foyda: number;
  kirimNaqd: number; kirimKarta: number; chiqimNaqd: number; chiqimKarta: number;
}): DayMoney {
  return {
    sotuv: String(p.sotuv),
    xizmatHaqi: String(p.xizmat),
    tanNarx: String(p.tanNarx),
    kirim: { naqd: String(p.kirimNaqd), karta: String(p.kirimKarta), jami: String(p.kirimNaqd + p.kirimKarta) },
    chiqim: { naqd: String(p.chiqimNaqd), karta: String(p.chiqimKarta), jami: String(p.chiqimNaqd + p.chiqimKarta) },
    xarajat: String(p.xarajat),
    kassa: String(p.kirimNaqd - p.chiqimNaqd),
    foyda: String(p.foyda),
  };
}
const todayMoney = moneyWords({
  sotuv: netSales, xizmat: serviceCharge, tanNarx: mealSalesTotal.cogs, xarajat: xarajatToday,
  foyda: netSales - mealSalesTotal.cogs - xarajatToday,
  kirimNaqd: orderCash + debtRepaidCash + expenseReturns, kirimKarta: orderCard + debtRepaidCard,
  chiqimNaqd: cashOutNaqd, chiqimKarta: cashOutKarta,
});
const lifetimeOutstandingDebt = 1940000;

type DebtRepaymentRow = DailyLedger['lines']['debtRepayments'][number];
const zarinaOrderNumber = orders.find((o) => o.id === 'ord-closed-10')?.orderNumber ?? 'SED-10';
const debtRepayments: DebtRepaymentRow[] = [
  { id: 'rp-1', amount: '176000', method: 'CASH', debtorName: 'Zarina Yusupova', orderNumber: zarinaOrderNumber, paidAt: hoursAgo(2), receivedByName: 'Kamola Rashidova' },
  { id: 'rp-2', amount: '84000', method: 'CASH', debtorName: 'Malika Tosheva', orderNumber: 'B77C41', paidAt: hoursAgo(5), receivedByName: 'Dilshod Yusupov' },
];

const perWaiter: DailyLedger['perWaiter'] = todayStats.items.map((w) => ({
  waiterId: w.waiterId,
  waiterName: w.waiterName,
  orders: w.orders,
  revenue: w.revenue,
  serviceEarned: w.serviceEarned,
}));

const incidentCancellations: DailyLedger['incidents']['cancellations'] = canceledToday.map((o) => ({
  orderId: o.id,
  canceledAt: o.canceledAt ?? o.createdAt,
  reason: o.cancelReason ?? '',
}));

const ledgerClosedOrders: DailyLedger['lines']['closedOrders'] = closedToday.map((o) => {
  const split = paymentSplit(o);
  const gross = o.subtotalSnapshot ?? 0;
  const discount = o.discountAmountSnapshot ?? 0;
  return {
    orderId: o.id,
    orderNumber: o.orderNumber,
    closedAt: o.closedAt,
    tableName: o.tableName,
    waiterName: o.waiter?.fullName ?? '—',
    gross: String(gross),
    discount: String(discount),
    net: String(gross - discount),
    service: String(o.serviceChargeSnapshot ?? 0),
    cash: String(split.cash),
    card: String(split.card),
    debt: String(split.debt),
    total: String(o.totalSnapshot ?? o.totalAmount),
  };
});

const ledgerMealSales: DailyLedger['lines']['mealSales'] = mealFacts.map((f) => ({
  menuItemId: f.menuItemId,
  menuItemName: f.menuItemName,
  categoryId: f.categoryId,
  categoryName: f.categoryName,
  isService: f.isService,
  qty: f.qty,
  grossRevenue: String(f.revenue),
  cogs: String(f.cogs),
  profit: String(f.profit),
}));

/**
 * Top-line numbers for an arbitrary day. `orders.ts` only models "today" in
 * any detail, so every other date — the monthly table, a summary range, the
 * "Kecha" button, a hand-picked date, a drill-down row — is generated
 * deterministically here instead. Exported so reports.ts (Oylik/Umumiy)
 * builds its rows from the exact same numbers a Kunlik/Hisobot lookup for
 * that same date would show, rather than a second, independent generator.
 */
export type SyntheticDayNumbers = {
  gross: number; discounts: number; net: number; service: number; cogs: number; operating: number;
  cash: number; card: number; debtSales: number; debtRepay: number; expenseReturn: number;
  closedOrders: number; canceledOrders: number; outstanding: number;
};

export function isToday(dateKey: string): boolean {
  return dateKey === dayKey();
}

export function syntheticDayNumbers(dateKey: string): SyntheticDayNumbers {
  if (isToday(dateKey)) {
    return {
      gross: grossSales, discounts, net: netSales, service: serviceCharge, cogs: mealSalesTotal.cogs,
      operating: xarajatToday, cash: orderCash, card: orderCard, debtSales: debtSalesToday,
      debtRepay: debtRepaidCash + debtRepaidCard, expenseReturn: expenseReturns,
      closedOrders: closedToday.length, canceledOrders: canceledToday.length,
      outstanding: lifetimeOutstandingDebt,
    };
  }
  const seed = dateKey.split('-').reduce((acc, part) => acc * 37 + Number(part), 7);
  const weekday = parseDayKey(dateKey)?.getUTCDay() ?? 1;
  const isWeekend = weekday === 0 || weekday === 6;
  const gross = pseudoRange(seed, isWeekend ? 3200000 : 1600000, isWeekend ? 5600000 : 3400000);
  const dayDiscounts = Math.round((gross * pseudoRange(seed + 1, 0, 6)) / 100);
  const net = gross - dayDiscounts;
  const service = Math.round(net * 0.08);
  const cogs = Math.round((net * pseudoRange(seed + 2, 36, 44)) / 100);
  const operating = pseudoRange(seed + 3, 250000, 750000);
  const cash = Math.round((net + service) * 0.62);
  const card = net + service - cash;
  return {
    gross, discounts: dayDiscounts, net, service, cogs, operating, cash, card,
    debtSales: pseudoRange(seed + 4, 0, 300000),
    debtRepay: pseudoRange(seed + 5, 0, 250000),
    expenseReturn: pseudoRange(seed + 6, 0, 60000),
    closedOrders: pseudoRange(seed + 7, isWeekend ? 18 : 10, isWeekend ? 30 : 20),
    canceledOrders: pseudoRange(seed + 8, 0, 3),
    outstanding: pseudoRange(seed + 10, 900000, 2200000),
  };
}

/** The day in the ledger's words for any date: today's own ledger, or the synthetic day's top-line numbers. */
export function moneyOfDay(dateKey: string): DayMoney {
  return isToday(dateKey) ? todayMoney : thinMoney(syntheticDayNumbers(dateKey));
}

function thinMoney(d: SyntheticDayNumbers): DayMoney {
  return moneyWords({
    sotuv: d.net, xizmat: d.service, tanNarx: d.cogs, xarajat: d.operating, foyda: d.net - d.cogs - d.operating,
    kirimNaqd: d.cash + d.debtRepay + d.expenseReturn, kirimKarta: d.card, chiqimNaqd: d.operating, chiqimKarta: 0,
  });
}

/** A day this preview has no line-item detail for: real top-line numbers, empty drill-down lists. */
function buildThinDailyLedger(date: string): DailyLedger {
  const d = syntheticDayNumbers(date);
  const profit = d.net - d.cogs - d.operating;
  const dayRealCashIn = d.cash + d.debtRepay + d.expenseReturn;
  return {
    date,
    money: thinMoney(d),
    sales: {
      closedCount: d.closedOrders, canceledCount: d.canceledOrders,
      gross: String(d.gross), discount: String(d.discounts), netSales: String(d.net),
      serviceCharge: String(d.service), debtSales: String(d.debtSales),
    },
    cashflow: {
      orderCash: String(d.cash), orderCard: String(d.card), debtRepaidCash: String(d.debtRepay), debtRepaidCard: '0',
      expenseReturns: String(d.expenseReturn), realCashIn: String(dayRealCashIn),
      cashOut: String(d.operating), drawerMovement: String(dayRealCashIn - d.operating),
    },
    outflow: {
      expenseGross: String(d.operating), expenseReversal: '0', expenseSameDayReversal: '0', expenseNet: String(d.operating),
      operatingExpense: String(d.operating), pendingRepayable: '0', waiterPayouts: '0', avansWriteOffs: '0', debtWriteOffs: '0', ingredientPurchases: '0', ingredientPurchasesCount: 0,
    },
    pnl: { revenue: String(d.net), cogs: String(d.cogs), operatingExpense: String(d.operating), profit: String(profit) },
    debt: {
      openedTodayCount: 0, openedTodayAmount: String(d.debtSales), repaidTodayAmount: String(d.debtRepay),
      outstandingAsOfEod: String(d.outstanding),
    },
    perWaiter: [],
    incidents: { cancellations: [] },
    lines: { closedOrders: [], mealSales: [], debtRepayments: [], waiterPayouts: [], writeOffs: [] },
  };
}

export function buildDailyLedger(date: string): DailyLedger {
  if (!isToday(date)) return buildThinDailyLedger(date);
  return {
    date,
    money: todayMoney,
    sales: {
      closedCount: closedToday.length,
      canceledCount: canceledToday.length,
      gross: String(grossSales),
      discount: String(discounts),
      netSales: String(netSales),
      serviceCharge: String(serviceCharge),
      debtSales: String(debtSalesToday),
    },
    cashflow: {
      orderCash: String(orderCash),
      orderCard: String(orderCard),
      debtRepaidCash: String(debtRepaidCash),
      debtRepaidCard: String(debtRepaidCard),
      expenseReturns: String(expenseReturns),
      realCashIn: String(realCashIn),
      cashOut: String(cashOut),
      drawerMovement: String(drawerMovement),
    },
    outflow: {
      expenseGross: String(expensesGross),
      expenseReversal: String(expensesReversal),
      expenseSameDayReversal: String(expensesSameDayReversal),
      expenseNet: String(operatingExpenseNet),
      operatingExpense: String(xarajatToday),
      pendingRepayable: String(pendingRepayable),
      waiterPayouts: String(waiterPayoutsTotal),
      avansWriteOffs: String(avansWriteOffsToday),
      debtWriteOffs: String(debtWriteOffsToday),
      ingredientPurchases: String(purchasesTotal),
      ingredientPurchasesCount: purchasesCount,
    },
    pnl: {
      revenue: String(netSales),
      cogs: String(mealSalesTotal.cogs),
      operatingExpense: String(xarajatToday),
      profit: String(netSales - mealSalesTotal.cogs - xarajatToday),
    },
    debt: {
      openedTodayCount: closedToday.filter((o) => o.debt).length,
      openedTodayAmount: String(debtSalesToday),
      repaidTodayAmount: String(debtRepaidCash + debtRepaidCard),
      outstandingAsOfEod: String(lifetimeOutstandingDebt),
    },
    perWaiter,
    incidents: { cancellations: incidentCancellations },
    lines: {
      closedOrders: ledgerClosedOrders,
      mealSales: ledgerMealSales,
      debtRepayments,
      waiterPayouts: waiterPayoutRows,
      writeOffs,
    },
  };
}

/** A day this preview has no line-item detail for: real top-line numbers, empty drill-down lists. */
function buildThinFinanceDaily(date: string): FinanceDaily {
  const d = syntheticDayNumbers(date);
  const profit = d.net - d.cogs - d.operating;
  const dayRealCashIn = d.cash + d.debtRepay + d.expenseReturn;
  const money = thinMoney(d);
  return {
    date,
    missingCostCount: 0,
    money,
    serviceLine: { qty: 0, amount: '0' },
    sales: {
      closedOrders: d.closedOrders, grossSales: String(d.gross),
      discounts: String(d.discounts), netFood: String(d.net), serviceCharge: String(d.service),
      billedTotal: String(d.net + d.service),
    },
    cashflow: {
      cashIn: String(d.cash), cardIn: String(d.card), debtOpened: String(d.debtSales),
      debtRepaidCash: String(d.debtRepay), debtRepaidCard: '0', expenseReturns: String(d.expenseReturn),
      totalIn: String(d.cash + d.card + d.debtRepay + d.expenseReturn),
    },
    outflow: {
      cashOutNaqdIngredient: '0', cashOutNaqdOther: money.chiqim.naqd,
      purchasesTotal: '0', purchasesCount: 0, expensesGross: String(d.operating), expensesReversal: '0',
      expensesSameDayReversal: '0', expensesNet: String(d.operating), operatingExpense: String(d.operating),
      pendingRepayable: '0', cashOut: String(d.operating), totalOut: String(d.operating),
    },
    drawer: { movement: money.kassa, outstandingDebts: String(d.outstanding) },
    purchases: [],
    expensesItems: [],
    closedOrders: [],
    mealSales: [],
    mealSalesByCategory: [],
    mealSalesTotal: { qty: 0, revenue: '0', cogs: '0', profit: '0', rounding: null },
    operatingExpenses: [],
    avansTotal: '0',
    operatingExpensesTotal: { count: 0, gross: String(d.operating), operating: String(d.operating) },
    writeOffs: [],
    ingredientPurchases: [],
    ingredientPurchasesTotal: { count: 0, amount: '0' },
    foodPurchases: { items: [], total: '0', naqd: '0', karta: '0' },
    debtToday: {
      openedCount: 0, openedAmount: String(d.debtSales), collectedCount: 0, collectedAmount: String(d.debtRepay),
      lifetimeOutstanding: String(d.outstanding),
    },
    pnl: { revenue: String(d.net), cogs: String(d.cogs), operatingExpense: String(d.operating), profit: String(profit) },
    ledger: buildThinDailyLedger(date),
  };
}

function buildFinanceDaily(date: string): FinanceDaily {
  if (!isToday(date)) return buildThinFinanceDaily(date);
  return {
    date,
    missingCostCount: 3,
    money: todayMoney,
    serviceLine: { qty: serviceLine.qty, amount: String(serviceLine.amount) },
    sales: {
      closedOrders: closedToday.length,
      grossSales: String(grossSales),
      discounts: String(discounts),
      netFood: String(netSales),
      serviceCharge: String(serviceCharge),
      billedTotal: String(billedTotal),
    },
    cashflow: {
      cashIn: String(orderCash),
      cardIn: String(orderCard),
      debtOpened: String(debtSalesToday),
      debtRepaidCash: String(debtRepaidCash),
      debtRepaidCard: String(debtRepaidCard),
      expenseReturns: String(expenseReturns),
      totalIn: String(totalIn),
    },
    outflow: {
      // The Keldi purchase (paid in cash) is the ingredient share of naqd Chiqim; the rest is the other cash expenses.
      cashOutNaqdIngredient: String(cashOutNaqdIngredient),
      cashOutNaqdOther: String(cashOutNaqdOther),
      purchasesTotal: String(purchasesTotal),
      purchasesCount,
      expensesGross: String(expensesGross),
      expensesReversal: String(expensesReversal),
      expensesSameDayReversal: String(expensesSameDayReversal),
      expensesNet: String(operatingExpenseNet),
      operatingExpense: String(xarajatToday),
      pendingRepayable: String(pendingRepayable),
      cashOut: String(cashOut),
      totalOut: String(totalOut),
    },
    drawer: {
      movement: todayMoney.kassa,
      outstandingDebts: String(lifetimeOutstandingDebt),
    },
    purchases: [
      { id: 'x-5', occurredAt: hoursAgo(3), ingredientName: 'Patir non', quantityBuyUnit: '40', buyUnit: 'dona', totalCostUzs: '100000', supplierNote: 'Tandirdan yangi' },
    ],
    expensesItems: operatingExpenses.map((e) => ({
      id: e.id,
      occurredAt: e.occurredAt,
      reason: e.reason,
      amount: e.amount,
      categoryName: e.categoryName,
      repayable: e.repayable,
      repayStatus: e.repayStatus,
      purchaseId: null,
      status: e.status,
      paymentMethod: methodOf(e.id),
    })),
    closedOrders: closedToday.map((o) => ({
      id: o.id,
      closedAt: o.closedAt,
      waiterName: o.waiter?.fullName ?? '—',
      tableName: o.tableName,
      billedTotal: String(o.totalSnapshot ?? o.totalAmount),
    })),
    mealSales: foodFacts.map((f) => ({
      menuItemId: f.menuItemId,
      menuItemName: f.menuItemName,
      categoryId: f.categoryId,
      categoryName: f.categoryName,
      isService: f.isService,
      qty: f.qty,
      revenue: String(f.revenue),
      cogs: String(f.cogs),
      profit: String(f.profit),
    })),
    mealSalesByCategory: mealSalesByCategoryRows(foodFacts).map((r) => ({
      categoryId: r.categoryId,
      categoryName: r.categoryName,
      qty: r.qty,
      revenue: String(r.revenue),
      cogs: String(r.cogs),
      profit: String(r.profit),
    })),
    mealSalesTotal: {
      qty: foodSalesTotal.qty,
      revenue: String(foodSalesTotal.revenue),
      cogs: String(foodSalesTotal.cogs),
      profit: String(foodSalesTotal.profit),
      // Whole-so'm fixture costs: the dish rows add up to Jami, so no Yaxlitlash farqi row.
      rounding: null,
    },
    operatingExpenses: operatingExpenses.map((e) => ({
      ...e,
      paymentMethod: methodOf(e.id.replace(/r$/, '')),
      reversedExpenseId: e.status === 'REVERSAL' ? e.id.replace(/r$/, '') : null,
      // The server's per-row contribution: an avans 0, an undo -amount, the rest +amount (x-15 and x-15r cancel).
      operating: e.repayable ? '0' : e.status === 'REVERSAL' ? `-${e.amount}` : e.amount,
      isAvans: e.repayable,
      // The server's share of the Avans block: the open avans counts in full (the only avans here, given today, not undone).
      counted: e.repayable ? e.amount : null,
      // The server's row kind: x-15 was undone the same day and its undo row x-15r is folded into it.
      kind: e.id === 'x-15' || e.id === 'x-15r' ? ('CANCELLED_SAME_DAY' as const) : ('ACTIVE' as const),
      folded: e.id === 'x-15r',
    })),
    avansTotal: String(pendingRepayable), // the one open avans (x-10), given today and not undone
    operatingExpensesTotal: {
      count: operatingExpensesActive.length,
      gross: String(expensesGross),
      operating: String(xarajatToday), // the ledger's operating figure: the expense rows' contribution plus the write-off loss
    },
    writeOffs,
    ingredientPurchases: [
      { id: 'x-5', occurredAt: hoursAgo(3), ingredientName: 'Patir non', quantityBuyUnit: '40', buyUnit: 'dona', totalCostUzs: '100000', supplierNote: 'Tandirdan yangi' },
    ],
    ingredientPurchasesTotal: { count: purchasesCount, amount: String(purchasesTotal) },
    // The same Keldi purchase as the Xaridlar list above (x-5), paid in cash: the block total is the drawer's Mahsulot xaridi row.
    foodPurchases: {
      items: [
        { id: 'x-5', occurredAt: hoursAgo(3), reason: 'Keldi: Patir non', amount: String(purchasesTotal), counted: String(purchasesTotal), status: 'ACTIVE', paymentMethod: 'CASH', reversedExpenseId: null },
      ],
      total: String(purchasesTotal),
      naqd: String(cashOutNaqdIngredient),
      karta: '0',
    },
    debtToday: {
      openedCount: closedToday.filter((o) => o.debt).length,
      openedAmount: String(debtSalesToday),
      collectedCount: debtRepayments.length,
      collectedAmount: String(debtRepaidCash + debtRepaidCard),
      lifetimeOutstanding: String(lifetimeOutstandingDebt),
    },
    pnl: {
      revenue: String(netSales),
      cogs: String(mealSalesTotal.cogs),
      operatingExpense: String(xarajatToday),
      profit: String(netSales - mealSalesTotal.cogs - xarajatToday),
    },
    ledger: buildDailyLedger(date),
  };
}

/**
 * Everything above in one bundle, so reports.ts (Hisobot — the same numbers
 * projected into DailyReport/MonthlyReport instead of FinanceDaily) doesn't
 * re-derive or restate them.
 */
export const dayFacts = {
  closedToday,
  canceledToday,
  mealFacts,
  mealSalesTotal,
  grossSales,
  discounts,
  netSales,
  serviceCharge,
  billedTotal,
  debtSalesToday,
  orderCash,
  orderCard,
  operatingExpenses,
  expensesGross,
  expensesReversal,
  expensesSameDayReversal,
  operatingExpenseNet,
  methodOf,
  xarajatToday,
  writeOffLoss,
  waiterPayoutsTotal,
  cashOutNaqdIngredient,
  cashOutNaqdOther,
  pendingRepayable,
  purchasesTotal,
  purchasesCount,
  cashOut,
  totalIn,
  totalOut,
  realCashIn,
  drawerMovement,
  lifetimeOutstandingDebt,
  debtRepaidCash,
  debtRepaidCard,
  expenseReturns,
  debtRepayments,
  paymentSplit,
};

// ─── Xodimlar maoshi — service-charge matrix over an arbitrary range ──────
const WAITERS = [
  { waiterId: 'u-waiter-botir', waiterName: 'Botir Nazarov' },
  { waiterId: 'u-waiter-aziza', waiterName: 'Aziza Karimova' },
  { waiterId: 'u-waiter-sardor', waiterName: 'Sardor Tishabayev' },
];

function buildServiceChargeMatrix(from: string, to: string): ServiceChargeMatrix {
  const start = parseDayKey(from) ?? parseDayKey(dayKey(30)) ?? new Date();
  const end = parseDayKey(to) ?? parseDayKey(dayKey()) ?? new Date();
  const todayUtc = parseDayKey(dayKey()) ?? new Date();

  const dayLabels: ServiceChargeMatrix['dayLabels'] = [];
  for (let t = start.getTime(); t <= end.getTime(); t += 86_400_000) {
    const d = new Date(t);
    dayLabels.push({
      key: d.toISOString().slice(0, 10),
      day: d.getUTCDate(),
      month: d.getUTCMonth() + 1,
      weekday: d.getUTCDay(),
      isMonthStart: d.getUTCDate() === 1,
    });
  }
  const days = dayLabels.length;

  const waiters: ServiceChargeMatrix['waiters'] = WAITERS.map((w, wi) => {
    let total = 0;
    let orderCount = 0;
    const daily = dayLabels.map((label, di) => {
      const d = parseDayKey(label.key);
      const isFuture = d !== null && d.getTime() > todayUtc.getTime();
      if (isFuture) return '0';
      // A weekday flavour: weekends run busier, deterministic per (waiter, day).
      const isWeekend = label.weekday === 0 || label.weekday === 6;
      const base = isWeekend ? pseudoRange(wi * 100 + di, 60000, 220000) : pseudoRange(wi * 100 + di, 20000, 140000);
      total += base;
      orderCount += pseudoRange(wi * 1000 + di, isWeekend ? 3 : 1, isWeekend ? 9 : 6);
      return String(base);
    });
    return { waiterId: w.waiterId, waiterName: w.waiterName, daily, total: String(total), orderCount };
  });

  const dayTotals = dayLabels.map((_, di) => String(sum(waiters.map((w) => w.daily[di] ?? '0'))));
  const grandTotal = sum(waiters.map((w) => w.total));

  return { from, to, days, dayLabels, waiters, dayTotals, grandTotal: String(grandTotal) };
}

// ─── Maoshlar — each waiter's range of days and the payouts that feed Berilgan ────
// The fixture's earnings all belong to the current month, spread evenly over its days so far;
// a payout belongs to the last day of the period it pays for, or to the day it was paid.
const PAY_SINCE = `${dayKey().slice(0, 7)}-01`;
const PAYERS = [
  // earnedMonth: this month's Xizmat haqi; earnedSince: all of it since PAY_SINCE (the Qoldiq base).
  { waiterId: 'u-waiter-botir', waiterName: 'Botir Nazarov', isActive: true, orders: 24, earnedMonth: 480000, earnedSince: 480000 },
  { waiterId: 'u-waiter-aziza', waiterName: 'Aziza Karimova', isActive: true, orders: 18, earnedMonth: 360000, earnedSince: 360000 },
  // Paid more than earned: Ortiqcha berilgan.
  { waiterId: 'u-waiter-sardor', waiterName: 'Sardor Tishabayev', isActive: true, orders: 3, earnedMonth: 60000, earnedSince: 60000 },
  // No longer works here, still owed something.
  { waiterId: 'u-waiter-nodira', waiterName: 'Nodira Ergasheva', isActive: false, orders: 5, earnedMonth: 100000, earnedSince: 100000 },
] as const;

const payout = (id: string, waiterId: string, waiterName: string, amount: number, note: string | null, hoursBack: number, period?: [string, string]): WaiterPayout => ({
  id, waiterId, waiterName, amount: String(amount), note, paidAt: hoursAgo(hoursBack),
  periodFrom: period?.[0] ?? null, periodTo: period?.[1] ?? null,
  createdById: 'u-admin', createdByName: 'Kamola Rashidova',
});
/** The trading day a payout is counted on. */
const payoutDayKey = (p: WaiterPayout) => p.periodTo ?? p.paidAt.slice(0, 10);

let payouts: WaiterPayout[] = [
  payout('wp-1', 'u-waiter-botir', 'Botir Nazarov', 50000, 'Avans', 200),
  payout('wp-2', 'u-waiter-botir', 'Botir Nazarov', 40000, null, 170),
  payout('wp-3', 'u-waiter-botir', 'Botir Nazarov', 30000, "Hafta so'ngi", 120),
  payout('wp-4', 'u-waiter-botir', 'Botir Nazarov', -10000, 'Xato berilgan, qaytardi', 100),
  payout('wp-5', 'u-waiter-botir', 'Botir Nazarov', 60000, null, 48),
  payout('wp-6', 'u-waiter-botir', 'Botir Nazarov', 20000, 'Taksi uchun', 6),
  payout('wp-7', 'u-waiter-aziza', 'Aziza Karimova', 100000, null, 72),
  payout('wp-8', 'u-waiter-sardor', 'Sardor Tishabayev', 80000, 'Avans', 30),
];

function buildWaiterPay(from: string, to: string, month: string | null): WaiterPay {
  const monthStart = `${dayKey().slice(0, 7)}-01`;
  const worked = Array.from({ length: Number(dayKey().slice(8, 10)) }, (_, i) => `${monthStart.slice(0, 8)}${String(i + 1).padStart(2, '0')}`);
  const inRange = worked.filter((d) => d >= from && d <= to).length;
  // Whole thousands, and the full month figure when the range covers every day worked.
  const share = (amount: number) => (inRange === worked.length ? amount : Math.round((amount * inRange) / worked.length / 1000) * 1000);
  const waiters = PAYERS.map((w) => {
    const mine = payouts.filter((p) => p.waiterId === w.waiterId);
    const counted = mine.filter((p) => payoutDayKey(p) >= from && payoutDayKey(p) <= to);
    const earned = share(w.earnedMonth);
    const paid = sum(counted.map((p) => p.amount));
    return {
      waiterId: w.waiterId,
      waiterName: w.waiterName,
      isActive: w.isActive,
      orderCount: Math.round((w.orders * inRange) / worked.length),
      earned: String(earned),
      paid: String(paid),
      due: String(earned - paid),
      owed: String(w.earnedSince - sum(mine.map((p) => p.amount))),
      payouts: counted,
      overlaps: mine.filter((p) => p.periodFrom !== null && p.periodTo !== null && p.periodFrom <= to && p.periodTo > to),
    };
  });
  return {
    from,
    to,
    month,
    since: PAY_SINCE,
    waiters,
    totals: {
      orderCount: waiters.reduce((s, w) => s + w.orderCount, 0),
      earned: String(sum(waiters.map((w) => w.earned))),
      paid: String(sum(waiters.map((w) => w.paid))),
      due: String(sum(waiters.map((w) => w.due))),
      owed: String(sum(waiters.map((w) => w.owed))),
    },
  };
}

export const financeRoutes: RouteHandler = (path, method, body) => {
  const { base, query } = splitPath(path);

  if (method === 'GET' && base === '/api/finance/daily') {
    const date = query.get('date') || dayKey();
    return json(buildFinanceDaily(date));
  }

  if (method === 'GET' && base === '/api/finance/service-charge') {
    const from = query.get('from') || `${dayKey(30).slice(0, 7)}-01`;
    const to = query.get('to') || dayKey();
    return json(buildServiceChargeMatrix(from, to));
  }

  if (method === 'GET' && base === '/api/finance/waiter-pay') {
    const from = query.get('from');
    const to = query.get('to');
    if (from && to) return json(buildWaiterPay(from, to, null));
    const month = query.get('month') || dayKey().slice(0, 7);
    // The gallery only ever asks for the current month: its last day so far stands in for the month's end.
    return json(buildWaiterPay(`${month}-01`, month === dayKey().slice(0, 7) ? dayKey() : `${month}-28`, month));
  }

  if (method === 'POST' && base === '/api/finance/waiter-payouts') {
    const who = PAYERS.find((w) => w.waiterId === body.waiterId);
    if (!who) return errorJson('NOT_FOUND', 'Ofitsiant topilmadi', 404);
    const amount = Number(body.amount);
    if (!Number.isInteger(amount) || amount === 0) return errorJson('VALIDATION', "Summa 0 bo'lmasligi kerak");
    const note = typeof body.note === 'string' && body.note.trim() ? body.note.trim() : null;
    const row: WaiterPayout = {
      id: `wp-${Date.now()}`, waiterId: who.waiterId, waiterName: who.waiterName, amount: String(amount), note,
      paidAt: new Date().toISOString(),
      periodFrom: typeof body.periodFrom === 'string' ? body.periodFrom : null,
      periodTo: typeof body.periodTo === 'string' ? body.periodTo : null,
      createdById: 'u-admin', createdByName: 'Kamola Rashidova',
    };
    payouts = [row, ...payouts];
    return json(row, 201);
  }

  return null;
};
