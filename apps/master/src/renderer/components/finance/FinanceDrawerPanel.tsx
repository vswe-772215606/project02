import { Panel } from '@/components/layout/Screen';
import { Field, FieldLabel, Row, RowMoney, RowSub, Seam } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { drawerFigures, signedKassa } from '@/lib/day-money-view';
import { payoutAmountText } from '@/lib/payout-view';
import type { FinanceDaily } from '@/api/finance';

const ROW_COLUMNS = '1fr 130px';

/**
 * The cash drawer, pinned.
 *
 * Kassa is the drawer's cash alone (money rules D9). Card money has its own
 * rows and never enters the foot; every line is read from the ledger and the
 * lines shown add up as shown: naqd Kirim - naqd Chiqim = Kassa.
 */
export function FinanceDrawerPanel({ data }: { data: FinanceDaily | undefined }) {
  if (!data) {
    return (
      <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
        Yuklanmoqda…
      </div>
    );
  }

  const { money } = data;
  const figures = drawerFigures(money, data.outflow.purchasesTotal, data.ledger.outflow.waiterPayouts);

  return (
    <Panel
      head={
        <>
          <div className="text-[15px] font-semibold">Kassa</div>
          <div className="text-[13px] text-muted-foreground">Bugungi naqd pul</div>
        </>
      }
      foot={
        <div className="flex items-center justify-between bg-selected px-pad py-2.5 text-selected-foreground">
          <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Kassa</span>
          <span className="text-[22px] font-semibold tabular-nums">{signedKassa(money.kassa)}</span>
        </div>
      }
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <Seam className="content-start">
          <Row columns={ROW_COLUMNS}>
            <span>Naqd sotuv</span>
            <RowMoney>{formatMoney(data.cashflow.cashIn)}</RowMoney>
          </Row>
          <Row columns={ROW_COLUMNS}>
            <span>Nasiya to&apos;lovi (naqd)</span>
            <RowMoney>{formatMoney(data.cashflow.debtRepaidCash)}</RowMoney>
          </Row>
          {Number(data.cashflow.expenseReturns) > 0 ? (
            <Row columns={ROW_COLUMNS}>
              <span>Qaytgan avans</span>
              <RowMoney>{formatMoney(data.cashflow.expenseReturns)}</RowMoney>
            </Row>
          ) : null}
          <Row columns={ROW_COLUMNS}>
            <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Kirim (naqd)</span>
            <RowMoney className="text-settled">+{formatMoney(money.kirim.naqd)}</RowMoney>
          </Row>
          <Row columns={ROW_COLUMNS}>
            <span>
              Chiqim (naqd)
              <RowSub>{figures.chiqimSub}</RowSub>
            </span>
            <RowMoney className="text-owed">-{formatMoney(money.chiqim.naqd)}</RowMoney>
          </Row>
          {Number(data.ledger.outflow.waiterPayouts) !== 0 ? (
            <Row columns={ROW_COLUMNS}>
              <span>
                Ofitsiantlarga berildi
                <RowSub>Chiqim (naqd) ichida</RowSub>
              </span>
              <RowMoney>{payoutAmountText(data.ledger.outflow.waiterPayouts)}</RowMoney>
            </Row>
          ) : null}
          <Field tone="raised" className="py-2">
            <FieldLabel>Karta — kassaga kirmaydi</FieldLabel>
          </Field>
          <Row columns={ROW_COLUMNS}>
            <span>Karta kirim</span>
            <RowMoney>{figures.kartaKirim}</RowMoney>
          </Row>
          <Row columns={ROW_COLUMNS}>
            <span>Karta chiqim</span>
            <RowMoney>{figures.kartaChiqim}</RowMoney>
          </Row>
        </Seam>
      </div>
    </Panel>
  );
}
