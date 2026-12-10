import { Prisma } from '@prisma/client';

export type WaiterPayInput = {
  waiters: Array<{ id: string; fullName: string; isActive: boolean }>;
  /** waiterId → Σ serviceChargeSnapshot of the range's closed orders. */
  rangeEarned: Map<string, Prisma.Decimal>;
  /** waiterId → Σ payouts that belong to the range. */
  rangePaid: Map<string, Prisma.Decimal>;
  rangeOrders: Map<string, number>;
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
  /** Earned in the range minus paid for it; negative when more was given than the range earned. */
  due: Prisma.Decimal;
  owed: Prisma.Decimal;
};

const zero = () => new Prisma.Decimal(0);

/**
 * Each waiter's Ishlagan and Berilgan for a range of days, what is left of the
 * range (due = earned − paid) and Qoldiq (money rules D25): owed = earned since
 * waiter_pay_since − payouts since the same day. A waiter is listed when active,
 * or when any of owed, range earned, range paid or range orders is non-zero.
 * Owed descending, then name; due and owed may be negative (an avans).
 */
export function waiterPayRows(input: WaiterPayInput): {
  rows: WaiterPayRow[];
  totals: { orderCount: number; earned: Prisma.Decimal; paid: Prisma.Decimal; due: Prisma.Decimal; owed: Prisma.Decimal };
} {
  const rows: WaiterPayRow[] = [];
  for (const waiter of input.waiters) {
    const earned = input.rangeEarned.get(waiter.id) ?? zero();
    const paid = input.rangePaid.get(waiter.id) ?? zero();
    const orderCount = input.rangeOrders.get(waiter.id) ?? 0;
    const owed = (input.earnedSince.get(waiter.id) ?? zero()).minus(input.paidSince.get(waiter.id) ?? zero());
    const listed = waiter.isActive || !owed.isZero() || !earned.isZero() || !paid.isZero() || orderCount !== 0;
    if (!listed) continue;
    rows.push({ waiterId: waiter.id, waiterName: waiter.fullName, isActive: waiter.isActive, orderCount, earned, paid, due: earned.minus(paid), owed });
  }
  rows.sort((a, b) => b.owed.comparedTo(a.owed) || a.waiterName.localeCompare(b.waiterName));
  const totals = rows.reduce(
    (t, r) => ({
      orderCount: t.orderCount + r.orderCount,
      earned: t.earned.plus(r.earned),
      paid: t.paid.plus(r.paid),
      due: t.due.plus(r.due),
      owed: t.owed.plus(r.owed),
    }),
    { orderCount: 0, earned: zero(), paid: zero(), due: zero(), owed: zero() },
  );
  return { rows, totals };
}

/** Inclusive trading-day keys a payout pays for. */
export type PayPeriod = { from: string; to: string };

/**
 * The day Maoshlar counts a payout on: the last day of the period it pays for,
 * or the trading day it was paid on when it names no period. A week paid the
 * morning after it ended still belongs to that week.
 */
export function payoutDay(payout: { periodTo: string | null }, paidDay: string): string {
  return payout.periodTo ?? paidDay;
}

/**
 * True when a payout's period shares a day with [from, to] yet ends after it,
 * so the range does not count it as Berilgan: the range was (partly) paid as
 * part of a longer or later one. Keys compare as text.
 */
export function overlapsBeyond(period: PayPeriod | null, range: PayPeriod): boolean {
  return !!period && period.from <= range.to && period.to > range.to;
}
