import { DebtStatus, Prisma } from '@prisma/client';

/** A debt as the nasiya ledger shows it for one day. */
export type DebtLedgerStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'WRITTEN_OFF';

type Repayment = { amount: Prisma.Decimal; paidAt: Date };

type DebtRows = {
  originalAmount: Prisma.Decimal;
  writtenOffAt: Date | null;
  repayments: Repayment[];
};

const zero = () => new Prisma.Decimal(0);
const total = (rows: Repayment[]) => rows.reduce((sum, row) => sum.plus(row.amount), zero());

/**
 * The status a debt takes once a repayment has landed (money rules D14, D24):
 * paid in full → PAID, written off or not; a balance left on a written-off
 * debt keeps it WRITTEN_OFF — its loss stays booked on the write-off day and
 * the rest stays payable; otherwise PARTIAL.
 */
export function debtStatusAfterRepayment(p: { remaining: Prisma.Decimal; writtenOff: boolean }): DebtStatus {
  if (p.remaining.lte(0)) return DebtStatus.PAID;
  return p.writtenOff ? DebtStatus.WRITTEN_OFF : DebtStatus.PARTIAL;
}

/**
 * What a write-off took off the books: the balance the debt held when it was
 * written off — the original less every repayment made before `writtenOffAt`.
 * Null for a debt never written off. (P6 keeps this in a column; until that
 * migration it is derived from the rows, so a repayment back-dated to before
 * the write-off counts as made before it.)
 */
export function writtenOffAmountOf(debt: DebtRows): Prisma.Decimal | null {
  const writtenOffAt = debt.writtenOffAt;
  if (writtenOffAt === null) return null;
  const paidBefore = total(debt.repayments.filter((row) => row.paidAt < writtenOffAt));
  return Prisma.Decimal.max(debt.originalAmount.minus(paidBefore), zero());
}

/**
 * The loss of a written-off debt as it stands: its unpaid balance, the figure `lossesForRange` books. Null for a
 * debt never written off and when it equals what the write-off took off (`writtenOffAmountOf`).
 */
export function lossNowOf(debt: DebtRows & { remainingAmount: Prisma.Decimal }): Prisma.Decimal | null {
  const taken = writtenOffAmountOf(debt);
  if (taken === null) return null;
  const loss = Prisma.Decimal.max(debt.remainingAmount, zero());
  return loss.eq(taken) ? null : loss;
}

/**
 * What a write-off holds as of `asOf`: the original less every repayment made before it. The same figure
 * `debtLedgerRow` shows as `writtenOff`, so a row on Kunlik moliya and on Hisobot tell one story.
 */
export function writtenOffAsOf(debt: DebtRows, asOf: Date): Prisma.Decimal {
  return Prisma.Decimal.max(debt.originalAmount.minus(total(debt.repayments.filter((row) => row.paidAt < asOf))), zero());
}

/**
 * One debt as the nasiya ledger shows it for the day [dayStart, dayEnd).
 * `totalRepaid` is only what was actually paid up to the day's end — never
 * original − remaining, which counted a write-off as repaid (issue 31). A debt
 * written off by the day's end is WRITTEN_OFF with nothing outstanding; what
 * its write-off still holds as of that day's end — the original less everything
 * paid by then — is `writtenOff`, so original = totalRepaid + writtenOff on every
 * day. On the write-off day the row also carries `lossNow`, the loss as it stands:
 * the debt's current `remainingAmount`, the figure `writeOffService.lossesForRange`
 * books as that day's Xarajat. It is sent whenever a payment has reduced it since the write-off (it differs
 * from what the write-off took off), also when it equals the day's end `writtenOff`; null otherwise.
 */
export function debtLedgerRow(
  debt: DebtRows & { remainingAmount: Prisma.Decimal },
  dayStart: Date,
  dayEnd: Date,
): {
  repaidToday: Prisma.Decimal;
  totalRepaid: Prisma.Decimal;
  remaining: Prisma.Decimal;
  writtenOff: Prisma.Decimal;
  lossNow: Prisma.Decimal | null;
  /** What the write-off took off at the moment of the write-off (`writtenOffAmountOf`); null unless it differs from `writtenOff`. */
  writtenOffAtWriteOff: Prisma.Decimal | null;
  status: DebtLedgerStatus;
} {
  const repaidToday = total(debt.repayments.filter((row) => row.paidAt >= dayStart && row.paidAt < dayEnd));
  const totalRepaid = total(debt.repayments.filter((row) => row.paidAt < dayEnd));

  if (debt.writtenOffAt !== null && debt.writtenOffAt < dayEnd) {
    const writtenOff = writtenOffAsOf(debt, dayEnd);
    const loss = Prisma.Decimal.max(debt.remainingAmount, zero());
    const writtenOffToday = debt.writtenOffAt >= dayStart;
    const takenAtWriteOff = writtenOffAmountOf(debt) ?? writtenOff;
    return {
      repaidToday,
      totalRepaid,
      remaining: zero(),
      writtenOff,
      lossNow: writtenOffToday && !loss.eq(takenAtWriteOff) ? loss : null,
      writtenOffAtWriteOff: takenAtWriteOff.eq(writtenOff) ? null : takenAtWriteOff,
      status: 'WRITTEN_OFF',
    };
  }

  const remaining = debt.originalAmount.minus(totalRepaid);
  const status: DebtLedgerStatus = remaining.lte(0) ? 'PAID' : totalRepaid.gt(0) ? 'PARTIAL' : 'OPEN';
  return { repaidToday, totalRepaid, remaining, writtenOff: zero(), lossNow: null, writtenOffAtWriteOff: null, status };
}
