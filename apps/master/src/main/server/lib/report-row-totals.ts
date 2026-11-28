import { Prisma } from '@prisma/client';

type WaiterRow = { orders: number; revenue: string; serviceEarned: string };
type MealRow = { qtyOrdered: number; ordersCount: number; grossSales: string };

const dec = (values: string[]) =>
  values.reduce((total, value) => total.plus(value || '0'), new Prisma.Decimal(0)).toFixed(0);

/**
 * The footer figures of "Ofitsiantlar bo'yicha", summed here once from the
 * same rows the screen shows, so no screen adds money itself. Money strings out.
 */
export function perWaiterTotals(rows: WaiterRow[]) {
  return {
    orders: rows.reduce((s, r) => s + r.orders, 0),
    revenue: dec(rows.map((r) => r.revenue)),
    serviceEarned: dec(rows.map((r) => r.serviceEarned)),
  };
}

/** The footer figures of "Taomlar bo'yicha sotuv", from the same rows. */
export function mealSalesTotals(rows: MealRow[]) {
  return {
    qty: rows.reduce((s, r) => s + r.qtyOrdered, 0),
    ordersCount: rows.reduce((s, r) => s + r.ordersCount, 0),
    gross: dec(rows.map((r) => r.grossSales)),
  };
}

type TanNarxRow = { revenue: string; cogs: string; profit: string };

/**
 * The Jami row of a dish (or category) table with Ovqat jami / Tan narx / Ustama columns. Its Tan
 * narx is the day's (or range's) one Tan narx, `money.tanNarx`, and its Ustama is Ovqat jami less
 * it. Each row rounded its own cost, so the rows can sit a so'm or two off that Jami: the difference
 * is sent as `rounding` (a "Yaxlitlash farqi" row, rows + it = Jami in each column), null when 0.
 */
export function tanNarxTableTotals(rows: TanNarxRow[], tanNarx: string) {
  const revenue = new Prisma.Decimal(dec(rows.map((r) => r.revenue)));
  const cogs = new Prisma.Decimal(tanNarx);
  const profit = revenue.minus(cogs);
  const gapCogs = cogs.minus(dec(rows.map((r) => r.cogs)));
  const gapProfit = profit.minus(dec(rows.map((r) => r.profit)));
  return {
    revenue: revenue.toFixed(0),
    cogs: cogs.toFixed(0),
    profit: profit.toFixed(0),
    rounding: gapCogs.isZero() && gapProfit.isZero() ? null : { cogs: gapCogs.toFixed(0), profit: gapProfit.toFixed(0) },
  };
}

/**
 * Each waiter's average bill (O'rt. chek in the PDF): Sotuv over his closed bills, whole so'm, rounded
 * half up, exact decimal arithmetic. 0 for a waiter with no bill. Keyed by waiterId.
 */
export function averageBills(rows: Array<{ waiterId: string; orders: number; revenue: string }>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const r of rows) {
    out[r.waiterId] = r.orders > 0
      ? new Prisma.Decimal(r.revenue || '0').div(r.orders).toDecimalPlaces(0, Prisma.Decimal.ROUND_HALF_UP).toFixed(0)
      : '0';
  }
  return out;
}
