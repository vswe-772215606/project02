import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';

import { expensesApi, type ExpenseItem } from '@/api/expenses';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Screen } from '@/components/layout/Screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MoneyField, Seam } from '@/components/blocks';
import { ExpenseList } from '@/components/expenses/ExpenseList';
import { ExpensePanel } from '@/components/expenses/ExpensePanel';
import { ExpenseCreateDialog } from '@/components/expenses/ExpenseCreateDialog';
import { ExpenseReverseDialog, type ReversalTarget } from '@/components/expenses/ExpenseReverseDialog';
import { ExpenseReturnDialog, type ReturnTarget } from '@/components/expenses/ExpenseReturnDialog';
import { ExpenseWriteOffDialog, type WriteOffTarget } from '@/components/expenses/ExpenseWriteOffDialog';
import { formatMoney } from '@/lib/format';
import { chiqimTile } from '@/lib/expense-tile';
import { dayTileValue, expenseEmptyText } from '@/lib/chiqim-tile';
import { financeApi } from '@/api/finance';
import { PayoutRows } from '@/components/expenses/PayoutRows';
import { tradingDayKey } from '@/lib/trading-day';

/**
 * Chiqimlar — the day's expenses and the repayable-avans lifecycle.
 *
 * The three totals used to vanish the instant a search was typed. They are
 * computed from whatever's currently on screen now — the day's list or the
 * search results — so they never disappear, they just describe a different
 * set.
 */
export function ExpensesPage() {
  usePageTitle('Chiqimlar');

  const [date, setDate] = useState(() => tradingDayKey());
  const [searchQuery, setSearchQuery] = useState('');
  const [openRepayableOnly, setOpenRepayableOnly] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [returnTarget, setReturnTarget] = useState<ReturnTarget | null>(null);
  const [writeOffTarget, setWriteOffTarget] = useState<WriteOffTarget | null>(null);
  const [reversalTarget, setReversalTarget] = useState<ReversalTarget | null>(null);

  const isSearching = searchQuery.trim().length > 0 || openRepayableOnly;

  const { data, isLoading, isFetching } = useQuery({
    queryKey: ['expenses', date],
    queryFn: () => expensesApi.getByDate(date),
    enabled: !isSearching,
  });

  const { data: searchData, isLoading: searchLoading } = useQuery({
    queryKey: ['expenses', 'search', searchQuery, openRepayableOnly],
    queryFn: () =>
      expensesApi.search({
        q: searchQuery.trim() || undefined,
        openRepayable: openRepayableOnly || undefined,
        limit: 200,
      }),
    enabled: isSearching,
  });

  // The day's Chiqim is the ledger's (payouts included); same key as Kunlik moliya, so the cache is shared.
  const { data: daily, isError: dailyFailed } = useQuery({
    queryKey: ['finance', 'daily', date],
    queryFn: () => financeApi.daily(date),
    enabled: !isSearching,
  });

  const items: ExpenseItem[] = isSearching ? (searchData?.items ?? []) : (data?.items ?? []);
  const listLoading = isSearching ? searchLoading : isLoading;

  // The sums of the rows on screen (the day's list or the search results): they feed the search's
  // Chiqim tile and the Qaytishi kutilayotgan avans / Bekor qilingan tiles. The day's Chiqim tile is
  // the ledger's `money.chiqim` from /api/finance/daily (payouts included, D16/D17), never a sum of rows;
  // the expense list's own `totals.cashOut` is expense entries only.
  const totals = useMemo(() => {
    let net = 0;
    let reversal = 0;
    let pendingRepay = 0;
    for (const it of items) {
      net += Number(it.signedAmount);
      if (it.status === 'REVERSAL') reversal += Number(it.amount);
      if (it.repayable && (it.repayStatus === 'PENDING' || it.repayStatus === 'PARTIAL')) {
        pendingRepay += Number(it.remainingAmount ?? '0');
      }
    }
    return { net, reversal, pendingRepay };
  }, [items]);

  const searchTile = chiqimTile({ searching: isSearching, totals: data?.totals, rowsNet: totals.net });
  const dayTile = dayTileValue({ ledger: daily?.ledger, isError: dailyFailed });
  const chiqim = isSearching ? { value: formatMoney(searchTile.amount), note: searchTile.note } : dayTile;
  const payoutCount = isSearching ? 0 : (daily?.ledger.lines.waiterPayouts.length ?? 0);

  const selected = items.find((item) => item.id === selectedId) ?? null;

  return (
    <>
      <Screen
        title="Chiqimlar"
        status={
          <>
            {isFetching ? (
              <span className="text-[13px] text-muted-foreground">Yangilanmoqda…</span>
            ) : null}
            <Input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-40"
              aria-label="Sana"
            />
            <Button onClick={() => setCreateOpen(true)}>Yangi chiqim</Button>
          </>
        }
        panel={
          selected ? (
            <ExpensePanel
              key={selected.id}
              item={selected}
              onReturn={setReturnTarget}
              onWriteOff={setWriteOffTarget}
              onReverse={setReversalTarget}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
              {items.length > 0 ? 'Tafsilotlar uchun chiqimni tanlang' : (expenseEmptyText({ isLoading: listLoading, searching: isSearching, payoutCount }) ?? '')}
            </div>
          )
        }
      >
        <Seam className="content-start">
          <Seam direction="row" columns="1fr 1fr 1fr" className="shrink-0">
            <MoneyField
              label={isSearching ? searchTile.label : 'Chiqim'}
              value={chiqim.value}
              note={chiqim.note}
            />
            <MoneyField
              label="Qaytishi kutilayotgan avans"
              value={formatMoney(totals.pendingRepay)}
              note={isSearching ? 'Qidiruv natijasidagi ochiq avanslar' : 'Bugungi ochiq avanslar'}
            />
            <MoneyField
              label="Bekor qilingan"
              value={formatMoney(totals.reversal)}
              note={isSearching ? 'Qidiruv natijasida' : 'Bugun bekor qilingan chiqimlar'}
            />
          </Seam>

          <ExpenseList
            items={items}
            search={searchQuery}
            onSearchChange={setSearchQuery}
            openRepayableOnly={openRepayableOnly}
            onOpenRepayableOnlyChange={setOpenRepayableOnly}
            selectedId={selectedId}
            onSelect={(item) => setSelectedId(item.id)}
            isLoading={listLoading}
            payoutCount={payoutCount}
          />
          {!isSearching && daily ? <PayoutRows ledger={daily.ledger} /> : null}
        </Seam>
      </Screen>

      <ExpenseCreateDialog
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={(correctionDay) =>
          toast.success(correctionDay ? 'Tuzatish saqlandi, egasiga xabar yuborildi' : 'Chiqim saqlandi')
        }
      />

      <ExpenseReverseDialog
        target={reversalTarget}
        onClose={() => setReversalTarget(null)}
        onSuccess={(correctionDay) =>
          toast.success(correctionDay ? 'Tuzatish saqlandi, egasiga xabar yuborildi' : 'Chiqim bekor qilindi')
        }
      />

      <ExpenseReturnDialog
        target={returnTarget}
        onClose={() => setReturnTarget(null)}
        onSuccess={() => toast.success('Qaytgan avans yozildi')}
      />

      <ExpenseWriteOffDialog
        target={writeOffTarget}
        onClose={() => setWriteOffTarget(null)}
        onSuccess={() => toast.success("Yo'qotish belgilandi")}
      />
    </>
  );
}
