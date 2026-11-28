import { Prisma } from '@prisma/client';

export type WaiterPayInput = {
  waiters: Array<{ id: string; fullName: string; isActive: boolean }>;
  /** waiterId → Σ serviceChargeSnapshot of the month's closed orders. */
  monthEarned: Map<string, Prisma.Decimal>;
  /** waiterId → Σ payouts of the month. */
  monthPaid: Map<string, Prisma.Decimal>;
  monthOrders: Map<string, number>;
  /** waiterId → Σ serviceChargeSnapshot since waiter_pay_since. */
  earnedSince: Map<string, Prisma.Decimal>;
  /** waiterId → Σ payouts with paidAt >= the same start earnedSince counts from. */
  paidSince: Map<string, Prisma.Decimal>;
};

export type WaiterPayRow = {
  waiterId: string;
  waiterName: string;
  isActive: boolean;
  orderCount: number;
  earned: Prisma.Decimal;
  paid: Prisma.Decimal;
  owed: Prisma.Decimal;
};

const zero = () => new Prisma.Decimal(0);

/**
 * Each waiter's Ishlagan and Berilgan for the month and Qoldiq (money rules
 * D25): owed = earned since waiter_pay_since − payouts paid since the same instant. A waiter is listed
 * when active, or when any of owed, month earned, month paid or month orders is
 * non-zero. Owed descending, then name; owed may be negative (an avans).
 */
export function waiterPayRows(input: WaiterPayInput): {
  rows: WaiterPayRow[];
  totals: { orderCount: number; earned: Prisma.Decimal; paid: Prisma.Decimal; owed: Prisma.Decimal };
} {
  const rows: WaiterPayRow[] = [];
  for (const waiter of input.waiters) {
    const earned = input.monthEarned.get(waiter.id) ?? zero();
    const paid = input.monthPaid.get(waiter.id) ?? zero();
    const orderCount = input.monthOrders.get(waiter.id) ?? 0;
    const owed = (input.earnedSince.get(waiter.id) ?? zero()).minus(input.paidSince.get(waiter.id) ?? zero());
    const listed = waiter.isActive || !owed.isZero() || !earned.isZero() || !paid.isZero() || orderCount !== 0;
    if (!listed) continue;
    rows.push({ waiterId: waiter.id, waiterName: waiter.fullName, isActive: waiter.isActive, orderCount, earned, paid, owed });
  }
  rows.sort((a, b) => b.owed.comparedTo(a.owed) || a.waiterName.localeCompare(b.waiterName));
  const totals = rows.reduce(
    (t, r) => ({
      orderCount: t.orderCount + r.orderCount,
      earned: t.earned.plus(r.earned),
      paid: t.paid.plus(r.paid),
      owed: t.owed.plus(r.owed),
    }),
    { orderCount: 0, earned: zero(), paid: zero(), owed: zero() },
  );
  return { rows, totals };
}
