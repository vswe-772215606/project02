import { Prisma } from '@prisma/client';
import { getPrisma } from '../lib/prisma';

type Tx = Prisma.TransactionClient;

const include = { closedBy: { select: { id: true, fullName: true } } } satisfies Prisma.DayCloseInclude;

export const dayCloseRepo = {
  async latest(tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findFirst({ orderBy: { closedAt: 'desc' }, include });
  },

  async findByDay(day: string) {
    return getPrisma().dayClose.findUnique({ where: { day }, include });
  },

  async findById(id: string, tx?: Tx) {
    return (tx ?? getPrisma()).dayClose.findUnique({ where: { id }, include });
  },

  /** The close whose window [windowStart, closedAt) contains the moment. */
  async findCovering(at: Date) {
    return getPrisma().dayClose.findFirst({
      where: { windowStart: { lte: at }, closedAt: { gt: at } },
      include,
    });
  },

  async create(data: Prisma.DayCloseUncheckedCreateInput, tx: Tx) {
    return tx.dayClose.create({ data, include });
  },

  async hasNext(id: string, tx: Tx): Promise<boolean> {
    return (await tx.dayClose.count({ where: { previousCloseId: id } })) > 0;
  },

  async update(id: string, data: Prisma.DayCloseUncheckedUpdateInput, tx: Tx) {
    return tx.dayClose.update({ where: { id }, data, include });
  },

  /** True only for the call that set it; a second call finds it already set. */
  async markReportSent(id: string, at: Date): Promise<boolean> {
    const r = await getPrisma().dayClose.updateMany({
      where: { id, reportSentAt: null },
      data: { reportSentAt: at },
    });
    return r.count === 1;
  },
};
