import type { WaiterPay } from '@/api/finance';
import { Row, RowHeader, RowMoney, RowSub, Seam } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { signedMoney } from '@/lib/waiter-pay-view';

const COLUMNS = 'minmax(120px, 1fr) 112px 112px 124px 124px';

/**
 * Ofitsiantlar — each waiter's range of days: Ishlagan, Berilgan, what is left
 * of the range (Davr qoldig'i) and Qoldiq (jami) since the pay start.
 *
 * A Row is a real button that selects the waiter; the payout itself is entered
 * in the panel. A figure below zero means more was given than earned, and the
 * sub-line says so.
 */
export function WaiterPayTable({
  data,
  isLoading,
  selectedId,
  onSelect,
}: {
  data: WaiterPay | undefined;
  isLoading: boolean;
  selectedId: string | null;
  onSelect: (waiterId: string) => void;
}) {
  if (!data || data.waiters.length === 0) {
    return (
      <Seam className="content-start">
        <div className="flex items-center justify-center bg-field px-pad py-16 text-center text-[14px] text-muted-foreground">
          {isLoading ? 'Yuklanmoqda…' : "Bu davrda ofitsiantlar yo'q"}
        </div>
      </Seam>
    );
  }

  /** A signed figure; below zero it carries the words that say why. */
  const balance = (value: string) => {
    const amount = Number(value);
    return (
      <span className="min-w-0">
        <RowMoney className="block">{signedMoney(amount)}</RowMoney>
        {amount < 0 ? <RowSub className="text-right">Ortiqcha</RowSub> : null}
      </span>
    );
  };

  return (
    <Seam className="content-start">
      <RowHeader columns={COLUMNS}>
        <span>Ofitsiant</span>
        <span className="text-right">Ishlagan</span>
        <span className="text-right">Berilgan</span>
        <span className="text-right">Davr qoldig&apos;i</span>
        <span className="text-right">Qoldiq (jami)</span>
      </RowHeader>

      {data.waiters.map((row) => (
        <Row key={row.waiterId} columns={COLUMNS} selected={row.waiterId === selectedId} onClick={() => onSelect(row.waiterId)}>
          <span className="min-w-0 truncate font-semibold">
            {row.waiterName}
            {!row.isActive ? <RowSub>Ishlamaydi</RowSub> : null}
          </span>
          <RowMoney>{formatMoney(row.earned)}</RowMoney>
          <RowMoney>{signedMoney(Number(row.paid))}</RowMoney>
          {balance(row.due)}
          {balance(row.owed)}
        </Row>
      ))}

      <Row inert columns={COLUMNS}>
        <span className="font-semibold uppercase tracking-[0.05em]">Jami</span>
        <RowMoney>{formatMoney(data.totals.earned)}</RowMoney>
        <RowMoney>{signedMoney(Number(data.totals.paid))}</RowMoney>
        <span className="min-w-0">
          <RowMoney className="block">{signedMoney(Number(data.totals.due))}</RowMoney>
        </span>
        <span className="min-w-0">
          <RowMoney className="block">{signedMoney(Number(data.totals.owed))}</RowMoney>
        </span>
      </Row>
    </Seam>
  );
}
