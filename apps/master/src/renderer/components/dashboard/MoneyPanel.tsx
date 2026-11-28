import { useNavigate } from 'react-router-dom';

import { Panel } from '@/components/layout/Screen';
import { MoneyField, Seam } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { formatMoney } from '@/lib/format';
import { bugunFigures } from '@/lib/day-money-view';
import type { FinanceDaily } from '@/api/finance';

/**
 * Today's money in the ledger's words. ADMIN sees Foyda (money rules D18).
 * Every figure is read from `money`; nothing is added up here.
 */
export function MoneyPanel({ finance }: { finance: FinanceDaily | undefined }) {
  const navigate = useNavigate();
  const outstandingDebt = finance ? Number(finance.debtToday.lifetimeOutstanding) : 0;

  return (
    <Panel
      head={<div className="text-[15px] font-semibold">Bugungi pul</div>}
      foot={
        <Button variant="secondary" className="w-full" onClick={() => navigate('/finance')}>
          Kunlik moliya →
        </Button>
      }
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <Seam className="content-start">
          {bugunFigures(finance?.money).map((f) => (
            <MoneyField key={f.label} size="compact" label={f.label} value={f.value} unit="so'm" note={f.note || undefined} />
          ))}
          <MoneyField
            size="compact"
            label="Nasiya qoldiq"
            value={finance ? formatMoney(finance.debtToday.lifetimeOutstanding) : '—'}
            unit="so'm"
            tone={outstandingDebt > 0 ? 'owed' : 'default'}
          />
        </Seam>
      </div>
    </Panel>
  );
}
