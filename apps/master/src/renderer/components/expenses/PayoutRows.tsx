import { Field, FieldLabel, Row, RowMoney, RowSub } from '@/components/blocks';
import { formatDateTime } from '@/lib/format';
import { payoutBlock, payoutRowLabel } from '@/lib/chiqim-tile';
import { payoutAmountText } from '@/lib/payout-view';
import type { DailyLedger } from '@/api/reports';

const COLUMNS = '1fr 140px';

/**
 * The day's waiter payouts under the expense list: naqd Chiqim the expense totals do not hold, under
 * their own heading with the ledger's subtotal. Read-only: no selection, no panel, no undo — Maoshlar
 * records and corrects payouts.
 */
export function PayoutRows({ ledger }: { ledger: Pick<DailyLedger, 'outflow' | 'lines'> }) {
  const block = payoutBlock(ledger);
  if (!block) return null;
  return (
    <>
      <Field tone="raised" className="py-2">
        <FieldLabel>{block.title}</FieldLabel>
      </Field>
      {block.rows.map((p) => (
        <Row key={p.id} inert columns={COLUMNS}>
          <span className="min-w-0">
            <span className="block truncate">{payoutRowLabel(p.waiterName)}</span>
            <RowSub>
              {p.note ? `${p.note} · ` : ''}
              {formatDateTime(p.paidAt)}
            </RowSub>
          </span>
          <RowMoney className={Number(p.amount) < 0 ? 'text-owed-ink' : undefined}>{payoutAmountText(p.amount)}</RowMoney>
        </Row>
      ))}
      <Row inert columns={COLUMNS}>
        <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Jami</span>
        <RowMoney>{payoutAmountText(block.subtotal)}</RowMoney>
      </Row>
    </>
  );
}
