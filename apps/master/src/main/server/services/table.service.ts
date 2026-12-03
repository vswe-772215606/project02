import { Prisma, TableType } from '@prisma/client';
import { Errors } from '../lib/errors';
import { getPrisma } from '../lib/prisma';
import { tableRepo } from '../repositories/table.repo';

/** `Table.name` is unique: a second table of the same name is a 409, not a 500. */
function asDuplicateName(error: unknown): unknown {
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
    return Errors.Conflict('Bu nomli stol allaqachon bor');
  }
  return error;
}

export const tableService = {
  async list(includeInactive = false) {
    const tables = await tableRepo.listAll(includeInactive);
    const withActiveOrders = await Promise.all(
      tables.map(async (table) => ({
        ...table,
        activeOrderId: await tableRepo.findActiveOrderId(table.id),
      })),
    );

    return withActiveOrders;
  },

  async create(input: { name: string; type: TableType; displayOrder?: number }) {
    try {
      return await tableRepo.create({
        name: input.name,
        type: input.type,
        displayOrder: input.displayOrder ?? 0,
      });
    } catch (error) {
      throw asDuplicateName(error);
    }
  },

  async update(id: string, data: Prisma.TableUpdateInput) {
    try {
      return await getPrisma().$transaction(async (tx) => {
        const existing = await tableRepo.findById(id, tx);
        if (!existing) {
          throw Errors.NotFound('Table');
        }
        // A table that leaves the floor map takes its open order with it: the
        // desktop waiter app draws active tables only, so the order could no
        // longer be opened there. Close or cancel the order first.
        if (data.isActive === false && existing.isActive && await tableRepo.findActiveOrderId(id, tx)) {
          throw Errors.Conflict('Bu stolda ochiq buyurtma bor. Avval buyurtmani yoping.');
        }
        return tableRepo.update(id, data, tx);
      });
    } catch (error) {
      throw asDuplicateName(error);
    }
  },
};
