import { TrendingDown, TrendingUp } from 'lucide-react';
import type { DailyReport } from '@/api/reports';
import { FieldLabel } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { signedKassa } from '@/lib/day-money-view';
import { foydaRows, rowValue, type RowSpec } from '@/lib/report-day-view';
import { Row, Section, type Tone } from './report-helpers';
import { cn } from '@/lib/utils';

type ProfitProps = {
  label: string;
  value: string;
};

function ProfitHeadline({ label, value, shown, prominent }: ProfitProps & { shown?: string; prominent?: boolean }) {
  const n = Number(value);
  const isProfit = n > 0;
  const isLoss = n < 0;
  const Icon = isLoss ? TrendingDown : TrendingUp;

  return (
    <div className="flex flex-col gap-1 bg-field p-5" data-print-keep>
      <div className="flex items-center justify-between gap-3">
        <FieldLabel>{label}</FieldLabel>
        <Icon
          className={cn(
            'h-5 w-5',
            isProfit && 'text-success-ink',
            isLoss && 'text-destructive-ink',
            !isProfit && !isLoss && 'text-muted-foreground',
          )}
          strokeWidth={2}
        />
      </div>
      <div
        className={cn(
          'tabular-nums font-bold leading-tight',
          prominent ? 'text-4xl xl:text-5xl' : 'text-3xl',
          isProfit && 'text-success-ink',
          isLoss && 'text-destructive-ink',
        )}
      >
        {shown ?? formatMoney(value)}
      </div>
    </div>
  );
}

const ROW_TONE: Partial<Record<NonNullable<RowSpec['tone']>, Tone>> = { muted: 'muted', good: 'good', danger: 'danger' };

export function ResultsSection({ report }: { report: DailyReport }) {
  const money = report.ledger.money;
  const paymentDiff = Number(report.checks.salesVsPayments.difference);

  return (
    <Section title="Bugungi natija">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <ProfitHeadline label="Foyda" value={money.foyda} prominent />
        <ProfitHeadline label="Kassa" value={money.kassa} shown={signedKassa(money.kassa)} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <FieldLabel className="mb-1">Foyda hisobi</FieldLabel>
          {foydaRows(money).map((r) => (
            <Row key={r.label} label={r.label} value={rowValue(r)} bold={r.emphasis === 'bold'} tone={r.tone ? ROW_TONE[r.tone] : undefined} />
          ))}
        </div>

        <div>
          <FieldLabel className="mb-1">To'lov tekshiruvi</FieldLabel>
          <Row label="Chek summasi" value={formatMoney(report.checks.salesVsPayments.billedTotal)} />
          <Row label="To'lovlar yig'indisi" value={formatMoney(report.checks.salesVsPayments.paymentTotal)} />
          <Row
            label="Tafovut"
            value={formatMoney(report.checks.salesVsPayments.difference)}
            bold
            tone={paymentDiff === 0 ? 'good' : 'danger'}
          />
        </div>
      </div>
    </Section>
  );
}
