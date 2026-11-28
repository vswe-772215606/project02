import type { DailyReport } from '@/api/reports';
import { FieldLabel } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { grandSummaryGroups, rowValue, type Group as GroupSpec, type RowSpec } from '@/lib/report-day-view';
import { Section } from './report-helpers';
import { cn } from '@/lib/utils';

/**
 * Kun yakuniy hisoboti: Sotuv, Kirim, Chiqim, Nasiya holati and the Yakuniy natija, in the
 * ledger's words. Every figure is read from the report's `ledger.money` or a named ledger field
 * (lib/report-day-view); nothing is added up here.
 */
export function GrandSummarySection({ report }: { report: DailyReport }) {
  const money = report.ledger.money;

  return (
    <Section title="Yakuniy hisobot">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-8 gap-y-6">
        {grandSummaryGroups(report).map((g) => (
          <Group key={g.title} title={g.title} rows={g.rows} highlight={g.highlight} note={g.note} />
        ))}
      </div>

      {/* Single-line bottom strip with the headline number — easy to spot in print */}
      <div className="mt-6 border-t pt-4 flex flex-col md:flex-row md:items-baseline md:justify-between gap-2">
        <FieldLabel>Bugungi foyda</FieldLabel>
        <div
          className={cn(
            'text-3xl font-bold tabular-nums leading-none',
            Number(money.foyda) > 0 && 'text-success-ink',
            Number(money.foyda) < 0 && 'text-destructive-ink',
          )}
        >
          {formatMoney(money.foyda)} <span className="text-base text-muted-foreground font-normal">so&apos;m</span>
        </div>
      </div>
    </Section>
  );
}

function Group({ title, rows, highlight, note }: GroupSpec) {
  return (
    <div className={cn(highlight && 'bg-field-raised p-4 -m-1')}>
      <FieldLabel className="mb-2">{title}</FieldLabel>
      <div className="space-y-0">
        {rows.map((row, idx) => (
          <SummaryRow key={`${row.label}-${idx}`} row={row} />
        ))}
      </div>
      {note ? <div className="pt-1.5 text-[13px] text-muted-foreground">{note}</div> : null}
    </div>
  );
}

function SummaryRow({ row }: { row: RowSpec }) {
  const valueText = rowValue(row);

  return (
    <div className="flex items-baseline justify-between gap-3 py-1.5 border-b border-border/40 last:border-0">
      <div className="min-w-0">
        <div
          className={cn(
            'text-sm',
            row.emphasis === 'total' && 'font-semibold',
            row.tone === 'muted' && 'text-muted-foreground',
          )}
        >
          {row.label}
        </div>
        {row.hint && <div className="mt-0.5 text-[13px] text-muted-foreground">{row.hint}</div>}
      </div>
      <span
        className={cn(
          'text-[17px] tabular-nums whitespace-nowrap',
          (row.emphasis === 'bold' || row.emphasis === 'subtotal') && 'font-semibold',
          row.emphasis === 'total' && 'text-lg font-bold',
          row.tone === 'good' && 'text-success-ink',
          row.tone === 'warn' && 'text-warning-ink',
          row.tone === 'danger' && 'text-destructive-ink',
          row.tone === 'expense' && 'text-warning-ink',
          row.tone === 'muted' && 'text-muted-foreground',
        )}
      >
        {valueText}
      </span>
    </div>
  );
}
