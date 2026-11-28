import type { MonthlyDayRow, MonthlyReport } from '@/api/reports';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { DataTable, type DataTableColumn } from '@/components/data/DataTable';
import { RowMoney } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { MONTH_TABLE_HEAD, monthlyRowCells, monthlyTotalsRow } from '@/lib/report-range-view';

type Props = {
  report: MonthlyReport;
  onSelectDay: (day: MonthlyDayRow) => void;
};

function dayLabel(dateStr: string): string {
  const parts = dateStr.split('-');
  const day = parts[2] ?? '';
  return Number(day).toString();
}

function weekdayLabel(dateStr: string): string {
  // Parse the YYYY-MM-DD as a UTC midnight instant so getUTCDay() gives the
  // calendar weekday of that date, identical in any TZ. Avoids the
  // server-local getDay() drift.
  const d = new Date(`${dateStr}T00:00:00Z`);
  const names = ['Yak', 'Du', 'Se', 'Cho', 'Pa', 'Ju', 'Sha'];
  const dayOfWeek = d.getUTCDay();
  return names[dayOfWeek] ?? '';
}

/*
 * Width at 1236 px, no side panel: 1236 - 4 - 168 - 2 = 1062 work area; - 24 (view p-pad) - 2 (Card border) - 24
 * (CardContent px-3) - 2 (table border) = 1010 (995 beside a 15 px scrollbar). Nine auto columns, 16 px cell padding:
 * Sana 80 + Buyurtmalar (header "BUYURTMALAR", 104-113) + 7 money columns of 8-digit totals (8 digits + 2 spaces + a
 * sign at 17 px semibold, 95-101 + 16 = 111-117) = 961-1012 in all, so the old 6rem Sana and p-6 content padding
 * (986 wide) left no room for it.
 */
export function MonthlyTable({ report, onSelectDay }: Props) {
  // Every day in the month, including days with no activity — a blank row is
  // how a closed day shows up, so filtering them out would hide it.
  const rows = report.daily;
  const totalsRow = monthlyTotalsRow(report);

  const columns: DataTableColumn<MonthlyDayRow>[] = [
    {
      key: 'date',
      header: MONTH_TABLE_HEAD[0],
      cell: (row) =>
        row === totalsRow ? (
          <div className="font-semibold">Oy jami</div>
        ) : (
          <div className="font-medium tabular-nums">
            {dayLabel(row.date)}{' '}
            <span className="text-[13px] font-normal text-muted-foreground">
              {weekdayLabel(row.date)}
            </span>
          </div>
        ),
      width: '5rem',
    },
    {
      key: 'orders',
      header: MONTH_TABLE_HEAD[1],
      align: 'right',
      cell: (row) => <span className="tabular-nums">{row.sales.closedOrders}</span>,
    },
    {
      key: 'sotuv',
      header: MONTH_TABLE_HEAD[2],
      align: 'right',
      cell: (row) => <RowMoney>{monthlyRowCells(row).sotuv}</RowMoney>,
    },
    {
      key: 'tanNarx',
      header: MONTH_TABLE_HEAD[3],
      align: 'right',
      cell: (row) => <RowMoney className="text-muted-foreground">{monthlyRowCells(row).tanNarx}</RowMoney>,
    },
    {
      key: 'xarajat',
      header: MONTH_TABLE_HEAD[4],
      align: 'right',
      cell: (row) => <RowMoney className="text-muted-foreground">{monthlyRowCells(row).xarajat}</RowMoney>,
    },
    {
      key: 'foyda',
      header: MONTH_TABLE_HEAD[5],
      align: 'right',
      cell: (row) => {
        const c = monthlyRowCells(row);
        return <RowMoney className={c.foydaSign === 'good' ? 'text-success-ink' : 'text-destructive-ink'}>{c.foyda}</RowMoney>;
      },
    },
    {
      key: 'chiqim',
      header: MONTH_TABLE_HEAD[6],
      align: 'right',
      cell: (row) => <RowMoney className="text-warning-ink">{monthlyRowCells(row).chiqim}</RowMoney>,
    },
    {
      key: 'kassa',
      header: MONTH_TABLE_HEAD[7],
      align: 'right',
      cell: (row) => {
        const c = monthlyRowCells(row);
        return <RowMoney className={c.kassaSign === 'good' ? undefined : 'text-destructive-ink'}>{c.kassa}</RowMoney>;
      },
    },
    {
      key: 'outstanding',
      header: MONTH_TABLE_HEAD[8],
      align: 'right',
      cell: (row) => {
        const v = Number(row.debtSnapshot.outstandingTotal);
        return (
          <RowMoney className={v > 0 ? 'text-destructive-ink' : 'text-muted-foreground'}>
            {formatMoney(row.debtSnapshot.outstandingTotal)}
          </RowMoney>
        );
      },
    },
  ];

  return (
    <Card data-print-keep>
      <CardHeader>
        <CardTitle>Kunlik ko'rsatkichlar</CardTitle>
        <p className="text-sm text-muted-foreground">
          Qatorni bossangiz o'sha kunning to'liq hisoboti ochiladi.
        </p>
      </CardHeader>
      <CardContent className="px-3 pb-3">
        <DataTable
          columns={columns}
          data={rows}
          rowKey={(row) => row.date}
          onRowClick={onSelectDay}
          footer={totalsRow}
          emptyState="Bu oyda ma'lumot yo'q."
        />
      </CardContent>
    </Card>
  );
}
