import { useMemo, useState } from 'react';
import { useQueries, useQuery } from '@tanstack/react-query';

import { ordersApi, type Order } from '@/api/orders';
import { usePageTitle } from '@/hooks/usePageTitle';
import { shiftDayKey, tradingDayKey } from '@/lib/trading-day';
import { ORDER_TABS, ORDER_TAB_LABELS, isOpenOrder, orderTabDate, type OrderStatus } from '@/lib/order-history';
import { Screen } from '@/components/layout/Screen';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { OrderList } from '@/components/orders/OrderList';
import { OrderPanel } from '@/components/orders/OrderPanel';
import { CancelOrderDialog } from '@/components/orders/CancelOrderDialog';

/** "2026-12-10" -> "10.12.2026", the way the till shows dates. */
function formatDayKey(key: string): string {
  const [y, m, d] = key.split('-');
  return `${d}.${m}.${y}`;
}

/**
 * Buyurtmalar — order history and detail.
 *
 * The list scopes to one status tab; the panel holds whichever order is
 * selected, its lines, and the one action its status allows. Cancelling
 * asks for a reason in a dialog.
 *
 * SENT and DRAFT are live state and stay unscoped — they are small by
 * definition, and a draft left open since yesterday is the one the admin came
 * to find. CLOSED and CANCELED are scoped to the trading day, because they
 * only grow. The tabs and that rule are `lib/order-history.ts`.
 *
 * Those two tabs are listed for one day, picked in a row of its own above the
 * search (Bugun, Kecha, any date): at 05:00 the previous day's orders leave
 * "today", and without it they could not be seen again. The row is always on
 * screen, because hidden behind the Yopilgan tab nobody found it (0.2.4 on the
 * till's 1024px screen). Picking a day from an open tab opens Yopilgan, since
 * open orders have no day. Nothing is ever deleted.
 */
export function OrdersPage() {
  usePageTitle('Buyurtmalar');

  const [activeTab, setActiveTab] = useState<OrderStatus>('SENT');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cancelTarget, setCancelTarget] = useState<Order | null>(null);
  // null = the current trading day, so the screen rolls over at 05:00 by itself.
  const [pickedDay, setPickedDay] = useState<string | null>(null);

  // Trading day (05:00 to 05:00 Tashkent), matching the server's bucketing and
  // independent of the browser's timezone.
  const today = tradingDayKey();
  const yesterday = shiftDayKey(today, -1);
  const day = pickedDay ?? today;
  const pickDay = (next: string) => {
    setPickedDay(next === today ? null : next);
    if (isOpenOrder(activeTab) && next !== today) setActiveTab('CLOSED');
    setSelectedId(null);
  };
  const showsDay = !isOpenOrder(activeTab);

  const dayPicker = (
    <div className="flex flex-wrap items-center gap-seam bg-field px-pad py-2">
      <span className="text-[14px] text-muted-foreground">Kun:</span>
      <Button size="sm" variant={showsDay && day === today ? 'default' : 'secondary'} onClick={() => pickDay(today)}>
        Bugun
      </Button>
      <Button size="sm" variant={showsDay && day === yesterday ? 'default' : 'secondary'} onClick={() => pickDay(yesterday)}>
        Kecha
      </Button>
      <Input
        type="date"
        value={day}
        max={today}
        onChange={(e) => {
          if (e.target.value) pickDay(e.target.value);
        }}
        className="w-[168px]"
        aria-label="Sana"
      />
      {showsDay && day !== today ? (
        <span className="text-[14px] font-medium">{formatDayKey(day)} kungi buyurtmalar</span>
      ) : null}
    </div>
  );

  // One query per tab, so a tab's count is the number of rows that tab shows.
  // The count used to come from a separate unfiltered call, which the server
  // answers with active orders only — CLOSED and CANCELED were never in it, so
  // both tabs read "0" above the rows they were listing.
  const tabQueries = useQueries({
    queries: ORDER_TABS.map((status) => ({
      queryKey: ['orders', status, orderTabDate(status, day) ?? 'all'] as const,
      queryFn: () => ordersApi.list({ status, date: orderTabDate(status, day) }),
      refetchInterval: 10000,
    })),
  });

  const orders = useMemo(
    () => tabQueries[ORDER_TABS.indexOf(activeTab)]?.data ?? [],
    [tabQueries, activeTab],
  );

  const counts = useMemo(() => {
    const acc: Record<string, number> = {};
    ORDER_TABS.forEach((status, index) => {
      acc[status] = tabQueries[index]?.data?.length ?? 0;
    });
    return acc;
  }, [tabQueries]);

  const filteredOrders = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return orders;
    return orders.filter(
      (order) =>
        (order.orderNumber?.toLowerCase().includes(q) ?? false) ||
        (order.tableName?.toLowerCase().includes(q) ?? false),
    );
  }, [orders, search]);

  const selectedSummary = useMemo(
    () => orders.find((order) => order.id === selectedId) ?? null,
    [orders, selectedId],
  );

  // The list payload carries no lines (see ApprovalQueuePage) — the panel
  // needs them, so fetch the selected order in full.
  const { data: fullOrder } = useQuery({
    queryKey: ['orders', selectedId],
    queryFn: () => ordersApi.getById(selectedId as string),
    enabled: selectedId !== null,
  });

  const panelOrder = fullOrder ?? selectedSummary;

  return (
    <>
      <Screen
        title="Buyurtmalar"
        status={
          <>
            {ORDER_TABS.map((status) => (
              <Button
                key={status}
                size="sm"
                variant={activeTab === status ? 'default' : 'secondary'}
                onClick={() => {
                  setActiveTab(status);
                  setSelectedId(null);
                }}
              >
                {ORDER_TAB_LABELS[status]} {counts[status] ?? 0}
              </Button>
            ))}
          </>
        }
        panel={
          panelOrder ? (
            <OrderPanel key={panelOrder.id} order={panelOrder} onCancel={setCancelTarget} />
          ) : (
            <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
              Buyurtmani tanlang
            </div>
          )
        }
      >
        <OrderList
          orders={filteredOrders}
          search={search}
          onSearchChange={setSearch}
          selectedId={selectedId}
          onSelect={(order) => setSelectedId(order.id)}
          toolbar={dayPicker}
        />
      </Screen>

      <CancelOrderDialog
        order={cancelTarget}
        open={cancelTarget !== null}
        onClose={() => setCancelTarget(null)}
      />
    </>
  );
}
