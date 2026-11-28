import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { dayCloseApi, type DayCloseDto, type DayCloseReport } from '@/api/day-close';
import { financeApi } from '@/api/finance';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Screen } from '@/components/layout/Screen';
import { Chip } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { DayCloseSummary } from '@/components/finance/DayCloseSummary';
import { DayClosePanel } from '@/components/finance/DayClosePanel';
import { FinanceWorkArea } from '@/components/finance/FinanceWorkArea';
import { FinanceDrawerPanel } from '@/components/finance/FinanceDrawerPanel';
import { followToday } from '@/lib/day-close-view';
import { nightNote, tradingDayKey } from '@/lib/trading-day';

/**
 * Kunlik moliya — ADMIN's daily money screen. Foyda is shown (money rules
 * D18); the pinned panel is the drawer's cash (D9).
 */
export function FinancePage() {
  usePageTitle('Kunlik moliya');
  // Trading-day key — matches backend bucketing regardless of host TZ.
  const [date, setDate] = useState(() => tradingDayKey());
  // A screen left open across 05:00 follows the new trading day when it was showing today; a date the
  // admin picked stays. Looked at every minute and whenever the window gets focus.
  const lastToday = useRef(date);
  useEffect(() => {
    const tick = () => {
      const today = tradingDayKey();
      const last = lastToday.current;
      lastToday.current = today;
      if (today !== last) setDate((picked) => followToday({ picked, lastToday: last, today }));
    };
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener('focus', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', tick);
    };
  }, []);
  const note = nightNote(new Date(), date);
  const [closing, setClosing] = useState<null | { correcting?: DayCloseDto }>(null);
  // The report outcome the server gave when this screen closed the day (a saved close does not carry it).
  const [justClosed, setJustClosed] = useState<{ id: string; report?: DayCloseReport } | null>(null);

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'daily', date],
    queryFn: () => financeApi.daily(date),
    refetchInterval: 30_000,
  });

  const preview = useQuery({ queryKey: ['day-close', 'current'], queryFn: dayCloseApi.current, refetchInterval: 30_000 });
  const ofDay = useQuery({ queryKey: ['day-close', 'day', date], queryFn: () => dayCloseApi.forDay(date) });
  const isCurrent = preview.data?.day === date;

  const panel = closing ? (
    <DayClosePanel
      preview={preview.data}
      correcting={closing.correcting}
      onDone={(saved) => {
        if (saved) setJustClosed(saved);
        setClosing(null);
      }}
    />
  ) : ofDay.data?.close ? (
    <DayCloseSummary
      close={ofDay.data.close}
      report={justClosed?.id === ofDay.data.close.id ? justClosed.report : undefined}
      onCorrect={(c) => setClosing({ correcting: c })}
    />
  ) : (
    <FinanceDrawerPanel
      data={data}
      headChip={
        ofDay.data && !ofDay.data.close && preview.data && date < preview.data.day ? <Chip tone="owed">Kun yopilmadi</Chip> : undefined
      }
      action={
        isCurrent && preview.data && !preview.data.alreadyClosed ? (
          <Button size="action" className="w-full" onClick={() => setClosing({})}>
            Kunni yopish
          </Button>
        ) : undefined
      }
    />
  );

  return (
    <Screen
      title="Kunlik moliya"
      status={
        <>
          {note ? <span className="text-[13px] text-muted-foreground">{note}</span> : null}
          <Input
            type="date"
            value={date}
            onChange={(e) => {
              setDate(e.target.value);
              setClosing(null);
            }}
            className="w-44"
            aria-label="Sana"
          />
        </>
      }
      panel={panel}
    >
      <FinanceWorkArea data={data} isLoading={isLoading} />
    </Screen>
  );
}
