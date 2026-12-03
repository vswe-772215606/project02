import { OrderStatus, PaymentMethod, Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';
import { debtRepo } from '../repositories/debt.repo';
import { menuRepo } from '../repositories/menu.repo';
import { expenseRepo } from '../repositories/expense.repo';
import { stockEntryRepo } from '../repositories/stockEntry.repo';
import { expenseService } from './expense.service';
import { reportsService } from './reports.service';
import { tradingDayOf, tradingDayRangeAt } from '../lib/time';
import { tanNarxTableTotals } from '../lib/report-row-totals';
import { NOT_XARAJAT_CATEGORY_IDS } from '../lib/expense-kind';

// Ingredient-purchase expenses live in this seeded category; they're shown in
// the Xaridlar block, NOT counted as operating expenses — otherwise daily P&L
// would double-count (purchase cash → "chiqim", then COGS when sold = same money twice).
const INGREDIENT_EXPENSE_CATEGORY_ID = 'seed-cat-ingredients';

const MS_PER_DAY = 86_400_000;

function decStr(value: Prisma.Decimal | null | undefined): string {
  return (value ?? new Prisma.Decimal(0)).toFixed(0);
}

/**
 * Admin-facing daily money flow: what came in, what went out, the drawer's
 * Kassa, debt outstanding. ADMIN sees Foyda, tan narx and per-dish Ustama too
 * (money rules D18). `drawer.movement` is Kassa, the drawer's cash alone (D9);
 * card money is `money.kirim.karta`.
 */
export const financeService = {
  /**
   * Admin daily finance. Now a thin projection over `reportsService.dailyLedger`
   * plus admin-only detail lists (per-purchase, per-expense, per-closed-order
   * drill-down, and lifetime outstanding-debt). The canonical numbers — sales,
   * cashflow, outflow, P&L — come from one place; the legacy shape below is
   * preserved so FinancePage keeps working until T10 switches to `ledger.*`.
   */
  async dailyForAdmin(date: Date) {
    const dayKey = tradingDayOf(date);
    const { start: dayStart, end: dayEnd } = tradingDayRangeAt(date);
    const prisma = getPrisma();

    // Canonical numbers — single source of truth.
    const ledger = await reportsService.dailyLedger(dayKey);

    // Admin-only extras: per-row drill-downs the canonical DTO doesn't expose,
    // plus expense item details and lifetime outstanding debts.
    const [
      purchases,
      expenseSummary,
      operatingExpenseSummary,
      closedOrderRows,
      outstandingDebtsAsOfDay,
    ] = await Promise.all([
      stockEntryRepo.listMoneyForRange(dayStart, dayEnd),
      expenseService.listByDate(date),
      // The Xarajat rows: neither Mahsulot xaridi nor Egasi oldi is one (lib/expense-kind).
      expenseService.listByDate(date, {
        excludeCategoryIds: [...NOT_XARAJAT_CATEGORY_IDS],
      }),
      prisma.order.findMany({
        where: { status: OrderStatus.CLOSED, closedAt: { gte: dayStart, lt: dayEnd } },
        select: {
          id: true,
          closedAt: true,
          totalSnapshot: true,
          waiter: { select: { fullName: true } },
          table: { select: { name: true } },
        },
        orderBy: [{ closedAt: 'asc' }],
      }),
      // Outstanding-as-of-EOD for the *selected* day, not the current lifetime.
      // Pre-fix this used sumOutstanding() (current snapshot), so admin viewing
      // a past day saw "today's" outstanding instead of "that day's" — and
      // it disagreed with owner's number.
      debtRepo.sumOutstandingAsOf(date),
    ]);

    // Numbers below come from the ledger; expense detail comes from the local
    // listByDate calls (their items array is admin-only and not in canonical).
    const netSales = new Prisma.Decimal(ledger.sales.netSales);
    const serviceCharge = new Prisma.Decimal(ledger.sales.serviceCharge);
    // The dish table's totals are food only (issue 10). The Xizmat haqi row
    // stays in the table itself, but it is the waiter's pay, not a dish sold:
    // the "Sotuv" / portions totals must agree with the Brutto savdo tile,
    // which billingService keeps free of SERVICE lines.
    const foodRows = ledger.lines.mealSales.filter((row) => !row.isService);
    const mealsQty = foodRows.reduce((count, row) => count + row.qty, 0);

    // Every money figure below comes from the ledger's words, not re-added here.
    const money = ledger.money;
    const serviceMeals = ledger.lines.mealSales.filter((row) => row.isService);
    const serviceLine = {
      qty: serviceMeals.reduce((count, row) => count + row.qty, 0),
      amount: decStr(serviceMeals.reduce((sum, row) => sum.plus(row.grossRevenue), new Prisma.Decimal(0))),
    };

    // A to-do, not a figure: dishes with no tan narx right now, whatever day is shown.
    const missingCostCount = await menuRepo.countFoodMissingCost();

    return {
      date: ledger.date,
      missingCostCount,
      sales: {
        closedOrders: ledger.sales.closedCount,
        grossSales: ledger.sales.gross,
        discounts: ledger.sales.discount,
        netFood: ledger.sales.netSales,
        serviceCharge: ledger.sales.serviceCharge,
        billedTotal: decStr(netSales.plus(serviceCharge)),
      },
      cashflow: {
        cashIn: ledger.cashflow.orderCash,
        cardIn: ledger.cashflow.orderCard,
        debtOpened: ledger.sales.debtSales,
        debtRepaidCash: ledger.cashflow.debtRepaidCash,
        debtRepaidCard: ledger.cashflow.debtRepaidCard,
        expenseReturns: ledger.cashflow.expenseReturns,
        totalIn: money.kirim.jami,
      },
      outflow: {
        purchasesTotal: ledger.outflow.ingredientPurchases,
        purchasesCount: ledger.outflow.ingredientPurchasesCount,
        expensesGross: ledger.outflow.expenseGross,
        expensesReversal: ledger.outflow.expenseReversal,
        // Same-day reversals only — what genuinely offsets today's cash-out.
        expensesSameDayReversal: ledger.outflow.expenseSameDayReversal,
        expensesNet: ledger.outflow.expenseNet,
        operatingExpense: ledger.outflow.operatingExpense,
        pendingRepayable: ledger.outflow.pendingRepayable,
        // Cash that actually left the till today (drives "Jami ketgan" + drawer).
        cashOut: ledger.cashflow.cashOut,
        // The two parts of naqd Chiqim, from the loop that builds its Naqd/Karta split (they add up to money.chiqim.naqd).
        cashOutNaqdIngredient: expenseSummary.totals.cashOutNaqdIngredient,
        cashOutNaqdOther: expenseSummary.totals.cashOutNaqdOther,
        // Egasi oldi, naqd: its own row. Ingredient + owner + other + waiter payouts = naqd Chiqim.
        cashOutNaqdOwner: expenseSummary.totals.cashOutNaqdOwner,
        totalOut: money.chiqim.jami,
        // What the day gave up on: avans and nasiya written off today. Both are
        // losses in the P&L (inside operatingExpense), never cash out.
        avansWriteOffs: ledger.outflow.avansWriteOffs,
        debtWriteOffs: ledger.outflow.debtWriteOffs,
      },
      drawer: {
        movement: money.kassa,
        outstandingDebts: decStr(outstandingDebtsAsOfDay),
      },
      // Lists for drill-down
      purchases: purchases.map((p) => ({
        id: p.id,
        occurredAt: p.occurredAt.toISOString(),
        ingredientName: p.menuItem.name,
        quantityBuyUnit: String(p.qty),
        buyUnit: 'dona',
        totalCostUzs: decStr(p.paidUzs),
        supplierNote: p.note,
      })),
      expensesItems: expenseSummary.items.map((e) => ({
        id: e.id,
        occurredAt: e.occurredAt,
        reason: e.reason,
        amount: e.amount,
        categoryName: e.categoryName,
        repayable: e.repayable,
        repayStatus: e.repayStatus,
        purchaseId: e.purchaseId,
        status: e.status,
        paymentMethod: e.paymentMethod,
      })),
      // Every Mahsulot xaridi of the day, Keldi payments and form entries alike: the ingredient-category rows
      // of the one list that builds Chiqim. `counted` is each row's share of the total (a cross-day undo is 0),
      // `total` the category's amount from listByDate (same-day undo netted), `naqd`/`karta` its two parts.
      foodPurchases: {
        items: expenseSummary.items
          .filter((e) => e.categoryId === INGREDIENT_EXPENSE_CATEGORY_ID)
          .map((e) => ({
            id: e.id,
            occurredAt: e.occurredAt,
            reason: e.reason,
            amount: e.amount,
            counted: expenseSummary.rowCounted[e.id] ?? '0',
            status: e.status,
            paymentMethod: e.paymentMethod,
            reversedExpenseId: e.reversedExpenseId,
          })),
        total: expenseSummary.byCategory.find((c) => c.categoryId === INGREDIENT_EXPENSE_CATEGORY_ID)?.amount ?? '0',
        naqd: expenseSummary.totals.cashOutNaqdIngredient,
        karta: expenseSummary.totals.cashOutKartaIngredient,
      },
      closedOrders: closedOrderRows.map((o) => ({
        id: o.id,
        closedAt: o.closedAt?.toISOString() ?? null,
        waiterName: o.waiter.fullName,
        tableName: o.table?.name ?? null,
        billedTotal: decStr(o.totalSnapshot),
      })),

      // ─── P&L view (sotuv − COGS − operatsion chiqim = sof foyda) ───
      // Per-dish revenue here is per-line snapshot (gross of any bill-level
      // discount, since v1 has no per-line discount allocation). Field is
      // named `revenue` for back-compat with FinancePage; canonical DTO
      // calls the same value `grossRevenue` to flag this.
      mealSales: foodRows.map((r) => ({
        menuItemId: r.menuItemId,
        menuItemName: r.menuItemName,
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        isService: r.isService,
        qty: r.qty,
        revenue: r.grossRevenue,
        cogs: r.cogs,
        profit: r.profit,
      })),
      // Category subtotals: rebuild from ledger.mealSales — categoryId+name
      // are stable across closed orders.
      mealSalesByCategory: (() => {
        type Row = {
          categoryId: string;
          categoryName: string;
          qty: number;
          revenue: Prisma.Decimal;
          cogs: Prisma.Decimal;
        };
        const map = new Map<string, Row>();
        for (const meal of foodRows) {
          const existing = map.get(meal.categoryId) ?? {
            categoryId: meal.categoryId,
            categoryName: meal.categoryName,
            qty: 0,
            revenue: new Prisma.Decimal(0),
            cogs: new Prisma.Decimal(0),
          };
          existing.qty += meal.qty;
          existing.revenue = existing.revenue.plus(new Prisma.Decimal(meal.grossRevenue));
          existing.cogs = existing.cogs.plus(new Prisma.Decimal(meal.cogs));
          map.set(meal.categoryId, existing);
        }
        return Array.from(map.values())
          .sort((a, b) => Number(b.revenue) - Number(a.revenue))
          .map((c) => ({
            categoryId: c.categoryId,
            categoryName: c.categoryName,
            qty: c.qty,
            revenue: decStr(c.revenue),
            cogs: decStr(c.cogs),
            profit: decStr(c.revenue.minus(c.cogs)),
          }));
      })(),
      // Jami's Tan narx is the day's one Tan narx (money.tanNarx); a rounding gap between it and the
      // dish rows is its own Yaxlitlash farqi row (`rounding`, null when 0).
      mealSalesTotal: {
        qty: mealsQty,
        ...tanNarxTableTotals(
          foodRows.map((r) => ({ revenue: r.grossRevenue, cogs: r.cogs, profit: r.profit })),
          money.tanNarx,
        ),
      },

      // Chiqimlar (operating only — ingredient purchases excluded; see Xaridlar block)
      operatingExpenses: operatingExpenseSummary.items.map((e) => ({
        id: e.id,
        occurredAt: e.occurredAt,
        reason: e.reason,
        amount: e.amount,
        categoryName: e.categoryName,
        repayable: e.repayable,
        repayStatus: e.repayStatus,
        status: e.status,
        paymentMethod: e.paymentMethod,
        reversedExpenseId: e.reversedExpenseId,
        // What this row contributes to Xarajat and whether it belongs to an avans (expense.service rule).
        operating: operatingExpenseSummary.rowContributions[e.id]?.operating ?? '0',
        isAvans: operatingExpenseSummary.rowContributions[e.id]?.isAvans ?? false,
        // An avans row's share of the Avans block (null for any other row).
        counted: operatingExpenseSummary.rowAvansCounted[e.id] ?? null,
        // What the row is (expense.service, same pass): ACTIVE | CANCELLED_SAME_DAY | UNDONE_LATER | EARLIER_DAY_UNDO, and
        // whether it is folded into its original (the undo row of a row given the same day).
        kind: operatingExpenseSummary.rowKinds[e.id]?.kind ?? 'ACTIVE',
        folded: operatingExpenseSummary.rowKinds[e.id]?.folded ?? false,
      })),
      // The Avans block's total, from the same pass that decided each row's `counted` (expense.service).
      avansTotal: operatingExpenseSummary.totals.avans,
      operatingExpensesTotal: {
        count: operatingExpenseSummary.items.length,
        gross: operatingExpenseSummary.totals.gross,
        operating: operatingExpenseSummary.totals.operating,
      },
      // The day's write-offs (nasiya and avans), one row each, for the
      // Chiqimlar card to list beside the expenses they sit with in the P&L.
      writeOffs: ledger.lines.writeOffs,

      // Xaridlar bloki — ingredient-purchase outflow. Informational, not in P&L outflow.
      ingredientPurchases: purchases.map((p) => ({
        id: p.id,
        occurredAt: p.occurredAt.toISOString(),
        ingredientName: p.menuItem.name,
        quantityBuyUnit: String(p.qty),
        buyUnit: 'dona',
        totalCostUzs: decStr(p.paidUzs),
        supplierNote: p.note,
      })),
      ingredientPurchasesTotal: {
        count: ledger.outflow.ingredientPurchasesCount,
        amount: ledger.outflow.ingredientPurchases,
      },

      // Nasiya bloki — bugun ochilgan + bugun olingan + lifetime qoldiq
      debtToday: {
        openedCount: ledger.debt.openedTodayCount,
        openedAmount: ledger.debt.openedTodayAmount,
        // collectedCount isn't in canonical DTO; lines.debtRepayments has it
        collectedCount: ledger.lines.debtRepayments.length,
        collectedAmount: ledger.debt.repaidTodayAmount,
        lifetimeOutstanding: decStr(outstandingDebtsAsOfDay),
      },

      // Daily P&L summary — canonical numbers.
      pnl: {
        revenue: ledger.pnl.revenue,
        cogs: ledger.pnl.cogs,
        operatingExpense: ledger.pnl.operatingExpense,
        profit: ledger.pnl.profit,
      },

      money,
      serviceLine,

      // Canonical DTO for renderers ready to switch (T10).
      ledger,
    };
  },

  /**
   * Per-waiter service-charge breakdown over an arbitrary date range,
   * calendar-style. Rows = waiters, columns = each day in [from, to].
   * Sourced from each CLOSED order's `serviceChargeSnapshot`, which is
   * the sum of all SERVICE-kind menu-item lines on that order at
   * close-time (see billing.service.ts:65). Used by the Salaries page.
   *
   * Day cells are keyed by local YYYY-MM-DD of `closedAt`, so the
   * grouping respects the staff's local day boundary rather than UTC.
   */
  async serviceChargeMatrix(input: { from: Date; to: Date }) {
    // Controller passes Tashkent-anchored day-start instants for from/to.
    // We need a Tashkent-day-aligned half-open window for the query and
    // one slot per Tashkent calendar day for the column list.
    const from = input.from;
    const end = tradingDayRangeAt(input.to).end;

    // Build the column list — one slot per Tashkent day in the range.
    const dayKeys: string[] = [];
    const dayLabels: Array<{
      key: string;
      day: number;
      month: number;
      weekday: number;
      isMonthStart: boolean;
    }> = [];
    for (let cursor = from; cursor < end; cursor = new Date(cursor.getTime() + MS_PER_DAY)) {
      const key = tradingDayOf(cursor);
      const [yyyy, mm, dd] = key.split('-');
      // Tashkent and any other TZ share the same calendar-day weekday, so
      // we can read weekday by parsing the key in UTC frame.
      const weekday = new Date(`${key}T00:00:00Z`).getUTCDay();
      dayKeys.push(key);
      dayLabels.push({
        key,
        day: parseInt(dd!, 10),
        month: parseInt(mm!, 10),
        weekday,
        isMonthStart: dd === '01',
      });
    }
    const days = dayKeys.length;
    const dayIndexByKey = new Map(dayKeys.map((k, i) => [k, i] as const));

    const closedOrders = await getPrisma().order.findMany({
      where: {
        status: OrderStatus.CLOSED,
        closedAt: { gte: from, lt: end },
      },
      select: {
        waiterId: true,
        closedAt: true,
        serviceChargeSnapshot: true,
        waiter: { select: { id: true, fullName: true } },
      },
    });

    type Row = {
      waiterId: string;
      waiterName: string;
      daily: Prisma.Decimal[];
      total: Prisma.Decimal;
      orderCount: number;
    };
    const waiterMap = new Map<string, Row>();
    const dayTotals: Prisma.Decimal[] = Array.from(
      { length: days },
      () => new Prisma.Decimal(0),
    );
    let grand = new Prisma.Decimal(0);

    for (const order of closedOrders) {
      if (!order.closedAt) continue;
      // Bucket by Tashkent calendar day of closedAt, not server-local.
      const dayIdx = dayIndexByKey.get(tradingDayOf(order.closedAt));
      if (dayIdx === undefined) continue;

      const amount = order.serviceChargeSnapshot ?? new Prisma.Decimal(0);
      let row = waiterMap.get(order.waiterId);
      if (!row) {
        row = {
          waiterId: order.waiterId,
          waiterName: order.waiter.fullName,
          daily: Array.from({ length: days }, () => new Prisma.Decimal(0)),
          total: new Prisma.Decimal(0),
          orderCount: 0,
        };
        waiterMap.set(order.waiterId, row);
      }
      const slot = row.daily[dayIdx] ?? new Prisma.Decimal(0);
      row.daily[dayIdx] = slot.plus(amount);
      row.total = row.total.plus(amount);
      row.orderCount += 1;
      const totalSlot = dayTotals[dayIdx] ?? new Prisma.Decimal(0);
      dayTotals[dayIdx] = totalSlot.plus(amount);
      grand = grand.plus(amount);
    }

    const waiters = Array.from(waiterMap.values())
      .sort((a, b) => Number(b.total) - Number(a.total))
      .map((row) => ({
        waiterId: row.waiterId,
        waiterName: row.waiterName,
        daily: row.daily.map((d) => d.toFixed(0)),
        total: row.total.toFixed(0),
        orderCount: row.orderCount,
      }));

    return {
      from: dayKeys[0] ?? '',
      to: dayKeys[dayKeys.length - 1] ?? '',
      days,
      dayLabels,
      waiters,
      dayTotals: dayTotals.map((d) => d.toFixed(0)),
      grandTotal: grand.toFixed(0),
    };
  },
};
