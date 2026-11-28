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
