import { Row, RowMoney, RowSub } from '@/components/blocks';
import { formatDateTime } from '@/lib/format';
import { payoutRowLabel } from '@/lib/chiqim-tile';
import { payoutAmountText } from '@/lib/payout-view';
import type { DailyLedger } from '@/api/reports';

/**
 * The day's waiter payouts under the expense list: naqd Chiqim the expense totals do not hold.
 * Read-only: no selection, no panel, no undo — Maoshlar records and corrects payouts.
 */
export function PayoutRows({ payouts }: { payouts: DailyLedger['lines']['waiterPayouts'] }) {
  if (payouts.length === 0) return null;
  return (
    <>
      {payouts.map((p) => (
        <Row key={p.id} inert columns="1fr 140px">
          <span className="min-w-0">
            <span className="block truncate">{payoutRowLabel(p.waiterName)}</span>
            <RowSub>
              {p.note ? `${p.note} · ` : ''}
              {formatDateTime(p.paidAt)}
            </RowSub>
          </span>
          <RowMoney className={Number(p.amount) < 0 ? 'text-owed' : undefined}>{payoutAmountText(p.amount)}</RowMoney>
        </Row>
      ))}
    </>
  );
}
