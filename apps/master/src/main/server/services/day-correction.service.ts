import { Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';
import { tradingDayOf, tradingDayRange } from '../lib/time';
import { Errors } from '../lib/errors';
import { createSerialRunner } from '../lib/serial-runner';
import type { DaySnapshot } from '../lib/day-correction-message';
import { isCountedMoment } from '../lib/expense-day';
import { dayCloseRepo } from '../repositories/dayClose.repo';
import { userRepo } from '../repositories/user.repo';
import { auditRepo } from '../repositories/audit.repo';
import { alertService } from './alert.service';

type Tx = Prisma.TransactionClient;
const serial = createSerialRunner();

/**
 * The day's figures a correction reports: the ledger's Foyda for the trading-day key, and the
 * Kutilgan and Farq of the count that holds the day's cash. Global client: never inside a transaction.
 */
async function snapshot(tradingDay: string, at?: Date): Promise<DaySnapshot> {
  // Lazy: reports.service imports expense.service, which imports this file; day-close.service
  // imports reports.service.
  const { reportsService } = await import('./reports.service');
  const { dayCloseService } = await import('./day-close.service');
  const ledger = await reportsService.dailyLedger(tradingDay);
  // The close that counted this day's cash covers the day's 05:00: its own close if it has one
  // (whose window runs from the previous count, made on an earlier trading day, to this day's
  // count), else the next close, whose window holds the whole day. None yet: no count to report.
  // The close that holds the MONEY's moment: a day split by a count has two, and the entry after the
  // first count belongs to the next one.
  const count = await dayCloseService.figuresCovering(at ?? tradingDayRange(tradingDay).start);
  return count
    ? { profit: ledger.pnl.profit, expected: String(count.expected), difference: String(count.diff), countDay: count.day }
    : { profit: ledger.pnl.profit };
}

export const dayCorrectionService = {
  snapshot,

  /** Every trading day before today's, before and after P5. */
  async isClosedDay(tradingDay: string): Promise<boolean> {
    return tradingDay < tradingDayOf(new Date());
  },

  /**
   * Whether money at `at` in `tradingDay` is a correction: a past day (`isClosedDay`), or a moment
   * a close has already counted (`isCountedMoment`). Without `at` only the day decides. Reads the
   * latest close through `tx` when given, so a caller re-checks inside its own transaction.
   */
  async isCounted(tradingDay: string, at?: Date, tx?: Tx): Promise<boolean> {
    const pastDayClosed = await dayCorrectionService.isClosedDay(tradingDay);
    if (!at) return pastDayClosed;
    const latest = await dayCloseRepo.latest(tx);
    return isCountedMoment({
      day: tradingDay, today: tradingDayOf(new Date()), pastDayClosed, at, latestCloseAt: latest?.closedAt ?? null,
    });
  },

  /**
   * Runs `write` in one transaction as a correction of `tradingDay`: profit before, write, the
   * DAY_CORRECTED audit row (in the same transaction, so the record is saved with the change or not
   * at all), profit after, one owner message. Serialized with every other correction. Never call
   * it from inside a transaction.
   *
   * What callers rely on: corrections are serialized with each other only, not with ordinary
   * writes. The before and after figures are exact only because every write to a past trading day
   * goes through this method; a write that bypasses it can land between the two readings and be
   * counted into this correction's figures.
   *
   * The audit row first carries `after: null`; once the change is committed the figure is read and
   * written into that row. If that read or update fails, the change is still saved: the error is
   * logged, the row keeps `after: null`, the owner is told "noma'lum", and `after` in the returned
   * value falls back to `before` (the figure could not be read).
   */
  async apply<T>(input: {
    tradingDay: string;
    actorUserId: string;
    what: string;
    entityType: string;
    write: (tx: Tx) => Promise<T>;
    entityIdOf?: (result: T) => string;
    /** The money's own moment: today's money before today's count is a correction too. */
    at?: Date;
  }): Promise<{ result: T; before: DaySnapshot; after: DaySnapshot }> {
    // A correction is for a closed day, or for a moment a close has counted. Anything else takes ordinary writes.
    if (!(await dayCorrectionService.isCounted(input.tradingDay, input.at))) {
      throw Errors.Validation("Tuzatish faqat o'tgan kun uchun");
    }
    const sameDay = input.tradingDay === tradingDayOf(new Date());
    const done = await serial(async () => {
      // The profit "before" and "after" are read outside the transaction: the master has one SQLite
      // connection, and a ledger read inside the callback would wait for the transaction holding it.
      const before = await snapshot(input.tradingDay, input.at);
      let record: Record<string, unknown> = {};
      const { result, auditId } = await getPrisma().$transaction(async (tx) => {
        const result = await input.write(tx);
        record = {
          tradingDay: input.tradingDay,
          what: input.what,
          sourceEntityType: input.entityType,
          sourceEntityId: input.entityIdOf ? input.entityIdOf(result) : null,
          before,
          // Only for today's counted window, so a past day's record keeps its shape.
          ...(sameDay ? { sameDay: true } : {}),
        };
        const row = await auditRepo.create(
          {
            user: { connect: { id: input.actorUserId } },
            action: 'DAY_CORRECTED',
            // The JS clock, as the money rows: the day report counts the day's corrections by it.
            createdAt: new Date(),
            entityType: 'TradingDay',
            entityId: input.tradingDay,
            metadata: { ...record, after: null } as Prisma.InputJsonValue,
          },
          tx,
        );
        return { result, auditId: row.id };
      });
      // The change and its record are committed. Nothing below may make the caller think they are not.
      let after: DaySnapshot | null = null;
      try {
        const read = await snapshot(input.tradingDay, input.at);
        await auditRepo.updateMetadata(auditId, { ...record, after: read } as Prisma.InputJsonValue);
        after = read;
      } catch (error) {
        console.error('[day-correction] the figure after the change was not recorded:', error);
      }
      return { result, before, after, auditId };
    });
    // After the commit and outside the serial section, so a slow Telegram never holds up the next
    // correction. alertService bounds the wait to 5 s and never throws; the catch is a second guard,
    // because the correction is already committed and must not be reported as failed.
    try {
      const actor = await userRepo.findNameById(input.actorUserId);
      await alertService.dayCorrected({
        tradingDay: input.tradingDay,
        isToday: sameDay,
        what: input.what,
        actorName: actor?.fullName ?? '-',
        before: done.before,
        after: done.after,
      }, { auditId: done.auditId, userId: input.actorUserId });
    } catch (error) {
      console.error('[day-correction] owner message failed:', error);
    }
    return { result: done.result, before: done.before, after: done.after ?? done.before };
  },
};
