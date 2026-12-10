import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { financeApi } from '@/api/finance';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Screen } from '@/components/layout/Screen';
import { Field } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { presetRange, tradingDayKey, type RangePreset } from '@/lib/trading-day';
import { editRange, rangeLabel, signedMoney, sinceNote } from '@/lib/waiter-pay-view';
import { WaiterPayTable } from '@/components/salaries/WaiterPayTable';
import { WaiterPayPanel } from '@/components/salaries/WaiterPayPanel';
import { DailyMatrix } from '@/components/salaries/DailyMatrix';

const PRESETS: Array<{ key: RangePreset; label: string }> = [
  { key: 'this-week', label: 'Shu hafta' },
  { key: 'last-week', label: "O'tgan hafta" },
  { key: 'this-month', label: 'Shu oy' },
  { key: 'last-month', label: "O'tgan oy" },
];

/**
 * Xodimlar maoshi — each waiter's pay for a range of days (money rules D16, D25).
 *
 * The range is the unit: Ishlagan, Berilgan and what is left for the days shown,
 * beside Qoldiq for all time since the pay start. It opens on this week (Monday to
 * today), because waiters are paid by the week; a preset or the two dates pick any
 * other run of days, never one that ends after today. "Boshqa davr" is the way to
 * the two dates from the preset row: it is the lit button whenever the range on
 * screen is none of the presets, and tapping it opens the start date. The payout itself is
 * `WaiterPayPanel`, which records the range it was given for. The day-by-day
 * matrix of the same range stays below, collapsed.
 */
export function SalariesPage() {
  usePageTitle('Xodimlar maoshi');
  const [range, setRange] = useState(() => presetRange('this-week'));
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const today = tradingDayKey();
  const fromInput = useRef<HTMLInputElement>(null);

  const presets = PRESETS.map((p) => ({ ...p, range: presetRange(p.key) }));
  const isPreset = presets.some((p) => p.range.from === range.from && p.range.to === range.to);

  /** Puts the cursor in the start date and opens its calendar where the browser has one. */
  const pickCustom = () => {
    const input = fromInput.current;
    if (!input) return;
    input.focus();
    try {
      input.showPicker?.();
    } catch {
      // No calendar to open (or not allowed right now): the field is focused and can be typed in.
    }
  };

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'waiter-pay', range.from, range.to],
    queryFn: () => financeApi.waiterPay(range),
    refetchInterval: 60_000,
  });

  const { data: matrix, isLoading: matrixLoading } = useQuery({
    queryKey: ['finance', 'service-charge', range.from, range.to],
    queryFn: () => financeApi.serviceChargeMatrix(range),
    refetchInterval: 60_000,
  });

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
          {presets.map((p) => {
            const active = p.range.from === range.from && p.range.to === range.to;
            return (
              <Button key={p.key} size="sm" variant={active ? 'default' : 'secondary'} onClick={() => setRange(p.range)}>
                {p.label}
              </Button>
            );
          })}
          <Button size="sm" variant={isPreset ? 'secondary' : 'default'} onClick={pickCustom}>
            Boshqa davr
          </Button>
        </>
      }
      panel={
        selectedId ? (
          <WaiterPayPanel
            key={`${selectedId}:${range.from}:${range.to}`}
            waiterId={selectedId}
            range={range}
            onDone={() => {}}
            onClose={() => setSelectedId(null)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
            Pul berish uchun ofitsiantni tanlang
          </div>
        )
      }
    >
      <div className="flex flex-col gap-pad p-pad">
        <Field className="flex flex-wrap items-center gap-x-6 gap-y-2">
          <div className="flex items-center gap-2">
            <label htmlFor="salary-from" className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
              Davr (dan — gacha)
            </label>
            <Input
              ref={fromInput}
              id="salary-from"
              type="date"
              aria-label="Davr boshi"
              value={range.from}
              max={today}
              onChange={(e) => setRange((r) => editRange(r, { from: e.target.value }, today))}
              className="w-[160px]"
            />
            <span className="text-muted-foreground">—</span>
            <Input
              id="salary-to"
              type="date"
              aria-label="Davr oxiri"
              value={range.to}
              max={today}
              onChange={(e) => setRange((r) => editRange(r, { to: e.target.value }, today))}
              className="w-[160px]"
            />
          </div>
          <span className="text-[15px] font-semibold tabular-nums">{rangeLabel(range.from, range.to)}</span>
        </Field>

        {data ? (
          <Field className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] text-muted-foreground">
            {summary('Ishlagan', data.totals.earned)}
            <span aria-hidden="true">·</span>
            {summary('Berilgan', data.totals.paid)}
            <span aria-hidden="true">·</span>
            {summary("Davr qoldig'i", data.totals.due)}
            <span aria-hidden="true">·</span>
            {summary('Qoldiq (jami)', data.totals.owed)}
          </Field>
        ) : null}

        <WaiterPayTable data={data} isLoading={isLoading} selectedId={selectedId} onSelect={setSelectedId} />

        {data ? (
          <div className="text-[13px] text-muted-foreground">
            Ishlagan, Berilgan va Davr qoldig&apos;i — tanlangan davr uchun. To&apos;lov qaysi davr uchun berilgan bo&apos;lsa, o&apos;sha davrda
            ko&apos;rinadi. {sinceNote(data.since)}
          </div>
        ) : null}

        <DailyMatrix matrix={matrix} isLoading={matrixLoading} />
      </div>
    </Screen>
  );
}
