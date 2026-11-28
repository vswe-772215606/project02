import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { financeApi } from '@/api/finance';
import { usePageTitle } from '@/hooks/usePageTitle';
import { Screen } from '@/components/layout/Screen';
import { Input } from '@/components/ui/input';
import { FinanceWorkArea } from '@/components/finance/FinanceWorkArea';
import { FinanceDrawerPanel } from '@/components/finance/FinanceDrawerPanel';
import { nightNote, tradingDayKey } from '@/lib/trading-day';

/**
 * Kunlik moliya — ADMIN's daily money screen. Foyda is shown (money rules
 * D18); the pinned panel is the drawer's cash (D9).
 */
export function FinancePage() {
  usePageTitle('Kunlik moliya');
  // Trading-day key — matches backend bucketing regardless of host TZ.
  const [date, setDate] = useState(() => tradingDayKey());
  const note = nightNote(new Date(), date);

  const { data, isLoading } = useQuery({
    queryKey: ['finance', 'daily', date],
    queryFn: () => financeApi.daily(date),
    refetchInterval: 30_000,
  });

  return (
    <Screen
      title="Kunlik moliya"
      status={
        <>
          {note ? <span className="text-[13px] text-muted-foreground">{note}</span> : null}
          <Input
            type="date"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            className="w-44"
            aria-label="Sana"
          />
        </>
      }
      panel={<FinanceDrawerPanel data={data} />}
    >
      <FinanceWorkArea data={data} isLoading={isLoading} />
    </Screen>
  );
}
