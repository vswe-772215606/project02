import { Field, FieldLabel, Row, RowMoney, RowSub } from '@/components/blocks';
import { formatDateTime } from '@/lib/format';
import { payoutAmountText, payoutLine } from '@/lib/payout-view';
import type { DailyLedger } from '@/api/reports';

const COLUMNS = '1fr 140px';

/**
 * What waiters were paid today, line by line (money rules D16): naqd Chiqim, never Xarajat. Rows are
 * read from the ledger's `lines.waiterPayouts` and the Jami is the ledger's `outflow.waiterPayouts`,
 * their sum; the block shows only when it has rows. The day's write-offs are rows of the Xarajat
 * section above (they are Xarajat), so they are not repeated here.
 */
export function WaiterPayoutLines({ ledger }: { ledger: DailyLedger }) {
  const payouts = ledger.lines.waiterPayouts;
  if (payouts.length === 0) return null;

  return (
    <>
      <Field tone="raised" className="py-2">
        <FieldLabel>Ofitsiantlarga berildi (naqd Chiqim)</FieldLabel>
      </Field>
      {payouts.map((row) => (
        <Row key={row.id} columns={COLUMNS}>
          <span className="min-w-0">
            <span className="block truncate">{payoutLine(row)}</span>
            <RowSub>{formatDateTime(row.paidAt)}</RowSub>
          </span>
          <RowMoney className={Number(row.amount) < 0 ? 'text-owed-ink' : undefined}>{payoutAmountText(row.amount)}</RowMoney>
        </Row>
      ))}
      <Row inert columns={COLUMNS}>
        <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Jami</span>
        <RowMoney>{payoutAmountText(ledger.outflow.waiterPayouts)}</RowMoney>
      </Row>
    </>
  );
}
