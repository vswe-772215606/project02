import { Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';
import { tradingDayOf } from '../lib/time';
import { createSerialRunner } from '../lib/serial-runner';
import type { DaySnapshot } from '../lib/day-correction-message';
import { userRepo } from '../repositories/user.repo';
import { auditService } from './audit.service';
import { alertService } from './alert.service';

type Tx = Prisma.TransactionClient;
const serial = createSerialRunner();

/** The day's figures a correction reports: the ledger's Foyda for the trading-day key. P5 adds expected and difference. */
async function snapshot(tradingDay: string): Promise<DaySnapshot> {
  // Lazy: reports.service imports expense.service, which imports this file.
  const { reportsService } = await import('./reports.service');
  const ledger = await reportsService.dailyLedger(tradingDay);
  return { profit: ledger.pnl.profit };
}

export const dayCorrectionService = {
  snapshot,

  /** Every trading day before today's, before and after P5. */
  async isClosedDay(tradingDay: string): Promise<boolean> {
    return tradingDay < tradingDayOf(new Date());
  },

  /**
   * Runs `write` in one transaction as a correction of `tradingDay`: snapshot before, write,
   * snapshot after, one DAY_CORRECTED audit row, one owner message. Serialized with every other
   * correction. Never call it from inside a transaction.
   */
  async apply<T>(input: {
    tradingDay: string;
    actorUserId: string;
    what: string;
    entityType: string;
    write: (tx: Tx) => Promise<T>;
    entityIdOf?: (result: T) => string;
  }): Promise<{ result: T; before: DaySnapshot; after: DaySnapshot }> {
    const done = await serial(async () => {
      // Both snapshots run outside the transaction: the master has one SQLite connection, and a
      // ledger read inside the callback would wait for the transaction holding it.
      const before = await snapshot(input.tradingDay);
      const result = await getPrisma().$transaction((tx) => input.write(tx));
      const after = await snapshot(input.tradingDay);
      // Inside the serial section, so audit rows keep the order the corrections ran in. The
      // change's own audit row (written by `write`, inside its transaction) also names the day,
      // so a crash between the commit and this line still leaves a trail.
      await auditService.log({
        userId: input.actorUserId,
        action: 'DAY_CORRECTED',
        entityType: 'TradingDay',
        entityId: input.tradingDay,
        metadata: {
          tradingDay: input.tradingDay,
          what: input.what,
          sourceEntityType: input.entityType,
          sourceEntityId: input.entityIdOf ? input.entityIdOf(result) : null,
          before,
          after,
        },
      });
      return { result, before, after };
    });
    // After the commit and outside the serial section, so a slow Telegram never holds up the next
    // correction. alertService bounds the wait to 5 s and never throws; the catch is a second guard,
    // because the correction is already committed and must not be reported as failed.
    try {
      const actor = await userRepo.findNameById(input.actorUserId);
      await alertService.dayCorrected({
        tradingDay: input.tradingDay,
        what: input.what,
        actorName: actor?.fullName ?? '-',
        before: done.before,
        after: done.after,
      });
    } catch (error) {
      console.error('[day-correction] owner message failed:', error);
    }
    return done;
  },
};
