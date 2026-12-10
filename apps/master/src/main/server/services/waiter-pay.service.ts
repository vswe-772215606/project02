import { Prisma, UserRole } from '@prisma/client';
import { getPrisma } from '../lib/prisma';
import { Errors } from '../lib/errors';
import { isTradingDayKey, shiftTradingDay, tradingDayOf, tradingDayRange, tradingDayStart, tradingMonthOf, tradingMonthRange } from '../lib/time';
import { waiterPayRows, type PayPeriod } from '../lib/waiter-pay';
import { userRepo } from '../repositories/user.repo';
import { waiterPayoutRepo, type CountedDays } from '../repositories/waiter-payout.repo';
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
    /** The days it pays for (inclusive trading-day keys), or null: it belongs to the day it was paid. */
    periodFrom: row.periodFrom,
    periodTo: row.periodTo,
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

/** The longest range Maoshlar answers for: a year and a day, so "this year so far" always fits. */
const MAX_RANGE_DAYS = 367;

/** The trading days from the pay start on, open-ended: what Qoldiq counts. */
function sinceDays(since: string): CountedDays {
  return { fromKey: since, start: tradingDayStart(since) };
}

/** Rejects a period that is not two real days in order, or longer than a year. */
function assertPeriod(period: PayPeriod): void {
  if (!isTradingDayKey(period.from) || !isTradingDayKey(period.to)) throw Errors.Validation("Sana noto'g'ri");
  if (period.from > period.to) throw Errors.Validation('Davr boshi oxiridan keyin bo\'lishi mumkin emas');
  if (shiftTradingDay(period.from, MAX_RANGE_DAYS - 1) < period.to) throw Errors.Validation('Davr bir yildan uzun bo\'lishi mumkin emas');
}

export const waiterPayService = {
  /** A trading month as a range: its first to its last day. */
  async month(month?: string) {
    const key = month ?? tradingMonthOf();
    const range = tradingMonthRange(key);
    return this.view({ from: `${key}-01`, to: tradingDayOf(new Date(range.end.getTime() - 1)) }, key);
  },

  /** Any run of trading days, both ends included. */
  async range(period: PayPeriod) {
    return this.view(period, null);
  },

  /**
   * Each waiter's Ishlagan, Berilgan and what is left for a range of trading days, and Qoldiq.
   * Ishlagan is the Xizmat haqi of the range's closed bills. Berilgan is the payouts the range
   * counts: one that names a period counts on the period's last day, one that names none on the
   * day it was paid. Qoldiq is the same rule on both sides from waiter_pay_since on. `overlaps`
   * are payouts for a period that shares days with the range but ends after it: not Berilgan
   * here, shown so the same days are not paid twice.
   */
  async view(period: PayPeriod, month: string | null) {
    assertPeriod(period);
    const days: CountedDays = {
      fromKey: period.from,
      toKey: period.to,
      start: tradingDayStart(period.from),
      end: tradingDayRange(period.to).end,
    };
    const since = sinceKey();

    const [rangeEarned, rangePaid, sinceEarned, paidSince, payouts, beyond] = await Promise.all([
      waiterPayoutRepo.earnedByWaiter({ start: days.start, end: days.end }),
      waiterPayoutRepo.sumCountedByWaiter(days),
      waiterPayoutRepo.earnedByWaiter({ start: tradingDayStart(since) }),
      waiterPayoutRepo.sumCountedByWaiter(sinceDays(since)),
      waiterPayoutRepo.listCountedIn(days),
      waiterPayoutRepo.listOverlappingBeyond(period.to),
    ]);

    const waiters = await earners([rangeEarned.earned, rangePaid, sinceEarned.earned, paidSince]);
    const { rows, totals } = waiterPayRows({
      waiters,
      rangeEarned: rangeEarned.earned,
      rangePaid,
      rangeOrders: rangeEarned.orders,
      earnedSince: sinceEarned.earned,
      paidSince,
    });

    return {
      from: period.from,
      to: period.to,
      /** "YYYY-MM" when the range was asked for as a month, else null. */
      month,
      since,
      waiters: rows.map((r) => ({
        waiterId: r.waiterId,
        waiterName: r.waiterName,
        isActive: r.isActive,
        orderCount: r.orderCount,
        earned: str(r.earned),
        paid: str(r.paid),
        due: str(r.due),
        owed: str(r.owed),
        payouts: payouts.filter((p) => p.waiterId === r.waiterId).map(shapePayout),
        overlaps: beyond.filter((p) => p.waiterId === r.waiterId).map(shapePayout),
      })),
      totals: {
        orderCount: totals.orderCount,
        earned: str(totals.earned),
        paid: str(totals.paid),
        due: str(totals.due),
        owed: str(totals.owed),
      },
    };
  },

  /** Qoldiq per waiter, non-zero rows only (the source for the day's money screens). */
  async owedByWaiter(): Promise<Array<{ waiterId: string; waiterName: string; owed: string }>> {
    const key = sinceKey();
    const [since, paidSince] = await Promise.all([
      waiterPayoutRepo.earnedByWaiter({ start: tradingDayStart(key) }),
      waiterPayoutRepo.sumCountedByWaiter(sinceDays(key)),
    ]);
    const empty = new Map<string, Prisma.Decimal>();
    const { rows } = waiterPayRows({
      waiters: await earners([since.earned, paidSince]),
      rangeEarned: empty,
      rangePaid: empty,
      rangeOrders: new Map(),
      earnedSince: since.earned,
      paidSince,
    });
    return rows.filter((r) => !r.owed.isZero()).map((r) => ({ waiterId: r.waiterId, waiterName: r.waiterName, owed: str(r.owed) }));
  },

  /** Payouts paid in [start, end), for the ledger. */
  async payoutsForRange(start: Date, end: Date) {
    return (await waiterPayoutRepo.listForRange(start, end)).map(shapePayout);
  },

  /**
   * Records a payout, or with a negative amount cash taken back, and audits it. `period` is the
   * days it pays for; it cannot end after today's trading day (a day that has not happened has
   * earned nothing). The cash leaves the till now whatever the period.
   */
  async recordPayout(input: { waiterId: string; amount: number; note?: string; period?: PayPeriod; actorUserId: string }) {
    if (input.period) {
      assertPeriod(input.period);
      if (input.period.to > tradingDayOf()) throw Errors.Validation('Davr bugundan keyin tugashi mumkin emas');
    }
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
          periodFrom: input.period?.from ?? null,
          periodTo: input.period?.to ?? null,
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
            ...(input.period ? { periodFrom: input.period.from, periodTo: input.period.to } : {}),
          },
        },
        tx,
      );
      return created;
    });
    return shapePayout(row);
  },
};
