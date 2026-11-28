import { Field, FieldLabel, Row, RowMoney, RowSub } from '@/components/blocks';
import { formatDateTime, formatMoney } from '@/lib/format';
import { payoutAmountText, payoutLine, payoutsTotal, writeOffLine, writeOffsTotal } from '@/lib/payout-view';
import type { DailyLedger } from '@/api/reports';

const COLUMNS = '1fr 140px';

function Head({ title }: { title: string }) {
  return (
    <Field tone="raised" className="py-2">
      <FieldLabel>{title}</FieldLabel>
    </Field>
  );
}

/**
 * What the day gave up on and what waiters were paid, line by line (money rules D14, D16).
 * Write-offs are Xarajat; payouts are naqd Chiqim. Rows are read from the ledger; each block
 * shows only when it has rows, and each ends with the "Jami" of the rows listed.
 */
export function WriteOffAndPayoutLines({ ledger }: { ledger: DailyLedger }) {
  const writeOffs = ledger.lines.writeOffs;
  const payouts = ledger.lines.waiterPayouts;
  if (writeOffs.length === 0 && payouts.length === 0) return null;

  return (
    <>
      {writeOffs.length > 0 ? (
        <>
          <Head title="Hisobdan chiqarilganlar (Xarajat)" />
          {writeOffs.map((row) => (
            <Row key={`${row.kind}-${row.id}`} columns={COLUMNS}>
              <span className="min-w-0">
                <span className="block truncate">{writeOffLine(row)}</span>
                <RowSub>{formatDateTime(row.writtenOffAt)}</RowSub>
              </span>
              <RowMoney>{formatMoney(row.amount)}</RowMoney>
            </Row>
          ))}
          <Row inert columns={COLUMNS}>
            <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Jami</span>
            <RowMoney>{formatMoney(writeOffsTotal(writeOffs))}</RowMoney>
          </Row>
        </>
      ) : null}
      {payouts.length > 0 ? (
        <>
          <Head title="Ofitsiantlarga berildi (naqd Chiqim)" />
          {payouts.map((row) => (
            <Row key={row.id} columns={COLUMNS}>
              <span className="min-w-0">
                <span className="block truncate">{payoutLine(row)}</span>
                <RowSub>{formatDateTime(row.paidAt)}</RowSub>
              </span>
              <RowMoney className={Number(row.amount) < 0 ? 'text-owed' : undefined}>{payoutAmountText(row.amount)}</RowMoney>
            </Row>
          ))}
          <Row inert columns={COLUMNS}>
            <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Jami</span>
            <RowMoney>{payoutAmountText(String(payoutsTotal(payouts)))}</RowMoney>
          </Row>
        </>
      ) : null}
    </>
  );
}
