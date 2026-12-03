import type { ReactNode } from 'react';
import { Panel } from '@/components/layout/Screen';
import { Field, FieldLabel, Row, RowMoney, Seam } from '@/components/blocks';
import { formatMoney } from '@/lib/format';
import { drawerFigures, outTone, signedKassa, signedOut } from '@/lib/day-money-view';
import { dayWord, tradingDayKey } from '@/lib/trading-day';
import type { FinanceDaily } from '@/api/finance';

const ROW_COLUMNS = '1fr 130px';

/**
 * The cash drawer, pinned.
 *
 * Kassa is the drawer's cash alone (money rules D9). Card money has its own
 * rows and never enters the foot; every line is read from the ledger and the
 * lines shown add up as shown: naqd Kirim - naqd Chiqim = Kassa.
 */
export function FinanceDrawerPanel({
  data,
  action,
  headChip,
}: {
  data: FinanceDaily | undefined;
  /** The primary action under the Kassa figure, in the foot so it never leaves the screen (Kunni yopish). */
  action?: ReactNode;
  /** A state chip at the right of the head. */
  headChip?: ReactNode;
}) {
  if (!data) {
    return (
      <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
        Yuklanmoqda…
      </div>
    );
  }

  const { money } = data;
  // Mahsulot xaridi + Ofitsiantlarga berildi + Egasi oldi + Boshqa = Chiqim (naqd), each read from the payload.
  const figures = drawerFigures(money, data.outflow, data.ledger.outflow.waiterPayouts);

  return (
    <Panel
      head={
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-[15px] font-semibold">Kassa</div>
            <div className="text-[13px] text-muted-foreground">{dayWord(data.date, tradingDayKey())} naqd pul</div>
          </div>
          {headChip}
        </div>
      }
      foot={
        <div className="flex flex-col gap-seam">
          <div className="flex items-center justify-between bg-selected px-pad py-2.5 text-selected-foreground">
            <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Kassa</span>
            <span className="text-[22px] font-semibold tabular-nums">{signedKassa(money.kassa)}</span>
          </div>
          {action}
        </div>
      }
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <Seam className="content-start">
          <Row columns={ROW_COLUMNS}>
            <span>Naqd to&apos;lov</span>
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
            <RowMoney className="text-success-ink">+{formatMoney(money.kirim.naqd)}</RowMoney>
          </Row>
          <Row columns={ROW_COLUMNS}>
            <span>Chiqim (naqd)</span>
            <RowMoney className={outTone(money.chiqim.naqd)}>{signedOut(money.chiqim.naqd)}</RowMoney>
          </Row>
          <Row columns={ROW_COLUMNS}>
            <span className="pl-4 text-muted-foreground">Mahsulot xaridi</span>
            <RowMoney className="text-muted-foreground">{figures.mahsulotXaridi}</RowMoney>
          </Row>
          <Row columns={ROW_COLUMNS}>
            <span className="pl-4 text-muted-foreground">Ofitsiantlarga berildi</span>
            <RowMoney className="text-muted-foreground">{figures.ofitsiantlarga}</RowMoney>
          </Row>
          {figures.egasiOldi !== null ? (
            <Row columns={ROW_COLUMNS}>
              <span className="pl-4 text-muted-foreground">Egasi oldi</span>
              <RowMoney className="text-muted-foreground">{figures.egasiOldi}</RowMoney>
            </Row>
          ) : null}
          <Row columns={ROW_COLUMNS}>
            <span className="pl-4 text-muted-foreground">Boshqa</span>
            <RowMoney className="text-muted-foreground">{figures.boshqa}</RowMoney>
          </Row>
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
