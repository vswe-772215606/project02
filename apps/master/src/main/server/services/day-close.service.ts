/**
 * Closing the day with a cash count (money rules D12, §3.3).
 *
 * A count is a moment. It ends a window that started at the previous count (or
 * at the trading day's start on the first close), and Kutilgan is Ertalab
 * kassada plus the naqd Kirim minus the naqd Chiqim over that window. The
 * handover to the owner (Egasiga berildi) is not Chiqim: it never enters the
 * ledger.
 *
 * One SQLite connection: the ledger is read before the transaction (it uses the
 * global client), and inside the transaction only `tx` is used.
 */
import { Prisma } from '@prisma/client';
import { closeDayFor, closeFigures, closeInputError, isRepeatMorningCount } from '../lib/day-close';
import { Errors } from '../lib/errors';
import { formatDayMonthTimeUZ } from '../lib/format';
import { getPrisma } from '../lib/prisma';
import { shiftTradingDay, tradingDayOf, tradingDayRange } from '../lib/time';
import { auditRepo } from '../repositories/audit.repo';
import { dayCloseRepo } from '../repositories/dayClose.repo';
import { expenseRepo } from '../repositories/expense.repo';
import { orderRepo } from '../repositories/order.repo';
import { alertService } from './alert.service';
import { auditService } from './audit.service';
import { financeReportService } from './finance-report.service';
import { reportsService } from './reports.service';
import { waiterPayService } from './waiter-pay.service';

type Ledger = Awaited<ReturnType<typeof reportsService.ledgerForRange>>;
type DayCloseRow = NonNullable<Awaited<ReturnType<typeof dayCloseRepo.findById>>>;

export type DayCloseDto = {
  id: string;
  day: string;
  windowStart: string;
  closedAt: string;
  closedBy: { id: string; fullName: string };
  opening: string;
  cashIn: string;
  cashOut: string;
  expected: string;
  counted: string;
  diff: string;
  carryOver: string;
  handedOver: string;
  expectedAtClose: string;
  /** Kutilgan moved since the count (money entered or undone inside its window). */
  corrected: boolean;
  /** What was typed (Sanaldi, Ertaga qoladi, Ertalab kassada) was corrected: a DAY_CLOSE_CORRECTED row exists. */
  countCorrected: boolean;
  unpaidServiceAtClose: string;
  reportSentAt: string | null;
  isLatest: boolean;
  /** The first close ever (no previous close): its Ertalab kassada was typed and may be corrected. */
  firstClose: boolean;
};

/** The one place that knows which ledger fields are the drawer (P3's `money`; P6's payouts are inside chiqim.naqd). */
function naqdOf(ledger: Ledger): { cashIn: number; cashOut: number } {
  return { cashIn: Number(ledger.money.kirim.naqd), cashOut: Number(ledger.money.chiqim.naqd) };
}

async function windowCash(start: Date, end: Date, label: string) {
  return naqdOf(await reportsService.ledgerForRange(start, end, label));
}

type UnpaidRow = { waiterId: string; waiterName: string; owed: string };

/**
 * Waiters' unpaid Qoldiq at the count, read from waiterPayService (earned and
 * paid both since waiter_pay_since), never recomputed here. Waiters are paid
 * monthly, so this Xizmat haqi may still sit in the drawer. A negative Qoldiq
 * is an avans given ahead, not cash the drawer owes: it is left out.
 * Uses the global client: never call it inside a transaction.
 */
async function unpaidWaiters(): Promise<{ rows: UnpaidRow[]; total: number }> {
  const rows = (await waiterPayService.owedByWaiter())
    .filter((r) => Number(r.owed) > 0)
    .sort((a, b) => a.waiterName.localeCompare(b.waiterName));
  return { rows, total: rows.reduce((sum, r) => sum + Number(r.owed), 0) };
}

/** The trading day a count made at `now` closes (`closeDayFor`): the previous day's close is read here. */
async function closesDayAt(now: Date): Promise<string> {
  const yesterday = shiftTradingDay(tradingDayOf(now), -1);
  return closeDayFor(now, (await dayCloseRepo.findByDay(yesterday)) !== null);
}

export const dayCloseService = {
  /**
   * What a close made now would say. Never inside a transaction (one connection). `day` is the
   * current trading day; `closesDay` is the day the count would close (the previous one for a
   * morning count of a forgotten night, K1).
   */
  async preview(now = new Date()) {
    const day = tradingDayOf(now);
    const closesDay = await closesDayAt(now);
    const previous = await dayCloseRepo.latest();
    // Also true for a second count on the same morning (isRepeatMorningCount):
    // the screen then offers no "Kunni yopish" until 12:00.
    const alreadyClosed = previous?.day === closesDay || isRepeatMorningCount(now, previous?.closedAt ?? null);
    const windowStart = previous ? previous.closedAt : tradingDayRange(closesDay).start;
    const { cashIn, cashOut } = await windowCash(windowStart, now, closesDay);
    const opening = previous ? Number(previous.carryOver) : null;
    const [unpaid, openOrders] = await Promise.all([unpaidWaiters(), orderRepo.countOpen()]);
    return {
      day, closesDay, alreadyClosed, firstClose: !previous, windowStart: windowStart.toISOString(),
      opening: opening === null ? null : String(opening),
      cashIn: String(cashIn), cashOut: String(cashOut), movement: String(cashIn - cashOut),
      expected: opening === null ? null : String(opening + cashIn - cashOut),
      // Named so a payout made by hand is entered before the count; open orders belong to the next close.
      unpaidWaiters: unpaid.rows, unpaidTotal: String(unpaid.total), openOrders,
    };
  },

  async close(input: { counted: number; carryOver: number; opening?: number; expectedSeen: number; actorUserId: string }) {
    // The count's moment ends the window, stamped here by the server. Everything
    // after it — a bill committing a millisecond later included — is the next close's.
    const closedAt = new Date();
    const day = await closesDayAt(closedAt);
    const previous = await dayCloseRepo.latest();
    if (previous?.day === day) throw Errors.DayAlreadyClosed();
    // This morning's count closed the forgotten previous day. A second one now
    // would close today hours before it ends and lock the evening count out.
    if (isRepeatMorningCount(closedAt, previous?.closedAt ?? null)) throw Errors.DayCloseTooEarly();
    // A clock set back after the last count would date this one before it: its window would end
    // before it starts and every later close would chain from a wrong moment. Nothing is written.
    if (previous && (closedAt.getTime() <= previous.closedAt.getTime() || day < previous.day)) {
      throw Errors.DayCloseClock(formatDayMonthTimeUZ(previous.closedAt));
    }
    const firstClose = !previous;
    const error = closeInputError({ counted: input.counted, carryOver: input.carryOver, opening: input.opening, firstClose });
    if (error) throw Errors.Validation(error);
    const opening = previous ? Number(previous.carryOver) : input.opening!;
    const windowStart = previous ? previous.closedAt : tradingDayRange(day).start;
    const { cashIn, cashOut } = await windowCash(windowStart, closedAt, day);
    const fig = closeFigures({ opening, cashIn, cashOut, counted: input.counted, carryOver: input.carryOver });
    // The admin counted against the Kutilgan on screen. If money moved since,
    // they must see the new one before the count is saved.
    if (fig.expected !== input.expectedSeen) throw Errors.DayCloseStale(fig.expected);
    const unpaid = await unpaidWaiters();

    let saved: DayCloseRow;
    try {
      saved = await getPrisma().$transaction(async (tx) => {
        // The claim, re-checked: another close saved since `previous` was read
        // makes this one stale (or a second close of the same day).
        const latestNow = await dayCloseRepo.latest(tx);
        if ((latestNow?.id ?? null) !== (previous?.id ?? null)) {
          // Another close was saved: this window is no longer the next one, its Kutilgan is not known here.
          throw latestNow?.day === day ? Errors.DayAlreadyClosed() : Errors.DayCloseStale();
        }
        // A correction of the previous close (Task 7) may have changed its
        // Ertaga qoladi since it was read above.
        if (previous) {
          const fresh = await dayCloseRepo.findById(previous.id, tx);
          if (!fresh) throw Errors.DayCloseStale();
          // The new Kutilgan is known: the corrected Ertaga qoladi plus this window's cash.
          if (Number(fresh.carryOver) !== opening) {
            throw Errors.DayCloseStale(closeFigures({ opening: Number(fresh.carryOver), cashIn, cashOut, counted: input.counted, carryOver: input.carryOver }).expected);
          }
        }
        // Money back-dated into this window and committed after the count's stamp (an undo or an
        // entry dated before the count, from a screen that saw no close yet) is not in the ledger
        // read above. Refuse: the admin tries again and sees the new Kutilgan. A writer that was
        // already in flight at the stamp was waited for by the ledger read; its own `createdAt`,
        // set inside its transaction, can at worst give a false alarm, never a missed row.
        // The row is not in the ledger read above, so the new Kutilgan is not known here.
        // Bounded to rows created within a minute of the stamp: a row whose createdAt lies further
        // ahead was written under a clock that ran ahead and has since been set right; it was already
        // committed, so the ledger read above holds it, and counting it would refuse every close
        // until real time passed it (K9).
        if ((await expenseRepo.countBackDated({ windowStart, closedAt, createdBefore: new Date(closedAt.getTime() + 60_000) }, tx)) > 0) {
          throw Errors.DayCloseStale();
        }
        // The constraints back the check: a second close that read the same
        // `previous` fails on the unique previousCloseId; two first closes fail on the unique day.
        const row = await dayCloseRepo.create({
          day, windowStart, closedAt, previousCloseId: previous?.id ?? null,
          opening, cashInAtClose: cashIn, cashOutAtClose: cashOut, expectedAtClose: fig.expected,
          counted: input.counted, carryOver: input.carryOver, unpaidServiceAtClose: unpaid.total,
          closedById: input.actorUserId,
        }, tx);
        await auditService.log({
          userId: input.actorUserId, action: 'DAY_CLOSED', entityType: 'DayClose', entityId: row.id,
          metadata: {
            day, windowStart: windowStart.toISOString(), opening, cashIn, cashOut, ...fig,
            counted: input.counted, carryOver: input.carryOver,
          },
        }, tx);
        return row;
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw Errors.DayAlreadyClosed();
      throw error;
    }
    // The owner's report goes after the commit, bounded and never fatal (D21).
    const report = await financeReportService.reportAfterClose(saved.id);
    return { close: await this.dto(saved), report };
  },

  /**
   * Corrects a mistyped Sanaldi or Ertaga qoladi (and, on a first close, Ertalab
   * kassada). Only the latest close: a later one has already started from its
   * Ertaga qoladi. The figures are read outside the transaction (one
   * connection); the "is it still the latest" claim is re-checked inside it,
   * and a close racing this one re-checks this Ertaga qoladi inside its own.
   */
  async correct(input: { id: string; counted: number; carryOver: number; opening?: number; actorUserId: string; actorName: string }) {
    const c = await dayCloseRepo.findById(input.id);
    if (!c) throw Errors.NotFound('DayClose');
    const firstClose = c.previousCloseId === null;
    // On a first close Ertalab kassada was typed, so it may be retyped; otherwise it is the previous Ertaga qoladi.
    const error = closeInputError({
      counted: input.counted, carryOver: input.carryOver,
      opening: firstClose ? input.opening ?? Number(c.opening) : input.opening, firstClose,
    });
    if (error) throw Errors.Validation(error);
    const opening = firstClose ? input.opening ?? Number(c.opening) : Number(c.opening);
    // The window's cash is read here, outside the transaction (one connection); the "before" is
    // built inside it from the row as it is then, so two corrections at once chain: the second's
    // before is the first's after.
    const { cashIn, cashOut } = await windowCash(c.windowStart, c.closedAt, c.day);
    const figuresOf = (r: { opening: number; counted: number; carryOver: number }) =>
      ({ opening: r.opening, ...closeFigures({ opening: r.opening, cashIn, cashOut, counted: r.counted, carryOver: r.carryOver }), counted: r.counted, carryOver: r.carryOver });
    let before!: ReturnType<typeof figuresOf>;
    let after = null as ReturnType<typeof figuresOf> | null; // set inside the transaction
    let auditId = '';
    await getPrisma().$transaction(async (tx) => {
      if (await dayCloseRepo.hasNext(c.id, tx)) throw Errors.DayCloseNotLatest();
      const cur = await dayCloseRepo.findById(c.id, tx);
      if (!cur) throw Errors.NotFound('DayClose');
      before = figuresOf({ opening: Number(cur.opening), counted: Number(cur.counted), carryOver: Number(cur.carryOver) });
      // Nothing to change: no write, no audit row, no message.
      if (before.opening === opening && before.counted === input.counted && before.carryOver === input.carryOver) return;
      const next = figuresOf({ opening, counted: input.counted, carryOver: input.carryOver });
      after = next;
      await dayCloseRepo.update(c.id, { counted: input.counted, carryOver: input.carryOver, opening }, tx);
      const pick = (f: typeof before) => ({ opening: f.opening, counted: f.counted, carryOver: f.carryOver, diff: f.diff, handedOver: f.handedOver });
      auditId = (await auditRepo.create({
        user: { connect: { id: input.actorUserId } },
        action: 'DAY_CLOSE_CORRECTED', entityType: 'DayClose', entityId: c.id,
        createdAt: new Date(), // the JS clock: the day report counts the day's corrections by it
        metadata: { day: c.day, before: pick(before), after: pick(next) },
      }, tx)).id;
    });
    // Committed. The owner's message is bounded and never fatal.
    const fresh = await dayCloseRepo.findById(c.id);
    if (!fresh) throw Errors.NotFound('DayClose');
    // The message carries the figures captured inside this correction's own transaction: a second
    // correction committed since must not lend it its "after".
    if (after) {
      try {
        await alertService.dayCloseCorrected({ day: c.day, who: input.actorName, before, after }, { auditId, userId: input.actorUserId });
      } catch (error) {
        console.error('[day-close] owner message failed:', error);
      }
    }
    return { close: await this.dto(fresh) };
  },

  /** Kutilgan and Farq of the close whose window holds the moment; null when no count covers it. Global client. */
  async figuresCovering(at: Date): Promise<{ expected: number; diff: number; day: string } | null> {
    const c = await dayCloseRepo.findCovering(at);
    if (!c) return null;
    const f = await this.figures(c);
    return { expected: f.expected, diff: f.diff, day: c.day };
  },

  /** Live figures: the window re-read now, so a correction moves Kutilgan and Farq. */
  async figures(c: DayCloseRow) {
    const { cashIn, cashOut } = await windowCash(c.windowStart, c.closedAt, c.day);
    const fig = closeFigures({ opening: Number(c.opening), cashIn, cashOut, counted: Number(c.counted), carryOver: Number(c.carryOver) });
    return { cashIn, cashOut, ...fig, corrected: fig.expected !== Number(c.expectedAtClose) };
  },

  async dto(c: DayCloseRow): Promise<DayCloseDto> {
    const f = await this.figures(c);
    return {
      id: c.id,
      day: c.day,
      windowStart: c.windowStart.toISOString(),
      closedAt: c.closedAt.toISOString(),
      closedBy: { id: c.closedBy.id, fullName: c.closedBy.fullName },
      opening: String(Number(c.opening)),
      cashIn: String(f.cashIn),
      cashOut: String(f.cashOut),
      expected: String(f.expected),
      counted: String(Number(c.counted)),
      diff: String(f.diff),
      carryOver: String(Number(c.carryOver)),
      handedOver: String(f.handedOver),
      expectedAtClose: String(Number(c.expectedAtClose)),
      corrected: f.corrected,
      countCorrected: await dayCloseRepo.hasCountCorrection(c.id),
      unpaidServiceAtClose: String(Number(c.unpaidServiceAtClose)),
      reportSentAt: c.reportSentAt ? c.reportSentAt.toISOString() : null,
      isLatest: !(await dayCloseRepo.hasNext(c.id)),
      firstClose: c.previousCloseId === null,
    };
  },

  async forDay(day: string) {
    const c = await dayCloseRepo.findByDay(day);
    return { close: c ? await this.dto(c) : null };
  },
};
