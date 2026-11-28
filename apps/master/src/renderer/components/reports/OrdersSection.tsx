import { useMemo } from 'react';
import type { DailyReport } from '@/api/reports';
import { DataTable, type DataTableColumn } from '@/components/data/DataTable';
import { DateTimeCell } from '@/components/data/DateCell';
import { FieldLabel, RowMoney, RowSub } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { ORDERS_FIGURES, orderMoneyText, ordersTotals } from '@/lib/report-day-view';
import { ReportStatusBadge, Section } from './report-helpers';

type OrderRow = DailyReport['ordersTable'][number];

export function OrdersSection({ report }: { report: DailyReport }) {
  const totals = useMemo(() => ordersTotals(report), [report]);

  const columns: DataTableColumn<OrderRow>[] = [
    {
      key: 'when',
      header: 'Vaqti',
      cell: (row) => <DateTimeCell value={row.at} className="text-muted-foreground" />,
      width: '160px',
    },
    {
      key: 'order',
      header: 'Buyurtma',
      cell: (row) => <span className="font-medium tabular-nums">#{row.orderNumber}</span>,
      width: '84px',
    },
    {
      key: 'table',
      header: 'Joy',
      cell: (row) => <span>{row.tableName ?? 'Olib ketish'}</span>,
      width: '100px',
    },
    {
      key: 'waiter',
      header: 'Ofitsiant',
      cell: (row) => <span className="text-muted-foreground">{row.waiterName}</span>,
      width: '120px',
    },
    {
      key: 'status',
      header: 'Holat',
      cell: (row) => <ReportStatusBadge status={row.status} />,
      width: '96px',
    },
    {
      key: 'gross',
      header: 'Ovqat jami',
      align: 'right',
      width: '150px',
      cell: (row) => (
        <span className="min-w-0 text-right">
          <RowMoney className="block">{orderMoneyText(row.status, row.gross)}</RowMoney>
          {row.status !== 'CANCELED' ? <RowSub>Chegirma: {orderMoneyText(row.status, row.discount)}</RowSub> : null}
          {row.status !== 'CANCELED' && row.discountReason ? <RowSub>{row.discountReason}</RowSub> : null}
        </span>
      ),
    },
    {
      key: 'net',
      header: 'Chegirmadan keyin',
      align: 'right',
      width: '120px',
      cell: (row) => <RowMoney>{orderMoneyText(row.status, row.net)}</RowMoney>,
    },
    {
      key: 'service',
      header: 'Xizmat haqi',
      align: 'right',
      width: '96px',
      cell: (row) => <RowMoney>{orderMoneyText(row.status, row.service)}</RowMoney>,
    },
    {
      key: 'cash',
      header: 'Naqd',
      align: 'right',
      width: '96px',
      cell: (row) => <RowMoney>{orderMoneyText(row.status, row.cash)}</RowMoney>,
    },
    {
      key: 'card',
      header: 'Karta',
      align: 'right',
      width: '96px',
      cell: (row) => <RowMoney>{orderMoneyText(row.status, row.card)}</RowMoney>,
    },
    {
      key: 'debt',
      header: 'Nasiya',
      align: 'right',
      width: '96px',
      cell: (row) => (
        <RowMoney className={Number(row.debt) > 0 ? 'text-warning-ink' : ''}>{orderMoneyText(row.status, row.debt)}</RowMoney>
      ),
    },
  ];

  return (
    <Section title="Buyurtmalar ro'yxati">
      <DataTable
        columns={columns}
        data={report.ordersTable}
        rowKey={(row) => row.orderId}
        emptyState={<span className="text-sm">Tanlangan sana uchun buyurtmalar topilmadi</span>}
      />
      {report.ordersTable.length > 0 && (
        <div className="mt-3 grid grid-cols-2 gap-2 bg-field-raised px-4 py-2 sm:grid-cols-7">
          <div className="col-span-full">
            <RowSub>Jami — faqat yopilgan buyurtmalar</RowSub>
          </div>
          {ORDERS_FIGURES.map((f) => (
            <Totaled key={f.key} label={f.label} value={formatMoney(totals[f.key])} bold={f.key === 'net'} />
          ))}
        </div>
      )}
    </Section>
  );
}

function Totaled({ label, value, bold }: { label: string; value: string; bold?: boolean }) {
  return (
    <div className="flex flex-col">
      <FieldLabel>{label}</FieldLabel>
      <span className={`text-[17px] tabular-nums ${bold ? 'font-semibold' : ''}`}>{value}</span>
    </div>
  );
}
