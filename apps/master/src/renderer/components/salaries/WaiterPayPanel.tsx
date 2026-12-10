import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { financeApi, type PayRange } from '@/api/finance';
import { Panel } from '@/components/layout/Screen';
import { Keypad, Row, RowMoney, RowSub, Seam } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatDateTime, formatMoney } from '@/lib/format';
import { applyPayoutKey, dueView, monthLabel, owedView, payoutToast, periodLabel, rangeLabel, signedMoney, signedPayout } from '@/lib/waiter-pay-view';

type Mode = 'give' | 'take-back';

function Tile({ label, value }: { label: string; value: string }) {
  return (
    // The value sits on the tile's floor, so three figures share a line when one label wraps.
    <div className="flex flex-col bg-field px-pad py-2">
      <div className="text-[12px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">{label}</div>
      <div className="mt-auto pt-0.5 text-[17px] font-semibold tabular-nums">{value}</div>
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
 * With a `range` (Maoshlar) the panel is about those days: Ishlagan, Berilgan and
 * what is left of them, and a payout is recorded as given for them, so it shows
 * up in that range's Berilgan whenever it is paid; a past range can be paid
 * today. A payout for a longer or later period that covers some of these days is
 * not in Berilgan here; it is listed as a warning, so the days are not paid twice.
 * Without a range (the day close) it shows the current month beside Qoldiq, and
 * the payout names no days.
 */
export function WaiterPayPanel({
  waiterId,
  range,
  onDone,
  onClose,
}: {
  waiterId: string;
  /** The days the panel is about and a payout is recorded for; left out, the current month and no period. */
  range?: PayRange;
  onDone: () => void;
  onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const [mode, setMode] = useState<Mode>('give');
  const [amount, setAmount] = useState(0);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // A second tap in the same frame can arrive before React has re-rendered the disabled button.
  const inFlight = useRef(false);

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'waiter-pay', range?.from ?? null, range?.to ?? null],
    queryFn: () => financeApi.waiterPay(range),
  });
  const row = data?.waiters.find((w) => w.waiterId === waiterId) ?? null;

  const mutation = useMutation({
    mutationFn: (body: Parameters<typeof financeApi.recordPayout>[0]) => financeApi.recordPayout(body),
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
    if (amount <= 0 || inFlight.current || mutation.isPending) return;
    inFlight.current = true;
    setError(null);
    mutation.mutate({
      waiterId,
      amount: signedPayout(amount, mode),
      ...(note.trim() ? { note: note.trim() } : {}),
      ...(range ? { periodFrom: range.from, periodTo: range.to } : {}),
    });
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
  const due = dueView(row.due);
  const giving = mode === 'give';
  // What one tap fills in: the rest of the range in Maoshlar, the whole Qoldiq at the day close.
  const fill = range
    ? { label: "Davr qoldig'ini berish", amount: due.over ? 0 : due.amount }
    : { label: "Qoldiqni to'liq berish", amount: owed.over ? 0 : owed.amount };
  const days = range ? rangeLabel(range.from, range.to) : null;

  return (
    <Panel
      head={
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{row.waiterName}</div>
            <div className="text-[13px] text-muted-foreground">
              {days ?? (data?.month ? monthLabel(data.month) : '')} · {row.orderCount} ta buyurtma
            </div>
          </div>
          <Button size="sm" variant="secondary" aria-label="Yopish" onClick={onClose}>
            Yopish
          </Button>
        </div>
      }
      foot={
        <Seam>
          {error ? <div className="bg-owed px-pad py-2 text-[13px] text-owed-foreground">{error}</div> : null}
          <div className="flex items-center justify-between gap-3 bg-selected px-pad py-2.5 text-selected-foreground">
            <span className="min-w-0">
              <span className="block text-[13px] font-semibold uppercase tracking-[0.06em]">{giving ? 'Beriladi' : 'Qaytariladi'}</span>
              {days ? <span className="block truncate text-[13px] tabular-nums">{days} uchun</span> : null}
            </span>
            <span className="text-[22px] font-semibold tabular-nums">{formatMoney(amount)}</span>
          </div>
          <Button size="action" className="w-full" disabled={amount <= 0 || mutation.isPending} onClick={submit}>
            {mutation.isPending ? 'Saqlanmoqda…' : giving ? 'PUL BERISH' : 'QAYTARIB OLISH'}
          </Button>
        </Seam>
      }
    >
      <Seam columns="1fr 1fr 1fr" className="shrink-0">
        <Tile label="Ishlagan" value={formatMoney(row.earned)} />
        <Tile label="Berilgan" value={signedMoney(Number(row.paid))} />
        {/* The panel shows the magnitude under its own label; the table shows the signed figure. */}
        {range ? (
          <Tile label={due.label} value={formatMoney(due.amount)} />
        ) : (
          <Tile label={owed.over ? 'Ortiqcha berilgan' : 'Qoldiq (jami)'} value={formatMoney(owed.amount)} />
        )}
      </Seam>

      {/* Everything under the tiles scrolls; the foot never does. */}
      <div className="flex min-h-0 flex-1 flex-col gap-seam overflow-auto">
        {range ? (
          <div className="flex shrink-0 items-center justify-between gap-3 bg-field px-pad py-2 text-[13px] text-muted-foreground">
            <span>{owed.over ? 'Ortiqcha berilgan (jami)' : 'Qoldiq (jami)'}</span>
            <span className="text-[17px] font-semibold tabular-nums text-foreground">{formatMoney(owed.amount)}</span>
          </div>
        ) : null}

        {row.overlaps.length > 0 ? (
          <div className="shrink-0 bg-owed px-pad py-2 text-[13px] text-owed-foreground">
            <div className="font-semibold">Bu kunlarning bir qismi boshqa davr ichida to&apos;langan:</div>
            {row.overlaps.map((payout) => (
              <div key={payout.id} className="tabular-nums">
                {periodLabel(payout)} — {signedMoney(Number(payout.amount))}
              </div>
            ))}
          </div>
        ) : null}

        <Seam direction="row" columns="1fr 1fr" className="shrink-0">
          <Button variant={giving ? 'default' : 'secondary'} onClick={() => setMode('give')}>
            Berish
          </Button>
          <Button variant={!giving ? 'default' : 'secondary'} onClick={() => setMode('take-back')}>
            Qaytarib olish
          </Button>
        </Seam>

        {giving && fill.amount > 0 ? (
          <Seam className="shrink-0">
            <Button variant="secondary" className="w-full" onClick={() => setAmount(fill.amount)}>
              {fill.label}: {formatMoney(fill.amount)}
            </Button>
          </Seam>
        ) : null}

        <div className="shrink-0 bg-field px-pad py-2">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Izoh (ixtiyoriy)" aria-label="Izoh" />
        </div>

        <Keypad onKey={(key) => setAmount((value) => applyPayoutKey(value, key))} className="w-full shrink-0 [&>*]:w-full" />

        <Seam className="shrink-0 content-start">
          <div className="bg-field-raised px-pad py-1.5 text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            {range ? "Shu davr uchun to'lovlar" : "Shu oydagi to'lovlar"}
          </div>
          {row.payouts.length === 0 ? (
            <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">
              {range ? 'Bu davr uchun pul berilmagan' : 'Bu oyda pul berilmagan'}
            </div>
          ) : (
            row.payouts.map((payout) => {
              const value = Number(payout.amount);
              return (
                <Row key={payout.id} columns="1fr 130px">
                  <span className="min-w-0">
                    <span className="block truncate">{formatDateTime(payout.paidAt)}</span>
                    <RowSub>
                      {payout.createdByName}
                      {periodLabel(payout) ? ` · ${periodLabel(payout)}` : ''}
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
