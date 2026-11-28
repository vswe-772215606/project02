import { Prisma, UserRole } from '@prisma/client';
import { getPrisma } from '../lib/prisma';
import { Errors } from '../lib/errors';
import { isTradingDayKey, tradingDayRange, tradingMonthOf, tradingMonthRange } from '../lib/time';
import { waiterPayRows } from '../lib/waiter-pay';
import { userRepo } from '../repositories/user.repo';
import { waiterPayoutRepo } from '../repositories/waiter-payout.repo';
import { auditService } from './audit.service';
import { settingsService } from './settings.service';

const str = (value: Prisma.Decimal) => value.toFixed(0);

type PayoutRow = Awaited<ReturnType<typeof waiterPayoutRepo.listForRange>>[number];

function shapePayout(row: PayoutRow) {
  return {
    id: row.id,
    waiterId: row.waiterId,
    waiterName: row.waiter.fullName,
    amount: str(row.amount),
    note: row.note,
    paidAt: row.paidAt.toISOString(),
    createdById: row.createdById,
    createdByName: row.createdBy.fullName,
  };
}

/** The raw setting value a warning was last logged for, so a bad value warns once, not on every read. */
let warnedAbout: string | null = null;

/**
 * The day Qoldiq starts counting from (setting waiter_pay_since, a trading-day
 * key). An empty or malformed value must not count all history as unpaid, nor
 * make every Maoshlar read throw: it falls back to the first day of the current
 * trading month, with one warning.
 */
function sinceKey(): string {
  const raw = (settingsService.get('waiter_pay_since') ?? '').trim();
  if (isTradingDayKey(raw)) return raw;
  const fallback = `${tradingMonthOf()}-01`;
  if (warnedAbout !== raw) {
    warnedAbout = raw;
    console.warn(`[waiter-pay] waiter_pay_since is ${raw === '' ? 'empty' : `not a date (${JSON.stringify(raw)})`}; counting Qoldiq from ${fallback}`);
  }
  return fallback;
}

/**
 * Whose rows Maoshlar shows: every WAITER, and anyone else who earned Xizmat haqi or was paid in
 * these figures. An OWNER can take a bill; its Xizmat haqi is in the ledger and in Kassa, so it must
 * be in someone's Ishlagan too (deactivated users included; the page marks them).
 */
async function earners(figures: Array<Map<string, Prisma.Decimal>>) {
  const waiters = await userRepo.findByRole(UserRole.WAITER);
  const listed = new Set(waiters.map((u) => u.id));
  const others = new Set<string>();
  for (const map of figures) {
    for (const [id, amount] of map) if (!listed.has(id) && !amount.isZero()) others.add(id);
  }
  const rest = await userRepo.findByIds([...others]);
  return [...waiters, ...rest].map((u) => ({ id: u.id, fullName: u.fullName, isActive: u.isActive }));
}

export const waiterPayService = {
  /**
   * Each waiter's Ishlagan, Berilgan and Qoldiq for a trading month. Qoldiq is one rule on both sides: Xizmat haqi
   * earned and payouts paid, both from the start instant of waiter_pay_since; the month's own Berilgan is the month's payouts.
   */
  async month(month?: string) {
    const key = month ?? tradingMonthOf();
    const range = tradingMonthRange(key);
    const since = sinceKey();
    const sinceStart = tradingDayRange(since).start;

    const [monthEarned, monthPaid, sinceEarned, paidSince, payouts] = await Promise.all([
      waiterPayoutRepo.earnedByWaiter(range),
      waiterPayoutRepo.sumByWaiter(range),
      waiterPayoutRepo.earnedByWaiter({ start: sinceStart }),
      waiterPayoutRepo.sumByWaiter({ start: sinceStart }),
      waiterPayoutRepo.listForRange(range.start, range.end),
    ]);

    const waiters = await earners([monthEarned.earned, monthPaid, sinceEarned.earned, paidSince]);
    const { rows, totals } = waiterPayRows({
      waiters,
      monthEarned: monthEarned.earned,
      monthPaid,
      monthOrders: monthEarned.orders,
      earnedSince: sinceEarned.earned,
      paidSince,
    });

    return {
      month: key,
      since,
      waiters: rows.map((r) => ({
        waiterId: r.waiterId,
        waiterName: r.waiterName,
        isActive: r.isActive,
        orderCount: r.orderCount,
        earned: str(r.earned),
        paid: str(r.paid),
        owed: str(r.owed),
        payouts: payouts.filter((p) => p.waiterId === r.waiterId).map(shapePayout),
      })),
      totals: {
        orderCount: totals.orderCount,
        earned: str(totals.earned),
        paid: str(totals.paid),
        owed: str(totals.owed),
      },
    };
  },

  /** Qoldiq per waiter, non-zero rows only (the source for the day's money screens). */
  async owedByWaiter(): Promise<Array<{ waiterId: string; waiterName: string; owed: string }>> {
    const sinceStart = tradingDayRange(sinceKey()).start;
    const [since, paidSince] = await Promise.all([
      waiterPayoutRepo.earnedByWaiter({ start: sinceStart }),
      waiterPayoutRepo.sumByWaiter({ start: sinceStart }),
    ]);
    const empty = new Map<string, Prisma.Decimal>();
    const { rows } = waiterPayRows({
      waiters: await earners([since.earned, paidSince]),
      monthEarned: empty,
      monthPaid: empty,
      monthOrders: new Map(),
      earnedSince: since.earned,
      paidSince,
    });
    return rows.filter((r) => !r.owed.isZero()).map((r) => ({ waiterId: r.waiterId, waiterName: r.waiterName, owed: str(r.owed) }));
  },

  /** Payouts paid in [start, end), for the ledger. */
  async payoutsForRange(start: Date, end: Date) {
    return (await waiterPayoutRepo.listForRange(start, end)).map(shapePayout);
  },

  /** Records a payout, or with a negative amount cash taken back, and audits it. */
  async recordPayout(input: { waiterId: string; amount: number; note?: string; actorUserId: string }) {
    const waiter = await userRepo.findById(input.waiterId);
    if (!waiter) throw Errors.NotFound('Waiter');
    // An owner or admin who took a bill earned its Xizmat haqi and is listed with a Qoldiq: they can be
    // paid like a waiter. Anyone else who is not a waiter has nothing to be paid.
    if (waiter.role !== UserRole.WAITER) {
      const earned = (await this.owedByWaiter()).some((r) => r.waiterId === waiter.id);
      if (!earned) throw Errors.Validation('Maosh faqat ofitsiantga beriladi');
    }

    const note = input.note?.trim() || null;
    const row = await getPrisma().$transaction(async (tx) => {
      const paidAt = new Date();
      const created = await waiterPayoutRepo.create(
        {
          waiter: { connect: { id: waiter.id } },
          createdBy: { connect: { id: input.actorUserId } },
          amount: new Prisma.Decimal(input.amount),
          note,
          paidAt,
        },
        tx,
      );
      await auditService.log(
        {
          userId: input.actorUserId,
          action: 'WAITER_PAYOUT_RECORDED',
          entityType: 'WaiterPayout',
          entityId: created.id,
          metadata: {
            waiterId: waiter.id,
            waiterName: waiter.fullName,
            amount: str(created.amount),
            note,
            paidAt: paidAt.toISOString(),
          },
        },
        tx,
      );
      return created;
    });
    return shapePayout(row);
  },
};
