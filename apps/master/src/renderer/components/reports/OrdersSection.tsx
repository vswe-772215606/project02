import { useMemo } from 'react';
import type { DailyReport } from '@/api/reports';
import { DataTable, type DataTableColumn } from '@/components/data/DataTable';
import { FieldLabel, RowMoney, RowSub } from '@/components/blocks';
import { formatMoney, formatTime } from '@/lib/format';
import { ORDERS_FIGURES, orderDiscountText, orderMoneyText, orderPayLines, ordersTotals } from '@/lib/report-day-view';
import { ReportStatusBadge, Section } from './report-helpers';

type OrderRow = DailyReport['ordersTable'][number];

export function OrdersSection({ report }: { report: DailyReport }) {
  const totals = useMemo(() => ordersTotals(report), [report]);

  // Column maths (border-box, `p-2` = 16 px per cell), 1236 px window, no side panel: 1236 - 4 (shell seam) - 168
  // (rail) - 2 = 1062 work area; - 24 (DailyView p-pad) - 24 (Collapsible p-pad) - 2 (Section border) - 24 (px-3 below)
  // - 2 (table border) = 986 for the table (971 beside a 15 px scrollbar). Minimum widths: Vaqti 64 + Buyurtma 86 +
  // Joy 184 + Holat 96 + Ovqat jami 132 + Chegirmadan keyin 115 + Xizmat haqi 88 + To'lov 150 = 915.
  const columns: DataTableColumn<OrderRow>[] = [
    {
      key: 'when',
      header: 'Vaqti',
      cell: (row) => <span className="tabular-nums whitespace-nowrap text-muted-foreground">{formatTime(row.at)}</span>,
      width: '64px',
      className: 'h-row', // a data row is at least 48 px even when it holds one line
    },
    {
      key: 'order',
      header: 'Buyurtma',
      cell: (row) => <span className="font-medium tabular-nums">#{row.orderNumber}</span>,
      width: '86px',
    },
    {
      key: 'table',
      header: 'Joy',
      cell: (row) => (
        <span className="block max-w-[168px]">
          <span className="block truncate">{row.tableName ?? 'Olib ketish'}</span>
          <RowSub>{row.waiterName}</RowSub>
        </span>
      ),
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
      width: '132px',
      cell: (row) => {
        const discount = orderDiscountText(row);
        return (
          <span className="min-w-0 text-right">
            <RowMoney className="block">{orderMoneyText(row.status, row.gross)}</RowMoney>
            {discount ? <RowSub>{discount}</RowSub> : null}
            {row.status !== 'CANCELED' && row.discountReason ? (
              <span className="block break-words text-[13px] text-muted-foreground">{row.discountReason}</span>
            ) : null}
          </span>
        );
      },
    },
    {
      key: 'net',
      header: 'Chegirmadan keyin',
      align: 'right',
      width: '115px',
      cell: (row) => <RowMoney>{orderMoneyText(row.status, row.net)}</RowMoney>,
    },
    {
      key: 'service',
      header: 'Xizmat haqi',
      align: 'right',
      width: '88px',
      cell: (row) => <RowMoney>{orderMoneyText(row.status, row.service)}</RowMoney>,
    },
    {
      key: 'pay',
      header: "To'lov",
      align: 'right',
      width: '150px',
      cell: (row) => (
        <span className="flex flex-col items-end">
          {orderPayLines(row).map((l) => (
            <span key={l.key} className="flex items-baseline gap-1.5 whitespace-nowrap">
              {l.label ? <span className="text-[13px] text-muted-foreground">{l.label}</span> : null}
              <RowMoney className={l.key === 'debt' ? 'text-warning-ink' : undefined}>{l.amount}</RowMoney>
            </span>
          ))}
        </span>
      ),
    },
  ];

  return (
    <Section title="Buyurtmalar ro'yxati" contentClassName="px-3 pb-3">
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
