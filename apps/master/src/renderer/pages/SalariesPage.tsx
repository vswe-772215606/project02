import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { financeApi } from '@/api/finance';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Screen } from '@/components/layout/Screen';
import { Field } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { tradingMonthKey } from '@/lib/trading-day';
import { monthLabel, shiftMonth, signedMoney, sinceNote } from '@/lib/waiter-pay-view';
import { WaiterPayTable } from '@/components/salaries/WaiterPayTable';
import { WaiterPayPanel } from '@/components/salaries/WaiterPayPanel';
import { DailyMatrix } from '@/components/salaries/DailyMatrix';

/**
 * Xodimlar maoshi — each waiter's month (money rules D25).
 *
 * The month is the unit: Ishlagan and Berilgan for the month shown, Qoldiq for
 * all time since the pay start. The page opens on the trading month, steps back
 * and forward by month, and keeps only the selected waiter; the payout itself is
 * `WaiterPayPanel`. The day-by-day matrix stays below, collapsed.
 */
export function SalariesPage() {
  usePageTitle('Xodimlar maoshi');
  // null = the month the server calls current; the trading month until it answers.
  const [month, setMonth] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const currentMonth = useRef(tradingMonthKey());

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'waiter-pay', month],
    queryFn: () => financeApi.waiterPay(month ?? undefined),
    refetchInterval: 60_000,
  });
  if (month === null && data) currentMonth.current = data.month;

  const shown = data?.month ?? month ?? currentMonth.current;
  const onCurrent = shown === currentMonth.current;

  const { data: matrix, isLoading: matrixLoading } = useQuery({
    queryKey: ['finance', 'service-charge', 'month', data?.month],
    queryFn: () => financeApi.serviceChargeMatrix({ month: data?.month }),
    enabled: !!data,
    refetchInterval: 60_000,
  });

  const step = (delta: number) => {
    const next = shiftMonth(shown, delta);
    setMonth(next === currentMonth.current ? null : next);
  };

  const summary = (label: string, value: string) => (
    <span>
      {label}: <span className="text-[17px] font-semibold tabular-nums text-foreground">{signedMoney(Number(value))} so&apos;m</span>
    </span>
  );

  return (
    <Screen
      title="Xodimlar maoshi"
      status={
        <>
          <Button size="sm" variant="secondary" aria-label="Oldingi oy" onClick={() => step(-1)}>
            ‹
          </Button>
          <span className="px-2 text-[15px] font-semibold">{monthLabel(shown)}</span>
          <Button size="sm" variant="secondary" aria-label="Keyingi oy" disabled={onCurrent} onClick={() => step(1)}>
            ›
          </Button>
          <Button size="sm" variant={onCurrent ? 'default' : 'secondary'} onClick={() => setMonth(null)}>
            Shu oy
          </Button>
        </>
      }
      panel={
        selectedId ? (
          <WaiterPayPanel key={selectedId} waiterId={selectedId} month={data?.month}
            onDone={() => {}}
            onClose={() => setSelectedId(null)}
            onGoToCurrentMonth={() => setMonth(null)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
            Pul berish uchun ofitsiantni tanlang
          </div>
        )
      }
    >
      <div className="flex flex-col gap-pad p-pad">
        {data ? (
          <Field className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] text-muted-foreground">
            {summary('Ishlagan', data.totals.earned)}
            <span aria-hidden="true">·</span>
            {summary('Berilgan', data.totals.paid)}
            <span aria-hidden="true">·</span>
            {summary('Qoldiq (jami)', data.totals.owed)}
          </Field>
        ) : null}

        <WaiterPayTable data={data} isLoading={isLoading} selectedId={selectedId} onSelect={setSelectedId} />

        {data ? (
          <div className="text-[13px] text-muted-foreground">
            Ishlagan va Berilgan — tanlangan oy uchun. {sinceNote(data.since)}
          </div>
        ) : null}

        <DailyMatrix matrix={matrix} isLoading={matrixLoading} />
      </div>
    </Screen>
  );
}
