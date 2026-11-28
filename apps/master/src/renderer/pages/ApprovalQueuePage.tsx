import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { ordersApi, type ConfirmBody, type ConfirmResult } from '@/api/orders';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Screen } from '@/components/layout/Screen';
import { Chip } from '@/components/blocks';
import { QueueList } from '@/components/approval/QueueList';
import { OrderTicket } from '@/components/approval/OrderTicket';
import { confirmErrorOutcome, printFailureNotice, type PrintFailureNotice } from '@/lib/confirm-result';

/**
 * Where every toast of the confirm loop sits. The Toaster's own corner,
 * bottom-right, is the ticket rail, whose foot is TASDIQLASH: the admin picks
 * the next bill while the last one prints, and the last one's answer enables
 * the next bill's TASDIQLASH in the same render that raises its toast. Top
 * centre covered the first rows of the queue, the oldest bills, confirmed
 * first. Bottom centre lies over the lower part of the queue, empty unless many
 * bills wait (at 1236 px wide it spans x 440-796; the rail starts at x 914).
 */
const TOAST_POSITION = 'bottom-center' as const;

type ConfirmedBill = Pick<ConfirmResult, 'id' | 'tableName' | 'orderType' | 'orderNumber'>;

/**
 * The sale is closed and paid; only the slip is missing. The notice names the
 * bill and stays up until the admin reprints or closes it, and a reprint that
 * fails too shows it again, in Uzbek, rather than the server's English message.
 */
function showPrintFailure(bill: ConfirmedBill, notice: PrintFailureNotice): void {
  toast.error(notice.title, {
    description: notice.description,
    duration: Infinity,
    position: TOAST_POSITION,
    classNames: {
      // sonner lays a notice out in one row; two 48 px buttons beside the text
      // would leave it a 77 px column. Let the text take the row and the
      // buttons wrap under it, pressed to the right.
      toast: '!flex-wrap !gap-y-3',
      content: '!grow !basis-[calc(100%-2rem)]',
      // sonner draws its buttons at 24 px / 12 px; the till needs 48 px / 13 px, square.
      cancelButton: '!ml-auto !h-12 !px-4 !text-[13px] !rounded-none',
      actionButton: '!ml-0 !h-12 !px-4 !text-[13px] !rounded-none',
    },
    cancel: { label: 'Yopish', onClick: () => {} },
    action: {
      label: 'Qayta chop etish',
      onClick: () => {
        // A reprint can wait behind the print queue for seconds: show that it is
        // happening, so nobody taps twice. The success toast replaces this one
        // by id and keeps its position.
        const printing = toast.loading('Chek chop etilmoqda…', { position: TOAST_POSITION });
        ordersApi
          .reprintBill(bill.id, 'Tasdiqlashda chop etilmadi')
          .then(() => toast.success('Chek chop etildi', { id: printing }))
          .catch((error: Error & { code?: string }) => {
            toast.dismiss(printing);
            showPrintFailure(
              bill,
              printFailureNotice({ ...bill, billPrinted: false, printErrorCode: error.code ?? null }) ?? notice,
            );
          });
      },
    },
  });
}

/**
 * The confirm loop: queue on the left, the order in hand on the right.
 *
 * The ticket is a panel rather than a modal, so its total and its confirm
 * button cannot be scrolled off the screen by a long order or by adding a
 * nasiya leg — the failure the layout audit rated worst.
 */
export function ApprovalQueuePage() {
  usePageTitle('Tasdiqlash');
  const queryClient = useQueryClient();
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const { data: orders = [] } = useQuery({
    queryKey: ['orders', 'sent'],
    queryFn: () => ordersApi.list({ status: 'SENT' }),
    refetchInterval: 15000,
  });

  // The queue is live: keep a selection only while its order is still in it.
  useEffect(() => {
    if (selectedId && !orders.some((order) => order.id === selectedId)) {
      setSelectedId(null);
    }
  }, [orders, selectedId]);

  const selectedSummary = orders.find((order) => order.id === selectedId) ?? null;

  // The list payload carries no lines; the ticket needs them.
  const { data: selected } = useQuery({
    queryKey: ['orders', selectedId],
    queryFn: () => ordersApi.getById(selectedId as string),
    enabled: !!selectedId,
  });

  const confirmMutation = useMutation({
    mutationFn: ({ id, body }: { id: string; body: ConfirmBody }) => ordersApi.confirm(id, body),
    onSuccess: (result, variables) => {
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      // A bill with a nasiya leg names a debtor (maybe a new one): the ticket's debtor picker reads ['debts'] with a 60 s
      // staleTime and would not list that name, nor the new balances beside the others, until it aged out.
      if (variables.body.debt) queryClient.invalidateQueries({ queryKey: ['debts'] });
      // order:closed reaches the screens before the bill prints, so the admin may
      // have picked another bill while this one printed: clear the selection only
      // if it is still the bill that was just confirmed.
      setSelectedId((current) => (current === result.id ? null : current));
      const notice = printFailureNotice(result);
      if (!notice) {
        toast.success('Buyurtma tasdiqlandi', { position: TOAST_POSITION });
        return;
      }
      showPrintFailure(result, notice);
    },
    onError: (err: Error & { code?: string }, { id }) => {
      const outcome = confirmErrorOutcome(err);
      if (outcome.reloadOrder) queryClient.invalidateQueries({ queryKey: ['orders'] });
      if (outcome.leaveTicket) {
        setSelectedId((current) => (current === id ? null : current));
        toast.info(outcome.message, { position: TOAST_POSITION });
        return;
      }
      toast.error(outcome.message, { position: TOAST_POSITION });
    },
  });

  const ticketOrder = selected ?? selectedSummary;

  return (
    <>
      <Screen
        title="Tasdiqlash"
        status={<Chip tone={orders.length > 0 ? 'live' : 'inert'}>{orders.length} ta kutmoqda</Chip>}
        panel={
          ticketOrder ? (
            <OrderTicket
              key={ticketOrder.id}
              order={ticketOrder}
              submitting={confirmMutation.isPending}
              error={confirmMutation.variables?.id === ticketOrder.id ? confirmMutation.error?.message ?? null : null}
              onConfirm={(body) => confirmMutation.mutate({ id: ticketOrder.id, body })}
            />
          ) : (
            <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
              {orders.length > 0
                ? 'Tasdiqlash uchun buyurtmani tanlang'
                : 'Tasdiqlanishi kutilayotgan buyurtma yo\'q'}
            </div>
          )
        }
      >
        <QueueList orders={orders} selectedId={selectedId} onSelect={(order) => setSelectedId(order.id)} />
      </Screen>
    </>
  );
}
