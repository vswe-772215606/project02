import { getPrisma } from '../lib/prisma';

const INDEX_NAME = 'one_active_order_per_table';

/**
 * One open order per table, held by the database itself.
 *
 * The first migrations created this index; two later ones rebuilt the `Order`
 * table and it went with the old table. Prisma's schema cannot express a
 * partial index, so any future rebuild would drop it again — which is why it is
 * put back here, at every start, rather than by one more migration. The
 * service checks the same rule inside its transaction; this is the net under it.
 *
 * Never throws and never blocks a start: a till that somehow holds two open
 * orders on one table keeps working on the service's check, and says so in the log.
 */
export async function ensureOpenOrderIndex(): Promise<string> {
  try {
    const prisma = getPrisma();
    const existing = await prisma.$queryRawUnsafe<Array<{ name: string }>>(
      `SELECT name FROM sqlite_master WHERE type = 'index' AND name = '${INDEX_NAME}'`,
    );
    if (existing.length > 0) return 'present';

    const doubled = await prisma.$queryRawUnsafe<Array<{ tableId: string }>>(
      `SELECT "tableId" FROM "Order"
        WHERE "status" IN ('DRAFT', 'SENT') AND "tableId" IS NOT NULL
        GROUP BY "tableId" HAVING COUNT(*) > 1`,
    );
    if (doubled.length > 0) {
      return `not created: ${doubled.length} table(s) hold two open orders now; it will be tried again at the next start`;
    }

    await prisma.$executeRawUnsafe(
      `CREATE UNIQUE INDEX IF NOT EXISTS "${INDEX_NAME}" ON "Order" ("tableId")
        WHERE "status" IN ('DRAFT', 'SENT') AND "tableId" IS NOT NULL`,
    );
    return 'created';
  } catch (error) {
    return `not created: ${error instanceof Error ? error.message : String(error)}`;
  }
}
