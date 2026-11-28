import { ExpenseStatus, Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

const entryInclude = {
  menuItem: { select: { id: true, name: true } },
  actor: { select: { id: true, fullName: true } },
  expense: { select: { id: true, status: true } },
} satisfies Prisma.StockEntryInclude;

export const stockEntryRepo = {
  async create(data: Prisma.StockEntryCreateInput, tx?: Tx) {
    return (tx ?? getPrisma()).stockEntry.create({ data, include: entryInclude });
  },

  async findByExpenseId(expenseId: string, tx: Tx) {
    return tx.stockEntry.findUnique({ where: { expenseId }, include: entryInclude });
  },

  /**
   * Which of these expense ids are a Keldi payment, i.e. linked from a stock entry (the same link
   * `findByExpenseId` follows). One query for a whole page of expenses.
   */
  async expenseIdsWithEntry(expenseIds: string[], tx?: Tx): Promise<Set<string>> {
    if (expenseIds.length === 0) return new Set();
    const rows = await (tx ?? getPrisma()).stockEntry.findMany({
      where: { expenseId: { in: expenseIds } },
      select: { expenseId: true },
    });
    return new Set(rows.flatMap((r) => (r.expenseId ? [r.expenseId] : [])));
  },

  /**
   * A Sanoq of this dish taken after the given entry. By `occurredAt` (the JS clock the
   * controllers stamp), with `createdAt` breaking a tie inside one millisecond.
   */
  async hasCountAfter(menuItemId: string, entry: { occurredAt: Date; createdAt: Date }, tx: Tx): Promise<boolean> {
    const n = await tx.stockEntry.count({
      where: {
        menuItemId,
        kind: 'COUNT',
        OR: [
          { occurredAt: { gt: entry.occurredAt } },
          { occurredAt: entry.occurredAt, createdAt: { gt: entry.createdAt } },
        ],
      },
    });
    return n > 0;
  },

  /**
   * A later Keldi of this dish that set the tan narx and still stands (same ordering as hasCountAfter).
   * A later Keldi whose expense was undone is ignored: the undo already gave its cost back. Run with the
   * caller's tx: the expense being undone is claimed REVERSED before this runs, in the same transaction.
   */
  async hasCostSetAfter(menuItemId: string, entry: { occurredAt: Date; createdAt: Date }, tx: Tx): Promise<boolean> {
    const n = await tx.stockEntry.count({
      where: {
        menuItemId,
        kind: 'RESTOCK',
        costPriceSet: true,
        AND: [
          {
            OR: [
              { occurredAt: { gt: entry.occurredAt } },
              { occurredAt: entry.occurredAt, createdAt: { gt: entry.createdAt } },
            ],
          },
          { OR: [{ expenseId: null }, { expense: { is: { status: { not: ExpenseStatus.REVERSED } } } }] },
        ],
      },
    });
    return n > 0;
  },

  async listForItem(menuItemId: string, limit = 50, tx?: Tx) {
    return (tx ?? getPrisma()).stockEntry.findMany({
      where: { menuItemId },
      include: entryInclude,
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      take: limit,
    });
  },

  /**
   * Newest-first entries (id + timestamp only) across a set of items — the
   * caller reduces this to one "latest" row per item. Backs the Ombor list's
   * lastEntryAt column.
   */
  async latestOccurredAtByItemIds(menuItemIds: string[], tx?: Tx) {
    return (tx ?? getPrisma()).stockEntry.findMany({
      where: { menuItemId: { in: menuItemIds } },
      orderBy: [{ occurredAt: 'desc' }, { createdAt: 'desc' }],
      select: { menuItemId: true, occurredAt: true },
    });
  },

  /**
   * Money-restocks in a half-open window, excluding entries whose linked
   * expense was reversed (their cash was unwound). Drives the "Xaridlar"
   * finance block after the Purchase model stops being written.
   */
  async listMoneyForRange(start: Date, end: Date, tx?: Tx) {
    return (tx ?? getPrisma()).stockEntry.findMany({
      where: {
        occurredAt: { gte: start, lt: end },
        paidUzs: { not: null },
        expense: { status: { not: 'REVERSED' } },
      },
      include: entryInclude,
      orderBy: [{ occurredAt: 'asc' }],
    });
  },

  async aggregateMoneyForRange(start: Date, end: Date, tx?: Tx) {
    const client = tx ?? getPrisma();
    const where = {
      occurredAt: { gte: start, lt: end },
      paidUzs: { not: null },
      expense: { status: { not: 'REVERSED' as const } },
    };
    const [sum, count] = await Promise.all([
      client.stockEntry.aggregate({ where, _sum: { paidUzs: true } }),
      client.stockEntry.count({ where }),
    ]);
    return { total: sum._sum.paidUzs ?? new Prisma.Decimal(0), count };
  },
};
