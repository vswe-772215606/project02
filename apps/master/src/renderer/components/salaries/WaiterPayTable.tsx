import type { WaiterPayMonth } from '@/api/finance';
import { Row, RowHeader, RowMoney, RowSub, Seam } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { owedView, signedMoney } from '@/lib/waiter-pay-view';

const COLUMNS = '1fr 140px 140px 170px';

/**
 * Ofitsiantlar — each waiter's month: Ishlagan, Berilgan, and Qoldiq (jami).
 *
 * A Row is a real button that selects the waiter; the payout itself is entered
 * in the panel. Qoldiq below zero means more was given than earned, and the
 * sub-line says so.
 */
export function WaiterPayTable({
  data,
  isLoading,
  selectedId,
  onSelect,
}: {
  data: WaiterPayMonth | undefined;
  isLoading: boolean;
  selectedId: string | null;
  onSelect: (waiterId: string) => void;
}) {
  if (!data || data.waiters.length === 0) {
    return (
      <Seam className="content-start">
        <div className="flex items-center justify-center bg-field px-pad py-16 text-center text-[14px] text-muted-foreground">
          {isLoading ? 'Yuklanmoqda…' : "Bu oyda ofitsiantlar yo'q"}
        </div>
      </Seam>
    );
  }

  const totalOwed = owedView(data.totals.owed);

  return (
    <Seam className="content-start">
      <RowHeader columns={COLUMNS}>
        <span>Ofitsiant</span>
        <span className="text-right">Ishlagan</span>
        <span className="text-right">Berilgan</span>
        <span className="text-right">Qoldiq (jami)</span>
      </RowHeader>

      {data.waiters.map((row) => {
        const owed = owedView(row.owed);
        return (
          <Row key={row.waiterId} columns={COLUMNS} selected={row.waiterId === selectedId} onClick={() => onSelect(row.waiterId)}>
            <span className="min-w-0 truncate font-semibold">
              {row.waiterName}
              {!row.isActive ? <RowSub>Ishlamaydi</RowSub> : null}
            </span>
            <RowMoney>{formatMoney(row.earned)}</RowMoney>
            <RowMoney>{formatMoney(row.paid)}</RowMoney>
            <span className="min-w-0">
              <RowMoney className="block">{signedMoney(owed.over ? -owed.amount : owed.amount)}</RowMoney>
              {owed.over ? <RowSub className="text-right">Ortiqcha berilgan</RowSub> : null}
            </span>
          </Row>
        );
      })}

      <Row inert columns={COLUMNS}>
        <span className="font-semibold uppercase tracking-[0.05em]">Jami</span>
        <RowMoney>{formatMoney(data.totals.earned)}</RowMoney>
        <RowMoney>{formatMoney(data.totals.paid)}</RowMoney>
        <span className="min-w-0">
          <RowMoney className="block">{signedMoney(totalOwed.over ? -totalOwed.amount : totalOwed.amount)}</RowMoney>
        </span>
      </Row>
    </Seam>
  );
}
