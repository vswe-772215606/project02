import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { financeApi } from '@/api/finance';
import { Panel } from '@/components/layout/Screen';
import { Keypad, Row, RowMoney, RowSub, Seam } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDateTime, formatMoney } from '@/lib/format';
import { applyPayoutKey, canPayInView, monthLabel, owedView, payoutToast, signedMoney, signedPayout } from '@/lib/waiter-pay-view';

type Mode = 'give' | 'take-back';

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="bg-field px-pad py-2">
      <div className="text-[12px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{label}</div>
      <div className="mt-0.5 text-[17px] font-semibold tabular-nums">{value}</div>
    </div>
  );
}

/**
 * Paying one waiter: cash given, an avans, or cash taken back (money rules
 * D16, D25). Self-contained so the day-close form can mount it for a single
 * waiter: it reads its own data and owns the amount, mode and the request.
 *
 * Cash leaves the till here, so the confirm button is off while the request is
 * in flight, and the lists refetch after it succeeds or fails. The amount has
 * no cap — an avans may exceed Qoldiq.
 *
 * A payout is always recorded today. With another month on screen its figures
 * and history would not change, which invites a second tap and a second payout,
 * so the form is replaced by a notice and a way to the current month.
 */
export function WaiterPayPanel({
  waiterId,
  month,
  onDone,
  onClose,
  onGoToCurrentMonth,
}: {
  waiterId: string;
  month?: string;
  onDone: () => void;
  onClose: () => void;
  /** Switches the page to the current month; offered when a past month is shown. */
  onGoToCurrentMonth?: () => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('give');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // A second tap in the same frame can arrive before React has re-rendered the disabled button.
  const inFlight = useRef(false);

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'waiter-pay', month ?? null],
    queryFn: () => financeApi.waiterPay(month),
  });
  const row = data?.waiters.find((w) => w.waiterId === waiterId) ?? null;
  const payable = canPayInView(month, data?.month);

  const mutation = useMutation({
    mutationFn: (body: { waiterId: string; amount: number; note?: string }) => financeApi.recordPayout(body),
    onSuccess: (payout) => {
      toast.success(payoutToast(payout.waiterName, Number(payout.amount)));
      setAmount(0);
      setNote('');
      setMode('give');
      setError(null);
      onDone();
    },
    onError: (err: Error) => {
      const message = err.message || "Saqlab bo'lmadi";
      setError(message);
      toast.error(message);
    },
    onSettled: () => {
      inFlight.current = false;
      void queryClient.invalidateQueries({ queryKey: ['finance'] });
    },
  });

  const submit = () => {
    if (!payable || amount <= 0 || inFlight.current || mutation.isPending) return;
    inFlight.current = true;
    setError(null);
    mutation.mutate({ waiterId, amount: signedPayout(amount, mode), ...(note.trim() ? { note: note.trim() } : {}) });
  };

  if (!row) {
    return (
      <Panel
        head={
          <div className="flex items-center justify-between gap-3">
            <div className="text-[15px] font-semibold">Ofitsiant</div>
            <Button size="sm" variant="secondary" aria-label="Yopish" onClick={onClose}>
              Yopish
            </Button>
          </div>
        }
      >
        <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
          {isLoading ? 'Yuklanmoqda…' : 'Ofitsiant topilmadi'}
        </div>
      </Panel>
    );
  }

  const owed = owedView(row.owed);
  const giving = mode === 'give';

  return (
    <Panel
      head={
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{row.waiterName}</div>
            <div className="text-[13px] text-muted-foreground">
              {monthLabel(data?.month ?? month ?? '')} · {row.orderCount} ta buyurtma
            </div>
          </div>
          <Button size="sm" variant="secondary" aria-label="Yopish" onClick={onClose}>
            Yopish
          </Button>
        </div>
      }
      foot={
        payable ? (
          <Seam>
            {error ? <div className="bg-owed px-pad py-2 text-[13px] text-owed-foreground">{error}</div> : null}
            <div className="flex items-center justify-between bg-selected px-pad py-2.5 text-selected-foreground">
              <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">{giving ? 'Beriladi' : 'Qaytariladi'}</span>
              <span className="text-[22px] font-semibold tabular-nums">{formatMoney(amount)}</span>
            </div>
            <Button size="action" className="w-full" disabled={amount <= 0 || mutation.isPending} onClick={submit}>
              {mutation.isPending ? 'Saqlanmoqda…' : giving ? 'PUL BERISH' : 'QAYTARIB OLISH'}
            </Button>
          </Seam>
        ) : (
          <Seam>
            <div className="bg-field px-pad py-2.5 text-[14px] font-semibold">To&apos;lov faqat joriy oyda yoziladi</div>
            {onGoToCurrentMonth ? (
              <Button size="action" variant="secondary" className="w-full" onClick={onGoToCurrentMonth}>
                Joriy oyga o&apos;tish
              </Button>
            ) : null}
          </Seam>
        )
      }
    >
      <Seam columns="1fr 1fr 1fr" className="shrink-0">
        <Tile label="Ishlagan" value={formatMoney(row.earned)} />
        <Tile label="Berilgan" value={formatMoney(row.paid)} />
        {/* The panel shows the magnitude under its own label; the table shows the signed figure. */}
        <Tile label={owed.over ? 'Ortiqcha berilgan' : 'Qoldiq (jami)'} value={formatMoney(owed.amount)} />
      </Seam>

      {/* Everything under the tiles scrolls; the foot never does. */}
      <div className="flex min-h-0 flex-1 flex-col gap-seam overflow-auto">
        {payable ? (
          <>
            <Seam direction="row" columns="1fr 1fr" className="shrink-0">
              <Button variant={giving ? 'default' : 'secondary'} onClick={() => setMode('give')}>
                Berish
              </Button>
              <Button variant={!giving ? 'default' : 'secondary'} onClick={() => setMode('take-back')}>
                Qaytarib olish
              </Button>
            </Seam>

            {giving && owed.amount > 0 && !owed.over ? (
              <Seam className="shrink-0">
                <Button variant="secondary" className="w-full" onClick={() => setAmount(owed.amount)}>
                  Qoldiqni to&apos;liq berish: {formatMoney(owed.amount)}
                </Button>
              </Seam>
            ) : null}

            <div className="shrink-0 bg-field px-pad py-2">
              <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Izoh (ixtiyoriy)" aria-label="Izoh" />
            </div>

            <Keypad onKey={(key) => setAmount((value) => applyPayoutKey(value, key))} className="w-full shrink-0 [&>*]:w-full" />

          </>
        ) : null}

        <Seam className="shrink-0 content-start">
          <div className="bg-field-raised px-pad py-1.5 text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            Shu oydagi to&apos;lovlar
          </div>
          {row.payouts.length === 0 ? (
            <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">Bu oyda pul berilmagan</div>
          ) : (
            row.payouts.map((payout) => {
              const value = Number(payout.amount);
              return (
                <Row key={payout.id} columns="1fr 130px">
                  <span className="min-w-0">
                    <span className="block truncate">{formatDateTime(payout.paidAt)}</span>
                    <RowSub>
                      {payout.createdByName}
                      {payout.note ? ` · ${payout.note}` : ''}
                    </RowSub>
                  </span>
                  <RowMoney>{signedMoney(value)}</RowMoney>
                </Row>
              );
            })
          )}
        </Seam>
      </div>
    </Panel>
  );
}
