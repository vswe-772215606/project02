import { Receipt, ShoppingBag, Banknote, HandCoins, Sparkles } from 'lucide-react';
import type { DailyReport } from '@/api/reports';
import { formatMoney } from '@/lib/format';
import { StatTile } from './report-helpers';

export function SalesSummary({ report }: { report: DailyReport }) {
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
      <StatTile
        label="Yopilgan buyurtmalar"
        value={report.sales.closedOrders}
        hint={
          report.sales.canceledOrders > 0
            ? `${report.sales.canceledOrders} bekor`
            : 'Bekor yo\'q'
        }
        icon={ShoppingBag}
      />
      <StatTile
        label="Ovqat jami"
        value={formatMoney(report.sales.grossSales)}
        hint={`Chegirma: ${formatMoney(report.sales.discounts)}`}
        icon={Receipt}
      />
      <StatTile
        label="Sotuv"
        value={formatMoney(report.ledger.money.sotuv)}
        hint="Xizmat haqisiz"
        icon={Banknote}
      />
      <StatTile
        label="Xizmat haqi"
        value={formatMoney(report.ledger.money.xizmatHaqi)}
        hint="Ofitsiantlarniki"
        icon={Sparkles}
        tone={Number(report.ledger.money.xizmatHaqi) > 0 ? 'good' : 'neutral'}
      />
      <StatTile
        label="Nasiyaga sotildi"
        value={formatMoney(report.sales.debtSales)}
        hint={`Chek: ${formatMoney(report.checks.salesVsPayments.billedTotal)}`}
        icon={HandCoins}
        tone={Number(report.sales.debtSales) > 0 ? 'warning' : 'neutral'}
      />
    </div>
  );
}
