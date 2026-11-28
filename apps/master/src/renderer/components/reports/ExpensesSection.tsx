import type { DailyReport } from '@/api/reports';
import { DataTable, type DataTableColumn } from '@/components/data/DataTable';
import { DateTimeCell } from '@/components/data/DateCell';
import { FieldLabel, RowMoney } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { expenseCategoryRows, expenseSummaryNote, expenseSummaryRows, paymentLabel } from '@/lib/report-day-view';
import { Row, Section } from './report-helpers';

type ExpenseItem = DailyReport['expenses']['items'][number];

export function ExpensesSection({ report }: { report: DailyReport }) {
  // The parts of the Chiqim in "Qisqa hisob": categories, then Ofitsiantlarga berildi on a payout day.
  const categoryRows = expenseCategoryRows(report);
  const columns: DataTableColumn<ExpenseItem>[] = [
    {
      key: 'when',
      header: 'Vaqti',
      cell: (row) => <DateTimeCell value={row.occurredAt} className="text-muted-foreground" />,
      width: '160px',
    },
    {
      key: 'category',
      header: 'Turkum',
      cell: (row) => <span className="font-medium">{row.categoryName}</span>,
    },
    {
      key: 'reason',
      header: 'Sabab',
      cell: (row) => <span className="text-muted-foreground">{row.reason}</span>,
    },
    {
      key: 'payment',
      header: "To'lov",
      cell: (row) => <span className="text-muted-foreground">{paymentLabel(row.paymentMethod)}</span>,
      width: '90px',
    },
    {
      key: 'amount',
      header: 'Summa',
      align: 'right',
      cell: (row) => (
        <RowMoney className={cn(row.status === 'REVERSAL' && 'text-destructive-ink')}>
          {formatMoney(row.signedAmount)}
        </RowMoney>
      ),
    },
  ];

  return (
    <Section title="Chiqimlar">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1.6fr)_minmax(260px,1fr)]">
        <DataTable
          columns={columns}
          data={report.expenses.items}
          rowKey={(row) => row.id}
          emptyState={<span className="text-sm">Tanlangan sana uchun chiqimlar topilmadi</span>}
        />

        <div className="space-y-4">
          <div>
            <FieldLabel className="mb-1">Qisqa hisob</FieldLabel>
            {expenseSummaryRows(report).map((r) => (
              <Row key={r.label} label={r.label} value={r.value} bold={r.bold} />
            ))}
            <div className="pt-1.5 text-[13px] text-muted-foreground">{expenseSummaryNote(report)}</div>
          </div>

          <div>
            <FieldLabel className="mb-1">Turkumlar bo'yicha</FieldLabel>
            {categoryRows.length === 0 ? (
              <div className="py-2 text-[13px] text-muted-foreground">Turkumlar bo'yicha chiqim yo'q</div>
            ) : (
              categoryRows.map((row) => <Row key={row.key} label={row.label} value={row.value} />)
            )}
          </div>
        </div>
      </div>
    </Section>
  );
}
