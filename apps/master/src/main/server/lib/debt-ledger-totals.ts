import { Prisma } from '@prisma/client';

type LedgerRow = { originalAmount: string; repaidToday: string; totalRepaid: string; remainingAmount: string };

/**
 * The totals under the nasiya ledger of one day, summed here once so no screen
 * adds the rows up itself. Money strings in, money strings out.
 */
export function debtLedgerTotals(rows: LedgerRow[]) {
  const sum = (pick: (row: LedgerRow) => string) =>
    rows.reduce((total, row) => total.plus(pick(row)), new Prisma.Decimal(0)).toFixed(0);
  return {
    original: sum((r) => r.originalAmount),
    repaidToday: sum((r) => r.repaidToday),
    totalRepaid: sum((r) => r.totalRepaid),
    remaining: sum((r) => r.remainingAmount),
  };
}
