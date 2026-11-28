import { Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

const include = { closedBy: { select: { id: true, fullName: true } } } satisfies Prisma.DayCloseInclude;

export const dayCloseRepo = {
  async latest(tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findFirst({ orderBy: { closedAt: 'desc' }, include });
  },

  /** The closedAt of every count made after `since`, oldest first. */
  async closedAtsAfter(since: Date, tx?: Tx): Promise<Date[]> {
    const rows = await (tx ?? getPrisma()).dayClose.findMany({
      where: { closedAt: { gt: since } },
      orderBy: { closedAt: 'asc' },
      select: { closedAt: true },
    });
    return rows.map((r) => r.closedAt);
  },

  async findByDay(day: string, tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findUnique({ where: { day }, include });
  },

  async findById(id: string, tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findUnique({ where: { id }, include });
  },

  /**
   * The close whose window contains the moment. Windows are half-open,
   * `windowStart <= at < closedAt`: a moment exactly at a count's closedAt
   * belongs to the NEXT close, which starts there. Windows never overlap, so
   * at most one matches; the order (earliest closedAt first) only makes the
   * answer deterministic if bad data ever made two match.
   */
  async findCovering(at: Date, tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findFirst({
      where: { windowStart: { lte: at }, closedAt: { gt: at } },
      orderBy: { closedAt: 'asc' },
      include,
    });
  },

  /** Closes of the days `from`..`to` (inclusive) whose report was never accepted, oldest first. */
  async unreported(from: string, to: string, tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findMany({
      where: { reportSentAt: null, day: { gte: from, lte: to } },
      orderBy: { closedAt: 'asc' },
      include,
    });
  },

  /**
   * The corrections made in [start, end) (a trading day): DAY_CORRECTED and DAY_CLOSE_CORRECTED audit
   * rows, and how many of them have a failed owner message (REPORT_SEND_FAILED rows of entityType
   * CorrectionMessage, keyed by the correction's audit id). Counts only.
   */
  async correctionTally(start: Date, end: Date, tx?: Tx): Promise<{ total: number; notDelivered: number }> {
    const client = tx ?? getPrisma();
    const rows = await client.auditLog.findMany({
      where: { action: { in: ['DAY_CORRECTED', 'DAY_CLOSE_CORRECTED'] }, createdAt: { gte: start, lt: end } },
      select: { id: true },
    });
    if (rows.length === 0) return { total: 0, notDelivered: 0 };
    const failed = await client.auditLog.findMany({
      where: { action: 'REPORT_SEND_FAILED', entityType: 'CorrectionMessage', entityId: { in: rows.map((r) => r.id) } },
      select: { entityId: true },
      distinct: ['entityId'],
    });
    return { total: rows.length, notDelivered: failed.length };
  },

  /** A DAY_CLOSE_CORRECTED audit row exists for the close: what was typed at the count was retyped. */
  async hasCountCorrection(id: string, tx?: Tx): Promise<boolean> {
    return (await (tx ?? getPrisma()).auditLog.count({ where: { action: 'DAY_CLOSE_CORRECTED', entityId: id } })) > 0;
  },

  async create(data: Prisma.DayCloseUncheckedCreateInput, tx: Tx) {
    return tx.dayClose.create({ data, include });
  },

  async hasNext(id: string, tx?: Tx): Promise<boolean> {
    return (await (tx ?? getPrisma()).dayClose.count({ where: { previousCloseId: id } })) > 0;
  },

  /**
   * A correction (Task 7) may change only what the admin typed: Sanaldi,
   * Ertaga qoladi and, on a first close, Ertalab kassada. Everything else is
   * the record of what the screen showed at the count and never changes.
   */
  async update(id: string, data: { counted?: number; carryOver?: number; opening?: number }, tx: Tx) {
    return tx.dayClose.update({ where: { id }, data, include });
  },

  /** True only for the call that set it; a second call finds it already set. */
  async markReportSent(id: string, at: Date, tx?: Tx): Promise<boolean> {
    const r = await (tx ?? getPrisma()).dayClose.updateMany({
      where: { id, reportSentAt: null },
      data: { reportSentAt: at },
    });
    return r.count === 1;
  },
};
