import { Wallet } from 'lucide-react';
import type { DailyReport } from '@/api/reports';
import { FieldLabel } from '@/components/blocks';
import { cashflowView, rowValue, type RowSpec } from '@/lib/report-day-view';
import { Row, Section, toneClass, type Tone } from './report-helpers';
import { cn } from '@/lib/utils';

const ROW_TONE: Partial<Record<NonNullable<RowSpec['tone']>, Tone>> = { muted: 'muted', good: 'good', danger: 'danger' };

/**
 * Kirim va chiqim. Kirim and Chiqim are split Naqd / Karta; Kassa is the drawer's cash alone and
 * Karta has its own strip (money rules D9, D17). Every figure is read from the day ledger's `money`.
 */
export function CashflowSection({ report }: { report: DailyReport }) {
  const v = cashflowView(report);
  const spec = (r: RowSpec) => (
    <Row
      key={r.label}
      label={r.label}
      value={rowValue(r)}
      bold={r.emphasis === 'bold'}
      tone={r.tone === 'good' && Number(r.value) <= 0 ? 'muted' : r.tone ? ROW_TONE[r.tone] : undefined}
    />
  );

  return (
    <Section title="Kirim va chiqim">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-1">
        <div>
          <FieldLabel className="mb-1">Kirim</FieldLabel>
          {v.kirim.map(spec)}
        </div>
        <div>
          <FieldLabel className="mb-1">Chiqim</FieldLabel>
          {v.chiqim.map(spec)}
          <div className="pt-1.5 text-[13px] text-muted-foreground">{v.chiqimNote}</div>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between bg-field-raised px-4 py-3">
        <FieldLabel className="flex items-center gap-2">
          <Wallet className="h-3.5 w-3.5" />
          {v.kassa.label}
        </FieldLabel>
        <div className={cn('text-lg font-semibold tabular-nums', toneClass(v.kassa.tone))}>{v.kassa.value}</div>
      </div>
      <div className="mt-1 bg-field-raised px-4 py-2 text-[17px] tabular-nums text-muted-foreground">{v.karta}</div>
    </Section>
  );
}
