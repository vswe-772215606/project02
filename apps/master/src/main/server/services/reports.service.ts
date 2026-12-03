import { ExpensePaymentMethod, ExpenseStatus, OrderStatus, PaymentMethod, Prisma } from '@prisma/client';
import { expenseService } from './expense.service';
import { writeOffService, type WriteOffLoss } from './write-off.service';
import { waiterPayService } from './waiter-pay.service';
import { cogsForProfit, dayMoney, sumDayMoney, type DayMoney, type MoneyParts } from '../lib/day-money';
import { countsAsXarajat, NOT_XARAJAT_CATEGORY_IDS } from '../lib/expense-kind';
import { expenseContribution } from '../lib/expense-contribution';
import { reversalOffsetsCashOut } from '../lib/reversal-day';
import { debtLedgerRow } from '../lib/debt-ledger-row';
import { debtLedgerTotals } from '../lib/debt-ledger-totals';
import { averageBills, mealSalesTotals, perWaiterTotals, tanNarxTableTotals } from '../lib/report-row-totals';
import { getPrisma } from '../lib/prisma';
import { NOT_AUTO_CANCELED } from '../lib/stale-draft';
import { debtRepo } from '../repositories/debt.repo';
import { stockEntryRepo } from '../repositories/stockEntry.repo';
import {
  tradingDayOf,
  tradingDayRange,
  tradingDayRangeAt,
  tradingDayStart,
  tradingMonthOf,
  tradingMonthRange,
} from '../lib/time';

const MS_PER_DAY = 86_400_000;

// Same constant as finance.service — ingredient-purchase expenses live here
// and are split out from "operating expenses" in the P&L view.
// Xarajat leaves out Mahsulot xaridi and Egasi oldi alike: one rule, lib/expense-kind.

const reportOrderInclude = {
  payments: true,
  debt: true,
  table: true,
  waiter: {
    select: {
      id: true,
      fullName: true,
    },
  },
  lines: {
    include: {
      menuItem: {
        include: {
          category: true,
        },
      },
    },
    orderBy: {
      createdAt: 'asc' as const,
    },
  },
} satisfies Prisma.OrderInclude;

const reportDebtInclude = {
  order: {
    include: {
      table: true,
      waiter: {
        select: {
          id: true,
          fullName: true,
        },
      },
    },
  },
  repayments: {
    include: {
      receivedBy: {
        select: {
          id: true,
          fullName: true,
        },
      },
    },
    orderBy: [{ paidAt: 'asc' as const }, { createdAt: 'asc' as const }],
  },
} satisfies Prisma.DebtInclude;

type ReportOrder = Prisma.OrderGetPayload<{ include: typeof reportOrderInclude }>;
type ReportDebt = Prisma.DebtGetPayload<{ include: typeof reportDebtInclude }>;

function dec(value: Prisma.Decimal | null | undefined) {
  return value ?? new Prisma.Decimal(0);
}

function decStr(value: Prisma.Decimal | null | undefined) {
  return dec(value).toFixed(0);
}

function shortOrderNumber(id: string) {
  return id.slice(-6).toUpperCase();
}

/** One write-off as the screens list it (money rules D14). */
function writeOffRow(loss: WriteOffLoss) {
  return {
    kind: loss.kind,
    id: loss.id,
    name: loss.name,
    reason: loss.reason,
    amount: decStr(loss.amount),
    // Only when the write-off held a different figure at the day's end (a payment came after): Kunlik moliya's sub-line.
    ...(loss.writtenOffAmount ? { writtenOffAmount: decStr(loss.writtenOffAmount) } : {}),
    writtenOffAt: loss.writtenOffAt.toISOString(),
    writtenOffByName: loss.writtenOffByName,
  };
}

function isWithinDay(value: Date | null | undefined, dayStart: Date, dayEnd: Date) {
  if (!value) return false;
  return value >= dayStart && value < dayEnd;
}

function paymentBreakdown(payments: Array<{ method: PaymentMethod; amount: Prisma.Decimal }>) {
  let cash = new Prisma.Decimal(0);
  let card = new Prisma.Decimal(0);
  let debt = new Prisma.Decimal(0);

  for (const payment of payments) {
    if (payment.method === PaymentMethod.CASH) {
      cash = cash.plus(payment.amount);
    } else if (payment.method === PaymentMethod.CARD) {
      card = card.plus(payment.amount);
    } else if (payment.method === PaymentMethod.DEBT) {
      debt = debt.plus(payment.amount);
    }
  }

  return { cash, card, debt };
}

function terminalMoment(order: ReportOrder) {
  return order.closedAt ?? order.canceledAt ?? order.updatedAt;
}

function buildOrdersTable(orders: ReportOrder[], status: 'CLOSED' | 'CANCELED') {
  return orders.map((order) => {
    const payments = paymentBreakdown(order.payments);
    const gross = dec(order.subtotalSnapshot);
    const discount = dec(order.discountAmountSnapshot);

    return {
      orderId: order.id,
      orderNumber: shortOrderNumber(order.id),
      at: terminalMoment(order).toISOString(),
      tableName: order.table?.name ?? null,
      waiterName: order.waiter.fullName,
      status,
      gross: decStr(gross),
      discount: decStr(discount),
      discountReason: order.discountReason ?? null,
      net: decStr(gross.minus(discount)),
      service: decStr(order.serviceChargeSnapshot),
      cash: decStr(payments.cash),
      card: decStr(payments.card),
      debt: decStr(payments.debt),
    };
  });
}

function buildMealSales(closedOrders: ReportOrder[]) {
  const mealMap = new Map<string, {
    mealName: string;
    categoryName: string | null;
    orderIds: Set<string>;
    qtyOrdered: number;
    grossSales: Prisma.Decimal;
  }>();

  for (const order of closedOrders) {
    for (const line of order.lines) {
      if (line.isCanceled) continue;
      // Exclude SERVICE-kind lines (xizmat haqi). Otherwise the section's
      // "Jami brutto" total includes service charges and disagrees with the
      // page's "Brutto savdo" stat tile (which is FOOD only via
      // billingService.subtotal).
      if (line.menuItem.kind !== 'FOOD') continue;

      const key = `${line.nameSnapshot}::${line.menuItem.category.name}`;
      const existing = mealMap.get(key) ?? {
        mealName: line.nameSnapshot,
        categoryName: line.menuItem.category.name,
        orderIds: new Set<string>(),
        qtyOrdered: 0,
        grossSales: new Prisma.Decimal(0),
      };

      existing.orderIds.add(order.id);
      existing.qtyOrdered += line.quantity;
      existing.grossSales = existing.grossSales.plus(line.unitPriceSnapshot.mul(line.quantity));
      mealMap.set(key, existing);
    }
  }

  return Array.from(mealMap.values())
    .map((item) => ({
      mealName: item.mealName,
      categoryName: item.categoryName,
      ordersCount: item.orderIds.size,
      qtyOrdered: item.qtyOrdered,
      grossSales: decStr(item.grossSales),
      avgPerOrder: (item.qtyOrdered / item.orderIds.size).toFixed(2),
    }))
    .sort((a, b) => {
      if (b.qtyOrdered !== a.qtyOrdered) return b.qtyOrdered - a.qtyOrdered;
      return Number(b.grossSales) - Number(a.grossSales);
    });
}

function buildDebtLedger(debts: ReportDebt[], dayStart: Date, dayEnd: Date) {
  const rows = debts
    .map((debt) => {
      // As of this day's end: what came back is only what was actually paid
      // (never original − remaining, which counted a write-off as repaid —
      // issue 31); a written-off debt shows what the write-off still holds.
      const row = debtLedgerRow(debt, dayStart, dayEnd);
      const lastRepaymentAt = debt.repayments
        .filter((repayment) => repayment.paidAt < dayEnd)
        .at(-1)?.paidAt ?? null;

      return {
        debtId: debt.id,
        openedAt: debt.openedAt.toISOString(),
        orderNumber: shortOrderNumber(debt.orderId),
        debtorName: debt.debtorName,
        debtorPhone: debt.debtorPhone,
        orderTotal: decStr(debt.order.totalSnapshot),
        originalAmount: decStr(debt.originalAmount),
        repaidToday: decStr(row.repaidToday),
        totalRepaid: decStr(row.totalRepaid),
        remainingAmount: decStr(row.remaining),
        // As of this day's end: original = totalRepaid + writtenOffAmount on every day.
        writtenOffAmount: decStr(row.writtenOff),
        // The loss as it stands (what this day's Xarajat counts); sent only when it differs from writtenOffAmount.
        ...(row.lossNow !== null ? { lossNow: decStr(row.lossNow) } : {}),
        // What the write-off took off at the moment of the write-off (the figure Qarzlar shows); sent only when it differs from writtenOffAmount.
        ...(row.writtenOffAtWriteOff !== null ? { writtenOffAtWriteOff: decStr(row.writtenOffAtWriteOff) } : {}),
        status: row.status,
        lastRepaymentAt: lastRepaymentAt?.toISOString() ?? null,
        openedToday: isWithinDay(debt.openedAt, dayStart, dayEnd),
        writtenOffAt: debt.writtenOffAt?.toISOString() ?? null,
        writtenOffReason: debt.writtenOffReason,
        writtenOffToday: isWithinDay(debt.writtenOffAt, dayStart, dayEnd),
      };
    })
    // A debt written off on this day stays listed even when it has been repaid in full since (lossNow 0).
    .filter((debt) => debt.openedToday || debt.writtenOffToday || debt.repaidToday !== '0' || debt.remainingAmount !== '0' || debt.writtenOffAmount !== '0')
    .map(({ writtenOffToday: _writtenOffToday, ...debt }) => debt);

  return rows.sort((a, b) => {
    if (a.remainingAmount !== b.remainingAmount) {
      return Number(b.remainingAmount) - Number(a.remainingAmount);
    }
    return a.openedAt.localeCompare(b.openedAt);
  });
}

export const reportsService = {
  /**
   * Owner Z-report. Now a thin projection over `dailyLedger` + legacy-only
   * extras (debt ledger, expense detail items, sales-vs-payment check). The
   * canonical numbers come from one place; the legacy-shape fields below are
   * preserved so the existing renderer keeps working until T10 switches it
   * to `ledger.*`.
   */
  async daily(date: Date) {
    const prisma = getPrisma();
    const localDay = tradingDayOf(date);
    const dayAnchor = tradingDayStart(localDay);
    const { start: dayStart, end: dayEnd } = tradingDayRange(localDay);

    // Canonical numbers come from the unified ledger.
    const ledger = await this.dailyLedger(localDay);

    // Legacy-only extras that the canonical DTO doesn't expose:
    //  - full expense.items + byCategory for the "Chiqimlar" detail card,
    //  - all-history debts for the debt ledger table,
    //  - the canceled order rows joined into ordersTable.
    const [expenseSummary, debts, closedOrders, canceledOrders] = await Promise.all([
      expenseService.listByDate(dayAnchor),
      prisma.debt.findMany({
        where: { openedAt: { lt: dayEnd } },
        include: reportDebtInclude,
        orderBy: [{ openedAt: 'asc' }],
      }),
      prisma.order.findMany({
        where: { status: 'CLOSED', closedAt: { gte: dayStart, lt: dayEnd } },
        include: reportOrderInclude,
        orderBy: { closedAt: 'asc' },
      }),
      prisma.order.findMany({
        where: { status: 'CANCELED', canceledAt: { gte: dayStart, lt: dayEnd }, AND: [NOT_AUTO_CANCELED] },
        include: reportOrderInclude,
        orderBy: { canceledAt: 'asc' },
      }),
    ]);

    const debtLedger = buildDebtLedger(debts, dayStart, dayEnd);

    // sales-vs-payment reconciliation: a stable diagnostic block. Owner uses it
    // to catch snapshot drift if the bill total ever doesn't match the payment
    // rows (a class of bug that should be impossible given confirm(), but the
    // check is cheap and tells us if invariants ever break).
    const gross = new Prisma.Decimal(ledger.sales.gross);
    const discount = new Prisma.Decimal(ledger.sales.discount);
    const netSales = new Prisma.Decimal(ledger.sales.netSales);
    const serviceCharge = new Prisma.Decimal(ledger.sales.serviceCharge);
    const orderCash = new Prisma.Decimal(ledger.cashflow.orderCash);
    const orderCard = new Prisma.Decimal(ledger.cashflow.orderCard);
    const debtSales = new Prisma.Decimal(ledger.sales.debtSales);
    const debtRepaidCash = new Prisma.Decimal(ledger.cashflow.debtRepaidCash);
    const debtRepaidCard = new Prisma.Decimal(ledger.cashflow.debtRepaidCard);
    const realCashIn = new Prisma.Decimal(ledger.cashflow.realCashIn);
    const expenseNet = new Prisma.Decimal(ledger.outflow.expenseNet);
    // Cash drawer uses cashOut (gross − same-day reversals), NOT expenseNet
    // (gross − all reversals), so a prior-day purchase reversed today doesn't
    // create a phantom inflow. See docs/MOLIYA_KASSA_HISOBLASH_XATOSI.md.
    const cashOut = new Prisma.Decimal(ledger.cashflow.cashOut);
    const expenseSameDayReversal = new Prisma.Decimal(ledger.outflow.expenseSameDayReversal);

    const billedTotal = netSales.plus(serviceCharge);
    const paymentTotal = orderCash.plus(orderCard).plus(debtSales);
    const paymentDifference = billedTotal.minus(paymentTotal);

    // Legacy "salesBasedProfit" excluded COGS and used opex including
    // ingredient purchases. Now reconciles to the canonical P&L exactly.
    const salesBasedProfit = new Prisma.Decimal(ledger.pnl.profit);
    const cashflowBasedNet = realCashIn.minus(cashOut);

    // ordersTable joined view: closed + canceled, sorted by terminal
    // moment (closedAt / canceledAt) so the renderer can show a
    // single sortable list.
    const mealSales = buildMealSales(closedOrders);
    const ordersTable = [
      ...buildOrdersTable(closedOrders, 'CLOSED'),
      ...buildOrdersTable(canceledOrders, 'CANCELED'),
    ].sort((a, b) => a.at.localeCompare(b.at));

    return {
      date: ledger.date,
      sales: {
        closedOrders: ledger.sales.closedCount,
        canceledOrders: ledger.sales.canceledCount,
        grossSales: ledger.sales.gross,
        discounts: ledger.sales.discount,
        netSales: ledger.sales.netSales,
        debtSales: ledger.sales.debtSales,
        serviceCharge: ledger.sales.serviceCharge,
      },
      cashflow: {
        orderCash: ledger.cashflow.orderCash,
        orderCard: ledger.cashflow.orderCard,
        debtRepaymentsCash: ledger.cashflow.debtRepaidCash,
        debtRepaymentsCard: ledger.cashflow.debtRepaidCard,
        expenseReturns: ledger.cashflow.expenseReturns,
        realCashIn: ledger.cashflow.realCashIn,
        // Canonical cash that left the till (same-day-reversal aware).
        cashOut: ledger.cashflow.cashOut,
      },
      expenses: {
        gross: expenseSummary.totals.gross,
        reversal: expenseSummary.totals.reversal,
        // Same-day reversals only — what genuinely offsets today's cash-out.
        sameDayReversal: expenseSummary.totals.sameDayReversal,
        net: expenseSummary.totals.net,
        // Xarajat as the ledger counts it (money rules D17): a Keldi purchase
        // is tan narx when the dish sells, never Xarajat, and a write-off's
        // loss belongs to the write-off day. The Telegram report reads this.
        operating: ledger.outflow.operatingExpense,
        pendingRepayable: ledger.outflow.pendingRepayable,
        writeOffLoss: decStr(
          new Prisma.Decimal(ledger.outflow.avansWriteOffs).plus(ledger.outflow.debtWriteOffs),
        ),
        writeOffs: ledger.lines.writeOffs,
        byCategory: expenseSummary.byCategory,
        items: expenseSummary.items,
      },
      results: {
        // Reconciled to canonical P&L: revenue − cogs − operatingExpense.
        // The pre-T8 formula (`netSales − operatingExpense`) over-stated
        // profit by ignoring COGS — fixed here.
        salesBasedProfit: decStr(salesBasedProfit),
        cashflowBasedNet: decStr(cashflowBasedNet),
      },
      checks: {
        salesVsPayments: {
          subtotal: ledger.sales.gross,
          discounts: ledger.sales.discount,
          netSales: ledger.sales.netSales,
          serviceCharge: ledger.sales.serviceCharge,
          billedTotal: decStr(billedTotal),
          paymentTotal: decStr(paymentTotal),
          difference: decStr(paymentDifference),
        },
        expenses: {
          recordedExpense: expenseSummary.totals.gross,
          reversalAmount: expenseSummary.totals.reversal,
          sameDayReversalAmount: expenseSummary.totals.sameDayReversal,
          netExpense: expenseSummary.totals.net,
        },
        debts: {
          openedTodayAmount: ledger.debt.openedTodayAmount,
          repaidTodayAmount: ledger.debt.repaidTodayAmount,
          outstandingTotal: ledger.debt.outstandingAsOfEod,
        },
      },
      debtSnapshot: {
        openedTodayCount: ledger.debt.openedTodayCount,
        openedTodayAmount: ledger.debt.openedTodayAmount,
        repaidTodayAmount: ledger.debt.repaidTodayAmount,
        repayments: ledger.lines.debtRepayments,
        outstandingTotal: ledger.debt.outstandingAsOfEod,
      },
      perWaiter: ledger.perWaiter,
      perWaiterTotals: perWaiterTotals(ledger.perWaiter),
      // O'rt. chek per waiter, keyed by waiterId (K8): the PDF reads it, never divides itself.
      perWaiterAvgBill: averageBills(ledger.perWaiter),
      cancellations: ledger.incidents.cancellations.map((row) => ({
        orderId: row.orderId,
        canceledAt: row.canceledAt,
        // Legacy field — was always the literal string 'system'. Kept for
        // renderer compatibility; new code should ignore it.
        canceledBy: 'system',
        reason: row.reason,
      })),
      ordersTable,
      mealSales,
      mealSalesTotals: mealSalesTotals(mealSales),
      debtLedger,
      debtLedgerTotals: debtLedgerTotals(debtLedger),
      // Canonical DTO available for migrating renderers (T10).
      ledger,
    };
  },

  /**
   * Monthly Z-report. Reimplemented as ONE batch of range queries that we
   * group by Tashkent calendar day in TS. Previously this called `daily()`
   * 28-31 times sequentially, each of which issued ~6 queries (so ~180+
   * queries serialised through SQLite's single writer). Now it's ~7 range
   * queries total + in-memory aggregation.
   *
   * Returned shape stays compatible with the renderer: `daily: DayRow[]`
   * indexed in Tashkent order, plus aggregate `totals`.
   */
  async monthly(monthStart: Date) {
    const monthKey = tradingMonthOf(monthStart);
    const { start: monthStartUtc, end: monthEnd } = tradingMonthRange(monthKey);
    const prisma = getPrisma();

    // ─── One batch of range queries for the whole month ────────────────
    const [
      closedOrders,
      canceledOrders,
      closedLines,
      repayments,
      expenseReturns,
      expenses,
      outstandingAtMonthEnd,
      losses,
      payouts,
    ] = await Promise.all([
      prisma.order.findMany({
        where: { status: OrderStatus.CLOSED, closedAt: { gte: monthStartUtc, lt: monthEnd } },
        include: { payments: true, waiter: { select: { id: true, fullName: true } } },
      }),
      prisma.order.findMany({
        where: { status: OrderStatus.CANCELED, canceledAt: { gte: monthStartUtc, lt: monthEnd }, AND: [NOT_AUTO_CANCELED] },
        select: { id: true, canceledAt: true, cancelReason: true, waiterId: true },
      }),
      prisma.orderLine.findMany({
        where: {
          isCanceled: false,
          order: { status: OrderStatus.CLOSED, closedAt: { gte: monthStartUtc, lt: monthEnd } },
        },
        select: { cogsSnapshot: true, order: { select: { closedAt: true } } },
      }),
      prisma.debtRepayment.findMany({
        where: { paidAt: { gte: monthStartUtc, lt: monthEnd } },
        select: { amount: true, method: true, paidAt: true },
      }),
      prisma.expenseReturn.findMany({
        where: { receivedAt: { gte: monthStartUtc, lt: monthEnd } },
        select: { amount: true, receivedAt: true },
      }),
      prisma.expense.findMany({
        where: { occurredAt: { gte: monthStartUtc, lt: monthEnd } },
        include: {
          category: { select: { id: true } },
          returns: { select: { amount: true, receivedAt: true } },
          reversedExpense: { select: { repayable: true } },
        },
      }),
      // Outstanding-as-of-end-of-month: use the proper aggregate primitive.
      debtRepo.sumOutstandingAsOf(new Date(monthEnd.getTime() - MS_PER_DAY)),
      // Every write-off of the month, each on its write-off day (D14).
      writeOffService.lossesForRange(monthStartUtc, monthEnd),
      // Waiter payouts of the month: naqd Chiqim on their trading day, never Xarajat (D16).
      waiterPayService.payoutsForRange(monthStartUtc, monthEnd),
    ]);

    // Per-day outstanding-as-of-EOD: parallel SQL aggregates, one per day.
    // The previous in-memory cursor sweep didn't handle write-offs correctly
    // (a debt's principal kept contributing after writeOff). Reusing the
    // debt.repo primitive keeps the canonical write-off semantics in one
    // place. Cost: ~D parallel aggregates (≤31 for a month), well under the
    // monthly() budget — see smoke-prd13-monthly-perf.ts.
    const eodPerDay: Date[] = [];
    for (let cursor = monthStartUtc; cursor < monthEnd; cursor = new Date(cursor.getTime() + MS_PER_DAY)) {
      eodPerDay.push(cursor);
    }
    const outstandingByDay = await Promise.all(
      eodPerDay.map((cursor) => debtRepo.sumOutstandingAsOf(cursor)),
    );

    // ─── Per-day aggregation buckets ───────────────────────────────────
    type DayAgg = {
      closedCount: number;
      canceledCount: number;
      gross: Prisma.Decimal;
      discount: Prisma.Decimal;
      serviceCharge: Prisma.Decimal;
      orderCash: Prisma.Decimal;
      orderCard: Prisma.Decimal;
      debtSales: Prisma.Decimal;
      debtRepaidCash: Prisma.Decimal;
      debtRepaidCard: Prisma.Decimal;
      expenseReturns: Prisma.Decimal;
      expenseGross: Prisma.Decimal;
      expenseReversal: Prisma.Decimal;
      expenseSameDayReversal: Prisma.Decimal;
      operatingExpense: Prisma.Decimal;
      cogs: Prisma.Decimal;
      cashOutNaqd: Prisma.Decimal;
      cashOutKarta: Prisma.Decimal;
      waiterPayouts: Prisma.Decimal;
    };
    const emptyAgg = (): DayAgg => ({
      closedCount: 0,
      canceledCount: 0,
      gross: new Prisma.Decimal(0),
      discount: new Prisma.Decimal(0),
      serviceCharge: new Prisma.Decimal(0),
      orderCash: new Prisma.Decimal(0),
      orderCard: new Prisma.Decimal(0),
      debtSales: new Prisma.Decimal(0),
      debtRepaidCash: new Prisma.Decimal(0),
      debtRepaidCard: new Prisma.Decimal(0),
      expenseReturns: new Prisma.Decimal(0),
      expenseGross: new Prisma.Decimal(0),
      expenseReversal: new Prisma.Decimal(0),
      expenseSameDayReversal: new Prisma.Decimal(0),
      operatingExpense: new Prisma.Decimal(0),
      cogs: new Prisma.Decimal(0),
      cashOutNaqd: new Prisma.Decimal(0),
      cashOutKarta: new Prisma.Decimal(0),
      waiterPayouts: new Prisma.Decimal(0),
    });
    const dayMap = new Map<string, DayAgg>();
    const getDay = (key: string): DayAgg => {
      const existing = dayMap.get(key);
      if (existing) return existing;
      const fresh = emptyAgg();
      dayMap.set(key, fresh);
      return fresh;
    };

    for (const order of closedOrders) {
      if (!order.closedAt) continue;
      const agg = getDay(tradingDayOf(order.closedAt));
      agg.closedCount += 1;
      agg.gross = agg.gross.plus(dec(order.subtotalSnapshot));
      agg.discount = agg.discount.plus(dec(order.discountAmountSnapshot));
      agg.serviceCharge = agg.serviceCharge.plus(dec(order.serviceChargeSnapshot));
      for (const payment of order.payments) {
        if (payment.method === PaymentMethod.CASH) agg.orderCash = agg.orderCash.plus(payment.amount);
        else if (payment.method === PaymentMethod.CARD) agg.orderCard = agg.orderCard.plus(payment.amount);
        else if (payment.method === PaymentMethod.DEBT) agg.debtSales = agg.debtSales.plus(payment.amount);
      }
    }

    for (const order of canceledOrders) {
      if (!order.canceledAt) continue;
      getDay(tradingDayOf(order.canceledAt)).canceledCount += 1;
    }

    for (const line of closedLines) {
      if (!line.order.closedAt) continue;
      const agg = getDay(tradingDayOf(line.order.closedAt));
      agg.cogs = agg.cogs.plus(line.cogsSnapshot ?? new Prisma.Decimal(0));
    }

    for (const repayment of repayments) {
      const agg = getDay(tradingDayOf(repayment.paidAt));
      if (repayment.method === PaymentMethod.CASH) {
        agg.debtRepaidCash = agg.debtRepaidCash.plus(repayment.amount);
      } else if (repayment.method === PaymentMethod.CARD) {
        agg.debtRepaidCard = agg.debtRepaidCard.plus(repayment.amount);
      }
    }

    for (const ret of expenseReturns) {
      const agg = getDay(tradingDayOf(ret.receivedAt));
      agg.expenseReturns = agg.expenseReturns.plus(ret.amount);
    }

    // Expense reduction: same rules as expense.service.listByDate, applied
    // per Tashkent day of occurredAt. Ingredient-purchase category is split
    // off so it doesn't get counted as operating expense (it's already in
    // COGS via the FIFO peel — double-count guard).
    //
    // For the cash drawer we also track same-day reversals: a REVERSAL whose
    // original Expense occurred on the SAME Tashkent day. Cross-day reversals
    // (e.g. a prior-day purchase deleted this month) unwind via a REVERSAL
    // stamped today but their cash left earlier, so they must not reduce the
    // reversal day's cash-out. See docs/MOLIYA_KASSA_HISOBLASH_XATOSI.md.
    const expenseDayById = new Map(expenses.map((e) => [e.id, tradingDayOf(e.occurredAt)]));
    for (const expense of expenses) {
      const dayKey = tradingDayOf(expense.occurredAt);
      const agg = getDay(dayKey);
      const isXarajat = countsAsXarajat(expense.category.id);
      const isCard = expense.paymentMethod === ExpensePaymentMethod.CARD;
      if (expense.status === ExpenseStatus.ACTIVE || expense.status === ExpenseStatus.REVERSED) {
        agg.expenseGross = agg.expenseGross.plus(expense.amount);
        if (isCard) agg.cashOutKarta = agg.cashOutKarta.plus(expense.amount);
        else agg.cashOutNaqd = agg.cashOutNaqd.plus(expense.amount);
      } else if (expense.status === ExpenseStatus.REVERSAL) {
        agg.expenseReversal = agg.expenseReversal.plus(expense.amount);
        const originalDay = expense.reversedExpenseId
          ? expenseDayById.get(expense.reversedExpenseId)
          : undefined;
        if (reversalOffsetsCashOut(originalDay, dayKey)) {
          agg.expenseSameDayReversal = agg.expenseSameDayReversal.plus(expense.amount);
          if (isCard) agg.cashOutKarta = agg.cashOutKarta.minus(expense.amount);
          else agg.cashOutNaqd = agg.cashOutNaqd.minus(expense.amount);
        }
      }
      // Xarajat: the one rule every surface uses (lib/expense-contribution).
      // A Keldi purchase is tan narx when the dish sells, never Xarajat; an
      // undone avans counts for nothing; a written-off one books its loss
      // below, on the write-off day, not on the day it was given (D14). Cash the
      // owner took (Egasi oldi) is not a cost either.
      if (isXarajat) {
        const { operating } = expenseContribution(
          {
            status: expense.status,
            amount: expense.amount,
            repayable: expense.repayable,
            writtenOffAt: expense.writtenOffAt,
            returns: expense.returns,
            original: expense.reversedExpense ?? null,
          },
          tradingDayRange(dayKey).end,
        );
        agg.operatingExpense = agg.operatingExpense.plus(operating);
      }
    }
    for (const loss of losses) {
      const agg = getDay(tradingDayOf(loss.writtenOffAt));
      agg.operatingExpense = agg.operatingExpense.plus(loss.amount);
    }

    // A waiter payout is cash out of the till on its trading day (D16): it joins the naqd part
    // that partsOf hands to dayMoney, and the day's cashOut below; never Xarajat.
    for (const payout of payouts) {
      const agg = getDay(tradingDayOf(new Date(payout.paidAt)));
      agg.waiterPayouts = agg.waiterPayouts.plus(payout.amount);
      agg.cashOutNaqd = agg.cashOutNaqd.plus(payout.amount);
    }

    // The same grouping dailyLedger feeds dayMoney, from this month's own sums.
    const partsOf = (agg: DayAgg): MoneyParts => ({
      netSales: decStr(agg.gross.minus(agg.discount)),
      serviceCharge: decStr(agg.serviceCharge),
      // Tan narx as the term that makes Foyda equal the profit figure above (the cost can end in .5).
      cogs: cogsForProfit(
        decStr(agg.gross.minus(agg.discount)),
        decStr(agg.operatingExpense),
        decStr(agg.gross.minus(agg.discount).minus(agg.cogs).minus(agg.operatingExpense)),
      ),
      operatingExpense: decStr(agg.operatingExpense),
      orderCash: decStr(agg.orderCash),
      orderCard: decStr(agg.orderCard),
      debtRepaidCash: decStr(agg.debtRepaidCash),
      debtRepaidCard: decStr(agg.debtRepaidCard),
      expenseReturns: decStr(agg.expenseReturns),
      cashOutNaqd: decStr(agg.cashOutNaqd),
      cashOutKarta: decStr(agg.cashOutKarta),
    });

    // ─── Walk every Tashkent day in the month, emit one row per day ────
    const daily: Array<{
      date: string;
      sales: {
        closedOrders: number;
        canceledOrders: number;
        grossSales: string;
        discounts: string;
        netSales: string;
        debtSales: string;
        serviceCharge: string;
      };
      cashflow: {
        orderCash: string;
        orderCard: string;
        debtRepaymentsCash: string;
        debtRepaymentsCard: string;
        expenseReturns: string;
        realCashIn: string;
      };
      expenses: {
        gross: string;
        reversal: string;
        net: string;
        operating: string;
      };
      pnl: {
        revenue: string;
        cogs: string;
        operatingExpense: string;
        profit: string;
      };
      results: {
        salesBasedProfit: string;
        cashflowBasedNet: string;
      };
      // PRD 13 — per-day outstanding-as-of-EOD. Lets the monthly table
      // render the "Qoldiq nasiya" column without falling back to a
      // pre-T8 per-day daily() call.
      debtSnapshot: {
        outstandingTotal: string;
      };
      money: DayMoney;
      waiterPayouts: string;
    }> = [];

    const totals = emptyAgg();
    let totalProfit = new Prisma.Decimal(0);
    let totalCashflowNet = new Prisma.Decimal(0);

    for (let i = 0; i < eodPerDay.length; i += 1) {
      const cursor = eodPerDay[i]!;
      const key = tradingDayOf(cursor);
      const agg = dayMap.get(key) ?? emptyAgg();
      const outstandingAsOfEod = outstandingByDay[i]!;

      const netSales = agg.gross.minus(agg.discount);
      const expenseNet = agg.expenseGross.minus(agg.expenseReversal);
      // Cash that left the till = gross − same-day reversals only. Cross-day
      // reversals (prior-day purchase deleted this month) don't return cash today.
      const cashOut = agg.expenseGross.minus(agg.expenseSameDayReversal).plus(agg.waiterPayouts);
      // realCashIn includes expense returns — see dailyLedger() for rationale.
      const realCashIn = agg.orderCash
        .plus(agg.orderCard)
        .plus(agg.debtRepaidCash)
        .plus(agg.debtRepaidCard)
        .plus(agg.expenseReturns);
      // Canonical P&L: revenue − cogs − operatingExpense.
      const profit = netSales.minus(agg.cogs).minus(agg.operatingExpense);
      const cashflowNet = realCashIn.minus(cashOut);

      daily.push({
        date: key,
        sales: {
          closedOrders: agg.closedCount,
          canceledOrders: agg.canceledCount,
          grossSales: decStr(agg.gross),
          discounts: decStr(agg.discount),
          netSales: decStr(netSales),
          debtSales: decStr(agg.debtSales),
          serviceCharge: decStr(agg.serviceCharge),
        },
        cashflow: {
          orderCash: decStr(agg.orderCash),
          orderCard: decStr(agg.orderCard),
          debtRepaymentsCash: decStr(agg.debtRepaidCash),
          debtRepaymentsCard: decStr(agg.debtRepaidCard),
          expenseReturns: decStr(agg.expenseReturns),
          realCashIn: decStr(realCashIn),
        },
        expenses: {
          gross: decStr(agg.expenseGross),
          reversal: decStr(agg.expenseReversal),
          net: decStr(expenseNet),
          operating: decStr(agg.operatingExpense),
        },
        pnl: {
          revenue: decStr(netSales),
          cogs: decStr(agg.cogs),
          operatingExpense: decStr(agg.operatingExpense),
          profit: decStr(profit),
        },
        results: {
          salesBasedProfit: decStr(profit),
          cashflowBasedNet: decStr(cashflowNet),
        },
        debtSnapshot: {
          outstandingTotal: decStr(outstandingAsOfEod),
        },
        money: dayMoney(partsOf(agg)),
        waiterPayouts: decStr(agg.waiterPayouts),
      });

      // Roll up to month totals.
      totals.closedCount += agg.closedCount;
      totals.canceledCount += agg.canceledCount;
      totals.gross = totals.gross.plus(agg.gross);
      totals.discount = totals.discount.plus(agg.discount);
      totals.serviceCharge = totals.serviceCharge.plus(agg.serviceCharge);
      totals.orderCash = totals.orderCash.plus(agg.orderCash);
      totals.orderCard = totals.orderCard.plus(agg.orderCard);
      totals.debtSales = totals.debtSales.plus(agg.debtSales);
      totals.debtRepaidCash = totals.debtRepaidCash.plus(agg.debtRepaidCash);
      totals.debtRepaidCard = totals.debtRepaidCard.plus(agg.debtRepaidCard);
      totals.expenseReturns = totals.expenseReturns.plus(agg.expenseReturns);
      totals.expenseGross = totals.expenseGross.plus(agg.expenseGross);
      totals.expenseReversal = totals.expenseReversal.plus(agg.expenseReversal);
      totals.expenseSameDayReversal = totals.expenseSameDayReversal.plus(agg.expenseSameDayReversal);
      totals.operatingExpense = totals.operatingExpense.plus(agg.operatingExpense);
      totals.cogs = totals.cogs.plus(agg.cogs);
      totals.cashOutNaqd = totals.cashOutNaqd.plus(agg.cashOutNaqd);
      totals.cashOutKarta = totals.cashOutKarta.plus(agg.cashOutKarta);
      totals.waiterPayouts = totals.waiterPayouts.plus(agg.waiterPayouts);
      totalProfit = totalProfit.plus(profit);
      totalCashflowNet = totalCashflowNet.plus(cashflowNet);
    }

    const totalNetSales = totals.gross.minus(totals.discount);
    const totalExpenseNet = totals.expenseGross.minus(totals.expenseReversal);
    // Mirror dailyLedger: monthly total includes expense returns in real cash.
    const totalRealCashIn = totals.orderCash
      .plus(totals.orderCard)
      .plus(totals.debtRepaidCash)
      .plus(totals.debtRepaidCard)
      .plus(totals.expenseReturns);

    return {
      month: monthKey,
      totals: {
        closedOrders: totals.closedCount,
        canceledOrders: totals.canceledCount,
        grossSales: decStr(totals.gross),
        discounts: decStr(totals.discount),
        netSales: decStr(totalNetSales),
        debtSales: decStr(totals.debtSales),
        serviceCharge: decStr(totals.serviceCharge),
        realCashIn: decStr(totalRealCashIn),
        expensesNet: decStr(totalExpenseNet),
        salesBasedProfit: decStr(totalProfit),
        cashflowBasedNet: decStr(totalCashflowNet),
        outstandingDebtEndOfMonth: decStr(outstandingAtMonthEnd),
        // The Jami under the day rows: the sum of the rows' own words, so the rows add up to it
        // (each row rounds its day; rounding the month once could sit 1 so'm off). The figures
        // above (salesBasedProfit, ...) keep the month rounded once.
        money: sumDayMoney(daily.map((row) => row.money)),
        waiterPayouts: decStr(totals.waiterPayouts),
      },
      daily,
    };
  },

  /**
   * Cross-category P&L + Cash-basis summary for an arbitrary date range.
   * Drives the "Umumiy" tab in ReportsPage. Two parallel views:
   *
   *   P&L (accrual)
   *     Kirim       = sotuv revenue (per menu-category)
   *     Chiqim      = COGS (sotilgan ovqatlar masalliqlari)
   *                 + operatsion expenses (xaridlar EXCLUDED — they're zaxira)
   *     Sof foyda   = revenue − cogs − opex
   *
   *   Cash basis (haqiqiy pul harakati)
   *     Kirim       = cash + card from sales + debt collections + expense returns
   *     Chiqim      = ALL expenses (operating + ingredient purchases)
   *     Farq        = kirim − chiqim   (drawer movement over the range)
   *
   * Range is trading-day inclusive: [from 05:00, the day after to 05:00).
   */
  async summary(input: { from: Date; to: Date }) {
    // Half-open [from, end) where `end` = start of the day AFTER input.to.
    // input.from and input.to are Tashkent-anchored day-start instants from
    // the controller (tradingDayStart) — we just compute the exclusive end.
    const from = input.from;
    const end = tradingDayRangeAt(input.to).end;
    const prisma = getPrisma();

    // ─── Sales side: CLOSED orders' lines in range ───────────────────────
    const lines = await prisma.orderLine.findMany({
      where: {
        isCanceled: false,
        order: {
          status: OrderStatus.CLOSED,
          closedAt: { gte: from, lt: end },
        },
      },
      include: {
        menuItem: {
          select: {
            id: true,
            name: true,
            kind: true,
            category: { select: { id: true, name: true } },
          },
        },
      },
    });

    type MenuCatRow = {
      categoryId: string;
      categoryName: string;
      qty: number;
      revenue: Prisma.Decimal;
      cogs: Prisma.Decimal;
    };
    const menuCatMap = new Map<string, MenuCatRow>();
    let foodQty = 0;
    // The range's Tan narx as the day and the month take it: every sold line's snapshot, whatever
    // the dish's kind is today (a SERVICE line carries none).
    let billsCogs = new Prisma.Decimal(0);
    for (const line of lines) {
      billsCogs = billsCogs.plus(line.cogsSnapshot ?? new Prisma.Decimal(0));
      // P&L revenue is FOOD only — SERVICE-kind lines (xizmat haqi) are waiter
      // income, not restaurant revenue, and are excluded everywhere else
      // (daily netSales, owner meal table). Including them here was inflating
      // the Umumiy "Sof foyda" with zero-cost service charge.
      if (line.menuItem.kind !== 'FOOD') continue;
      const cid = line.menuItem.category.id;
      const row = menuCatMap.get(cid) ?? {
        categoryId: cid,
        categoryName: line.menuItem.category.name,
        qty: 0,
        revenue: new Prisma.Decimal(0),
        cogs: new Prisma.Decimal(0),
      };
      const rev = line.unitPriceSnapshot.mul(line.quantity);
      row.qty += line.quantity;
      foodQty += line.quantity;
      row.revenue = row.revenue.plus(rev);
      row.cogs = row.cogs.plus(line.cogsSnapshot ?? new Prisma.Decimal(0));
      menuCatMap.set(cid, row);
    }
    const incomesByMenuCategory = Array.from(menuCatMap.values())
      .sort((a, b) => Number(b.revenue) - Number(a.revenue));

    // Per-payment-method sales breakdown (for the Cash basis view)
    const closedOrders = await prisma.order.findMany({
      where: {
        status: OrderStatus.CLOSED,
        closedAt: { gte: from, lt: end },
      },
      include: { payments: true },
    });
    let salesCash = new Prisma.Decimal(0);
    let salesCard = new Prisma.Decimal(0);
    let salesDebt = new Prisma.Decimal(0);
    // Bill-level discount over the range — subtracted from P&L revenue so the
    // Umumiy "Sof foyda" matches the daily/monthly basis (netSales = gross −
    // discount), instead of ignoring discounts entirely.
    let rangeDiscount = new Prisma.Decimal(0);
    let serviceCharge = new Prisma.Decimal(0);
    // Ovqat jami from the bills' snapshots, as ledgerForRange and the month read it.
    let billsGross = new Prisma.Decimal(0);
    for (const o of closedOrders) {
      billsGross = billsGross.plus(dec(o.subtotalSnapshot));
      rangeDiscount = rangeDiscount.plus(dec(o.discountAmountSnapshot));
      serviceCharge = serviceCharge.plus(dec(o.serviceChargeSnapshot));
      for (const p of o.payments) {
        if (p.method === PaymentMethod.CASH) salesCash = salesCash.plus(p.amount);
        else if (p.method === PaymentMethod.CARD) salesCard = salesCard.plus(p.amount);
        else if (p.method === PaymentMethod.DEBT) salesDebt = salesDebt.plus(p.amount);
      }
    }

    // ─── Other inflows in range (non-sales cash in) ──────────────────────
    const repayments = await prisma.debtRepayment.findMany({
      where: { paidAt: { gte: from, lt: end } },
      select: { amount: true, method: true },
    });
    let debtRepaidCash = new Prisma.Decimal(0);
    let debtRepaidCard = new Prisma.Decimal(0);
    for (const r of repayments) {
      if (r.method === PaymentMethod.CASH) debtRepaidCash = debtRepaidCash.plus(r.amount);
      else if (r.method === PaymentMethod.CARD) debtRepaidCard = debtRepaidCard.plus(r.amount);
    }
    const debtRepaidTotal = debtRepaidCash.plus(debtRepaidCard);

    const expReturnsAgg = await prisma.expenseReturn.aggregate({
      where: { receivedAt: { gte: from, lt: end } },
      _sum: { amount: true },
    });
    const expenseReturns = expReturnsAgg._sum.amount ?? new Prisma.Decimal(0);

    // ─── Expense side: aggregate by category for the whole range ─────────
    // Reversed/reversal pairs cancel out (gross − reversal = net). Repayable
    // expenses contribute only their net loss (written-off amount minus
    // returns); pending repayables don't hit the P&L. We replicate the same
    // rules expenseService.listByDate uses, but for a date range.
    const expenses = await prisma.expense.findMany({
      where: { occurredAt: { gte: from, lt: end } },
      include: {
        category: { select: { id: true, name: true } },
        returns: { select: { amount: true, receivedAt: true } },
        reversedExpense: { select: { repayable: true } },
      },
    });
    // Every write-off inside the range, each a loss of its write-off day (D14).
    const losses = await writeOffService.lossesForRange(from, end);
    const payouts = await waiterPayService.payoutsForRange(from, end);

    type ExpCatRow = {
      categoryId: string;
      categoryName: string;
      cashGross: Prisma.Decimal;     // ACTIVE+REVERSED − REVERSAL (cash that left, ignoring repayable nuances)
      operating: Prisma.Decimal;     // P&L operating contribution (excludes pending repayables)
    };
    const expCatMap = new Map<string, ExpCatRow>();
    let cashOutTotal = new Prisma.Decimal(0);
    let operatingTotalAll = new Prisma.Decimal(0);
    let cashOutNaqd = new Prisma.Decimal(0);
    let cashOutKarta = new Prisma.Decimal(0);
    const chiqimCatMap = new Map<string, { categoryName: string; amount: Prisma.Decimal }>();

    // A REVERSAL only offsets cash-out if its ORIGINAL also occurred inside this
    // range. A prior-range purchase reversed/deleted inside the range unwinds
    // via a REVERSAL stamped today, but its cash left earlier — counting it as a
    // negative cash-out here would inflate the cash "Farq". Same-day rule as the
    // daily ledger, widened to the range. See docs/MOLIYA_KASSA_HISOBLASH_XATOSI.md.
    const idsInRange = new Set(expenses.map((e) => e.id));
    const expenseDayById = new Map(expenses.map((e) => [e.id, tradingDayOf(e.occurredAt)]));

    for (const e of expenses) {
      const row = expCatMap.get(e.categoryId) ?? {
        categoryId: e.categoryId,
        categoryName: e.category.name,
        cashGross: new Prisma.Decimal(0),
        operating: new Prisma.Decimal(0),
      };

      // Cash drawer side (net amount that left or returned via this expense row)
      let cashDelta = new Prisma.Decimal(0);
      if (e.status === ExpenseStatus.ACTIVE || e.status === ExpenseStatus.REVERSED) {
        cashDelta = e.amount;
      } else if (e.status === ExpenseStatus.REVERSAL) {
        const originalInRange = !!e.reversedExpenseId && idsInRange.has(e.reversedExpenseId);
        cashDelta = originalInRange ? e.amount.neg() : new Prisma.Decimal(0);
      }
      row.cashGross = row.cashGross.plus(cashDelta);
      cashOutTotal = cashOutTotal.plus(cashDelta);
      // The Naqd/Karta split that feeds `money` follows the days' rule (same TRADING
      // day, as monthly), so one word is one number over a range (money rules D17).
      // `cashDelta` above stays as it was for cash.farq / cashOut.
      let moneyDelta = cashDelta;
      if (e.status === ExpenseStatus.REVERSAL) {
        const originalDay = e.reversedExpenseId ? expenseDayById.get(e.reversedExpenseId) : undefined;
        moneyDelta = reversalOffsetsCashOut(originalDay, tradingDayOf(e.occurredAt)) ? e.amount.neg() : new Prisma.Decimal(0);
      }
      // The Chiqim bullets under `money`: the same moneyDelta, per category (D17).
      const chiqimRow = chiqimCatMap.get(e.categoryId) ?? { categoryName: e.category.name, amount: new Prisma.Decimal(0) };
      chiqimRow.amount = chiqimRow.amount.plus(moneyDelta);
      chiqimCatMap.set(e.categoryId, chiqimRow);
      if (e.paymentMethod === ExpensePaymentMethod.CARD) cashOutKarta = cashOutKarta.plus(moneyDelta);
      else cashOutNaqd = cashOutNaqd.plus(moneyDelta);

      // Xarajat side: the one rule every surface uses (lib/expense-contribution).
      // A Keldi purchase is tan narx when the dish sells, never Xarajat; a
      // write-off's loss is added below, on its write-off day (D14).
      if (countsAsXarajat(e.categoryId)) {
        const { operating } = expenseContribution(
          {
            status: e.status,
            amount: e.amount,
            repayable: e.repayable,
            writtenOffAt: e.writtenOffAt,
            returns: e.returns,
            original: e.reversedExpense ?? null,
          },
          tradingDayRangeAt(e.occurredAt).end,
        );
        row.operating = row.operating.plus(operating);
        operatingTotalAll = operatingTotalAll.plus(operating);
      }

      expCatMap.set(e.categoryId, row);
    }

    // Waiter payouts of the range: naqd cash out (D16), never Xarajat. Their sum is the net of the
    // positive payouts and the cash taken back; it adds to cash-out and to the naqd part of `money`.
    const waiterPayouts = payouts.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
    cashOutTotal = cashOutTotal.plus(waiterPayouts);
    cashOutNaqd = cashOutNaqd.plus(waiterPayouts);

    const expensesByCategoryCash = Array.from(expCatMap.values())
      .filter((r) => !r.cashGross.isZero())
      .map((r) => ({
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        amount: r.cashGross.toFixed(0),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount));

    // P&L view: exclude ingredient-purchase category from "operating", since
    // those land as COGS when the dish is sold (avoids double-count).
    const expensesByCategoryPnl = Array.from(expCatMap.values())
      .filter((r) => countsAsXarajat(r.categoryId) && !r.operating.isZero())
      .map((r) => ({
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        amount: r.operating.toFixed(0),
      }))
      .sort((a, b) => Number(b.amount) - Number(a.amount));

    // The Chiqim breakdown that adds up to `money.chiqim.jami` (same rule as the split above).
    const chiqimByCategory = Array.from(chiqimCatMap.values())
      .filter((r) => !r.amount.isZero())
      .map((r) => ({ categoryName: r.categoryName, amount: r.amount.toFixed(0) }))
      .sort((a, b) => Number(b.amount) - Number(a.amount));

    const writeOffLoss = losses.reduce((sum, loss) => sum.plus(loss.amount), new Prisma.Decimal(0));
    if (!writeOffLoss.isZero()) {
      expensesByCategoryPnl.push({
        categoryId: 'write-offs',
        categoryName: 'Hisobdan chiqarilganlar',
        amount: writeOffLoss.toFixed(0),
      });
      expensesByCategoryPnl.sort((a, b) => Number(b.amount) - Number(a.amount));
    }
    const operatingForPnl = operatingTotalAll.plus(writeOffLoss);

    // ─── Identity sums ───────────────────────────────────────────────────
    // Sotuv is the bills' subtotal less their discount (the snapshots), exactly as the day ledger
    // and the month take it: a dish's kind edited later moves no past figure. The category table
    // above keeps the dish's current kind (it is a table of dishes); its total is not Sotuv.
    // P&L profit = Sotuv − Tan narx (every sold line's snapshot) − operating (ingredient excluded).
    const netFoodRevenue = billsGross.minus(rangeDiscount);
    const pnlProfit = netFoodRevenue.minus(billsCogs).minus(operatingForPnl);

    // Cash basis:
    //   totalIn  = cash sales + card sales + debt collections + expense returns
    //   totalOut = sum of all expense cash deltas (includes ingredient purchases)
    //   farq     = totalIn − totalOut
    const cashTotalIn = salesCash.plus(salesCard).plus(debtRepaidTotal).plus(expenseReturns);
    const cashFarq = cashTotalIn.minus(cashOutTotal);

    return {
      from: tradingDayOf(from),
      to: tradingDayOf(input.to),

      // Incomes — both views share these (revenue recognition is the same)
      incomes: {
        byMenuCategory: incomesByMenuCategory.map((r) => ({
          categoryId: r.categoryId,
          categoryName: r.categoryName,
          qty: r.qty,
          revenue: r.revenue.toFixed(0),
          cogs: r.cogs.toFixed(0),
          profit: r.revenue.minus(r.cogs).toFixed(0),
        })),
        // Jami of the category table: its Tan narx is the range's one Tan narx (money.tanNarx), its
        // Ustama Ovqat jami less it; the rows' rounding gap is its own Yaxlitlash farqi row (`rounding`).
        // Ovqat jami here is the table's (dishes by their current kind), labelled Ovqat jami, never Sotuv.
        totals: {
          qty: foodQty,
          ...tanNarxTableTotals(
            incomesByMenuCategory.map((r) => ({ revenue: r.revenue.toFixed(0), cogs: r.cogs.toFixed(0), profit: r.revenue.minus(r.cogs).toFixed(0) })),
            cogsForProfit(netFoodRevenue.toFixed(0), operatingForPnl.toFixed(0), pnlProfit.toFixed(0)),
          ),
        },
        // Non-sales inflows (only relevant to cash basis but useful for both)
        other: {
          debtRepaid: debtRepaidTotal.toFixed(0),
          expenseReturns: expenseReturns.toFixed(0),
        },
        // For the cash-basis view: breakdown of sales by payment method
        salesByPaymentMethod: {
          cash: salesCash.toFixed(0),
          card: salesCard.toFixed(0),
          debt: salesDebt.toFixed(0),
        },
      },

      // P&L (accrual) — sof foyda. `revenue` is NET food (gross − discount) to
      // match daily/monthly; `grossRevenue` + `discount` are surfaced so the UI
      // can show the "− Chegirma" line.
      pnl: {
        expensesByCategory: expensesByCategoryPnl,
        revenue: netFoodRevenue.toFixed(0),
        grossRevenue: billsGross.toFixed(0),
        discount: rangeDiscount.toFixed(0),
        cogs: billsCogs.toFixed(0),
        writeOffLoss: writeOffLoss.toFixed(0),
        operatingExpense: operatingForPnl.toFixed(0),
        profit: pnlProfit.toFixed(0),
      },

      // The period in the day's words (money rules D17), built by the same dayMoney.
      money: dayMoney({
        netSales: netFoodRevenue.toFixed(0),
        serviceCharge: serviceCharge.toFixed(0),
        // Tan narx as the term that makes Foyda equal pnl.profit (the cost can end in .5).
        cogs: cogsForProfit(netFoodRevenue.toFixed(0), operatingForPnl.toFixed(0), pnlProfit.toFixed(0)),
        operatingExpense: operatingForPnl.toFixed(0),
        orderCash: salesCash.toFixed(0),
        orderCard: salesCard.toFixed(0),
        debtRepaidCash: debtRepaidCash.toFixed(0),
        debtRepaidCard: debtRepaidCard.toFixed(0),
        expenseReturns: expenseReturns.toFixed(0),
        cashOutNaqd: cashOutNaqd.toFixed(0),
        cashOutKarta: cashOutKarta.toFixed(0),
      }),
      // What waiters were paid in the range; a row of the Chiqim breakdown (D16).
      waiterPayouts: waiterPayouts.toFixed(0),

      // The Chiqim line's breakdown, on the same rule as `money.chiqim` (sums to chiqim.jami).
      chiqimByCategory,

      // Cash basis — haqiqiy pul harakati
      cash: {
        expensesByCategory: expensesByCategoryCash,
        salesInflow: salesCash.plus(salesCard).toFixed(0),
        debtRepaid: debtRepaidTotal.toFixed(0),
        expenseReturns: expenseReturns.toFixed(0),
        totalIn: cashTotalIn.toFixed(0),
        totalOut: cashOutTotal.toFixed(0),
        farq: cashFarq.toFixed(0),
      },
    };
  },

  /**
   * Unified daily ledger — single source of truth for daily numbers (PRD 13).
   *
   * Takes a Tashkent calendar day key ("YYYY-MM-DD") and returns one DTO
   * that all surfaces (owner Z-report, admin daily finance, Telegram daily
   * summary) project from. The legacy `daily()` / `dailyForAdmin()` /
   * Telegram formatter rewire onto this in T8 / T9.
   *
   * Canonical P&L:
   *   revenue          = sales.netSales              (gross − discount)
   *   cogs             = Σ OrderLine.cogsSnapshot    (FIFO peel + untracked-unit)
   *   operatingExpense = Xarajat: every expense row through
   *                      lib/expense-contribution (a Keldi purchase is tan narx,
   *                      never Xarajat; an avans is a receivable until written
   *                      off) plus the losses written off ON this day (D14)
   *   profit           = revenue − cogs − operatingExpense
   * `money` is the day in the vocabulary of money rules §3.9 — read it, don't recompute it.
   */
  async dailyLedger(localDay: string) {
    const { start, end } = tradingDayRange(localDay);
    return this.ledgerForRange(start, end, localDay);
  },

  /**
   * The day ledger over any half-open window [start, end). A cash count
   * (DayClose) is a moment, not a day: its Kutilgan sums the window from the
   * previous count to this one. Nothing below depends on the window being a
   * day; the cash-out rule's "same day" is "same window".
   */
  async ledgerForRange(start: Date, end: Date, label: string) {
    const dayStart = start;
    const dayEnd = end;
    const prisma = getPrisma();

    // ─── Single parallel fetch of every event source we need ────────────
    const [
      closedOrders,
      canceledOrders,
      closedLines,
      repayments,
      expenseReturnsAgg,
      expenseSummary,
      operatingExpenseSummary,
      moneyRestocks,
      debtsOpenedAgg,
      debtRepaidAgg,
      outstandingAsOfEod,
      losses,
      payouts,
    ] = await Promise.all([
      prisma.order.findMany({
        where: { status: OrderStatus.CLOSED, closedAt: { gte: dayStart, lt: dayEnd } },
        include: reportOrderInclude,
        orderBy: { closedAt: 'asc' },
      }),
      prisma.order.findMany({
        where: { status: OrderStatus.CANCELED, canceledAt: { gte: dayStart, lt: dayEnd }, AND: [NOT_AUTO_CANCELED] },
        include: reportOrderInclude,
        orderBy: { canceledAt: 'asc' },
      }),
      prisma.orderLine.findMany({
        where: {
          isCanceled: false,
          order: { status: OrderStatus.CLOSED, closedAt: { gte: dayStart, lt: dayEnd } },
        },
        include: {
          menuItem: {
            select: {
              id: true,
              name: true,
              kind: true,
              category: { select: { id: true, name: true } },
            },
          },
        },
      }),
      prisma.debtRepayment.findMany({
        where: { paidAt: { gte: dayStart, lt: dayEnd } },
        include: {
          debt: { select: { id: true, debtorName: true, orderId: true } },
          receivedBy: { select: { id: true, fullName: true } },
        },
        orderBy: { paidAt: 'asc' },
      }),
      prisma.expenseReturn.aggregate({
        where: { receivedAt: { gte: dayStart, lt: dayEnd } },
        _sum: { amount: true },
      }),
      expenseService.summaryForRange(start, end),
      expenseService.summaryForRange(start, end, {
        excludeCategoryIds: [...NOT_XARAJAT_CATEGORY_IDS],
      }),
      stockEntryRepo.aggregateMoneyForRange(dayStart, dayEnd),
      prisma.debt.aggregate({
        where: { openedAt: { gte: dayStart, lt: dayEnd } },
        _count: true,
        _sum: { originalAmount: true },
      }),
      prisma.debtRepayment.aggregate({
        where: { paidAt: { gte: dayStart, lt: dayEnd } },
        _sum: { amount: true },
      }),
      debtRepo.sumOutstandingBefore(end),
      writeOffService.lossesForRange(dayStart, dayEnd),
      waiterPayService.payoutsForRange(dayStart, dayEnd),
    ]);

    // ─── Sales register ────────────────────────────────────────────────
    let gross = new Prisma.Decimal(0);
    let discount = new Prisma.Decimal(0);
    let serviceCharge = new Prisma.Decimal(0);
    let orderCash = new Prisma.Decimal(0);
    let orderCard = new Prisma.Decimal(0);
    let debtSales = new Prisma.Decimal(0);

    type WaiterRow = {
      waiterId: string;
      waiterName: string;
      orders: number;
      revenue: Prisma.Decimal;
      serviceEarned: Prisma.Decimal;
    };
    const perWaiterMap = new Map<string, WaiterRow>();

    for (const order of closedOrders) {
      gross = gross.plus(dec(order.subtotalSnapshot));
      discount = discount.plus(dec(order.discountAmountSnapshot));
      serviceCharge = serviceCharge.plus(dec(order.serviceChargeSnapshot));
      for (const payment of order.payments) {
        if (payment.method === PaymentMethod.CASH) orderCash = orderCash.plus(payment.amount);
        else if (payment.method === PaymentMethod.CARD) orderCard = orderCard.plus(payment.amount);
        else if (payment.method === PaymentMethod.DEBT) debtSales = debtSales.plus(payment.amount);
      }

      const row = perWaiterMap.get(order.waiterId) ?? {
        waiterId: order.waiterId,
        waiterName: order.waiter.fullName,
        orders: 0,
        revenue: new Prisma.Decimal(0),
        serviceEarned: new Prisma.Decimal(0),
      };
      row.orders += 1;
      row.revenue = row.revenue
        .plus(dec(order.subtotalSnapshot))
        .minus(dec(order.discountAmountSnapshot));
      row.serviceEarned = row.serviceEarned.plus(dec(order.serviceChargeSnapshot));
      perWaiterMap.set(order.waiterId, row);
    }

    const netSales = gross.minus(discount);

    // ─── Cashflow register ─────────────────────────────────────────────
    let debtRepaidCash = new Prisma.Decimal(0);
    let debtRepaidCard = new Prisma.Decimal(0);
    for (const repayment of repayments) {
      if (repayment.method === PaymentMethod.CASH) {
        debtRepaidCash = debtRepaidCash.plus(repayment.amount);
      } else if (repayment.method === PaymentMethod.CARD) {
        debtRepaidCard = debtRepaidCard.plus(repayment.amount);
      }
    }
    const expenseReturnsTotal = expenseReturnsAgg._sum.amount ?? new Prisma.Decimal(0);
    // realCashIn covers ALL real cash that crossed the till today: sales,
    // historical debt repayments, AND money returned from advances/zalogs.
    // Pre-fix this excluded returns, which made owner's cashflowBasedNet
    // disagree with admin's drawer.movement (admin included returns) on any
    // day with an expense return.
    const realCashIn = orderCash
      .plus(orderCard)
      .plus(debtRepaidCash)
      .plus(debtRepaidCard)
      .plus(expenseReturnsTotal);

    // ─── Outflow / P&L ─────────────────────────────────────────────────
    const expenseGross = new Prisma.Decimal(expenseSummary.totals.gross);
    const expenseReversal = new Prisma.Decimal(expenseSummary.totals.reversal);
    const expenseNet = new Prisma.Decimal(expenseSummary.totals.net);
    // Cash that actually left the till today = gross minus ONLY same-day
    // reversals. A prior-day purchase reversed/deleted today unwinds via a
    // REVERSAL row stamped today, but its cash left on an earlier day — so it
    // must not reduce today's cash-out (that was the "+5 473 000" phantom).
    const expenseSameDayReversal = new Prisma.Decimal(expenseSummary.totals.sameDayReversal);
    // A waiter payout is cash out of the till (money rules D16): Chiqim, naqd,
    // never Xarajat — Xizmat haqi never entered Sotuv, so paying it out must not
    // leave profit either (money-model §4). Negative rows are cash taken back.
    const waiterPayouts = payouts.reduce((sum, p) => sum.plus(p.amount), new Prisma.Decimal(0));
    const cashOut = new Prisma.Decimal(expenseSummary.totals.cashOut).plus(waiterPayouts);
    const drawerMovement = realCashIn.minus(cashOut);
    const operatingExpense = new Prisma.Decimal(operatingExpenseSummary.totals.operating);
    const pendingRepayable = new Prisma.Decimal(expenseSummary.totals.pendingRepayable);
    const ingredientPurchases = moneyRestocks.total;
    // What this day lost to write-offs (money rules D14). listByDate already
    // counts them inside `operating`; split out here for the screens.
    const sumLosses = (kind: WriteOffLoss['kind']) => losses
      .filter((loss) => loss.kind === kind)
      .reduce((sum, loss) => sum.plus(loss.amount), new Prisma.Decimal(0));
    const avansWriteOffs = sumLosses('AVANS');
    const debtWriteOffs = sumLosses('NASIYA');

    let cogs = new Prisma.Decimal(0);
    type MealRow = {
      menuItemId: string;
      menuItemName: string;
      categoryId: string;
      categoryName: string;
      isService: boolean;
      qty: number;
      grossRevenue: Prisma.Decimal;
      cogs: Prisma.Decimal;
    };
    const mealByItem = new Map<string, MealRow>();
    for (const line of closedLines) {
      const lineCogs = line.cogsSnapshot ?? new Prisma.Decimal(0);
      cogs = cogs.plus(lineCogs);
      const key = line.menuItem.id;
      const row = mealByItem.get(key) ?? {
        menuItemId: line.menuItem.id,
        menuItemName: line.nameSnapshot, // historical at sale time
        categoryId: line.menuItem.category.id,
        categoryName: line.menuItem.category.name,
        isService: line.menuItem.kind === 'SERVICE',
        qty: 0,
        grossRevenue: new Prisma.Decimal(0),
        cogs: new Prisma.Decimal(0),
      };
      row.qty += line.quantity;
      // grossRevenue is the per-line snapshot — bill-level discount is NOT
      // distributed back to lines (v1 has no per-line discount). The day-
      // total `pnl.revenue` is `netSales` (= subtotal − discount), so this
      // field is labelled accordingly to avoid confusion.
      row.grossRevenue = row.grossRevenue.plus(line.unitPriceSnapshot.mul(line.quantity));
      row.cogs = row.cogs.plus(lineCogs);
      mealByItem.set(key, row);
    }
    const mealSales = Array.from(mealByItem.values())
      .sort((a, b) => Number(b.grossRevenue) - Number(a.grossRevenue));

    const profit = netSales.minus(cogs).minus(operatingExpense);

    // The day in the words every surface shows (money rules D17). Inputs are the
    // sums above, unchanged; dayMoney only groups them (Kassa = naqd Kirim -
    // naqd Chiqim) and is the one place that grouping exists.
    // The naqd and karta parts of cashOut (money rules D10). Any cash outflow the
    // ledger learns later joins one of these, so Kassa follows it.
    const cashOutNaqd = new Prisma.Decimal(expenseSummary.totals.cashOutNaqd).plus(waiterPayouts);
    const cashOutKarta = new Prisma.Decimal(expenseSummary.totals.cashOutKarta);
    const money = dayMoney({
      netSales: decStr(netSales),
      serviceCharge: decStr(serviceCharge),
      // Tan narx as the term that makes Foyda equal pnl.profit (the cost can end in .5).
      cogs: cogsForProfit(decStr(netSales), decStr(operatingExpense), decStr(profit)),
      operatingExpense: decStr(operatingExpense),
      orderCash: decStr(orderCash),
      orderCard: decStr(orderCard),
      debtRepaidCash: decStr(debtRepaidCash),
      debtRepaidCard: decStr(debtRepaidCard),
      expenseReturns: decStr(expenseReturnsTotal),
      cashOutNaqd: decStr(cashOutNaqd),
      cashOutKarta: decStr(cashOutKarta),
    });

    // ─── Line items for drill-down ─────────────────────────────────────
    const ordersTable = closedOrders.map((order) => {
      const payments = paymentBreakdown(order.payments);
      const gross = dec(order.subtotalSnapshot);
      const orderDiscount = dec(order.discountAmountSnapshot);
      return {
        orderId: order.id,
        orderNumber: shortOrderNumber(order.id),
        closedAt: order.closedAt?.toISOString() ?? null,
        tableName: order.table?.name ?? null,
        waiterName: order.waiter.fullName,
        gross: decStr(gross),
        discount: decStr(orderDiscount),
        net: decStr(gross.minus(orderDiscount)),
        service: decStr(order.serviceChargeSnapshot),
        cash: decStr(payments.cash),
        card: decStr(payments.card),
        debt: decStr(payments.debt),
        total: decStr(order.totalSnapshot),
      };
    });

    return {
      date: label,
      sales: {
        closedCount: closedOrders.length,
        canceledCount: canceledOrders.length,
        gross: decStr(gross),
        discount: decStr(discount),
        netSales: decStr(netSales),
        serviceCharge: decStr(serviceCharge),
        debtSales: decStr(debtSales),
      },
      cashflow: {
        orderCash: decStr(orderCash),
        orderCard: decStr(orderCard),
        debtRepaidCash: decStr(debtRepaidCash),
        debtRepaidCard: decStr(debtRepaidCard),
        expenseReturns: decStr(expenseReturnsTotal),
        realCashIn: decStr(realCashIn),
        // Canonical cash-out + drawer movement — the single correct numbers all
        // cash surfaces (admin drawer, owner Kassa o'zgarishi, Telegram, PDF) use.
        cashOut: decStr(cashOut),
        drawerMovement: decStr(drawerMovement),
      },
      outflow: {
        expenseGross: decStr(expenseGross),
        expenseReversal: decStr(expenseReversal),
        expenseSameDayReversal: decStr(expenseSameDayReversal),
        expenseNet: decStr(expenseNet),
        operatingExpense: decStr(operatingExpense),
        pendingRepayable: decStr(pendingRepayable),
        avansWriteOffs: decStr(avansWriteOffs),
        debtWriteOffs: decStr(debtWriteOffs),
        waiterPayouts: decStr(waiterPayouts),
        ingredientPurchases: decStr(ingredientPurchases),
        ingredientPurchasesCount: moneyRestocks.count,
      },
      pnl: {
        revenue: decStr(netSales),
        cogs: decStr(cogs),
        operatingExpense: decStr(operatingExpense),
        profit: decStr(profit),
      },
      money,
      debt: {
        openedTodayCount: debtsOpenedAgg._count,
        openedTodayAmount: decStr(debtsOpenedAgg._sum.originalAmount ?? new Prisma.Decimal(0)),
        repaidTodayAmount: decStr(debtRepaidAgg._sum.amount ?? new Prisma.Decimal(0)),
        outstandingAsOfEod: decStr(outstandingAsOfEod),
      },
      perWaiter: Array.from(perWaiterMap.values())
        .sort((a, b) => Number(b.revenue) - Number(a.revenue))
        .map((row) => ({
          waiterId: row.waiterId,
          waiterName: row.waiterName,
          orders: row.orders,
          revenue: decStr(row.revenue),
          serviceEarned: decStr(row.serviceEarned),
        })),
      incidents: {
        cancellations: canceledOrders.map((order) => ({
          orderId: order.id,
          canceledAt: order.canceledAt?.toISOString() ?? order.updatedAt.toISOString(),
          reason: order.cancelReason ?? '',
        })),
      },
      lines: {
        closedOrders: ordersTable,
        mealSales: mealSales.map((row) => ({
          menuItemId: row.menuItemId,
          menuItemName: row.menuItemName,
          categoryId: row.categoryId,
          categoryName: row.categoryName,
          isService: row.isService,
          qty: row.qty,
          grossRevenue: decStr(row.grossRevenue),
          cogs: decStr(row.cogs),
          profit: decStr(row.grossRevenue.minus(row.cogs)),
        })),
        debtRepayments: repayments.map((repayment) => ({
          id: repayment.id,
          amount: decStr(repayment.amount),
          method: repayment.method,
          debtorName: repayment.debt.debtorName,
          orderNumber: shortOrderNumber(repayment.debt.orderId),
          paidAt: repayment.paidAt.toISOString(),
          receivedByName: repayment.receivedBy.fullName,
        })),
        writeOffs: losses.map(writeOffRow),
        waiterPayouts: payouts.map((p) => ({
          id: p.id,
          waiterId: p.waiterId,
          waiterName: p.waiterName,
          amount: p.amount,
          note: p.note,
          paidAt: p.paidAt,
        })),
      },
    };
  },
};
