import type { DayMoney } from '@/api/reports';
import { MoneyField, Seam } from '@/components/blocks';
import { pnlTiles } from '@/lib/report-day-view';

/**
 * The headline figures, led at the top of the report: Sotuv, Tan narx, Xarajat, Foyda.
 *
 * The Kunlik and Umumiy tabs both carry the ledger's `money`, so one tile row serves both. Every
 * value is read from it; this component performs no arithmetic (money rules D17).
 */
export function PnlSummaryTiles({ money }: { money: DayMoney }) {
  return (
    <Seam direction="row" wrap className="content-start">
      {pnlTiles(money).map((t) => (
        <MoneyField key={t.label} label={t.label} value={t.value} unit="so'm" note={t.note} />
      ))}
    </Seam>
  );
}
