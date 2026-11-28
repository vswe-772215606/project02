import type { DayCloseDto } from '@/api/day-close';
import { Panel } from '@/components/layout/Screen';
import { Chip, Field, FieldLabel, Row, RowMoney, Seam } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { closedByLine, farqView, reportLine, WINDOW_CASH_LABELS, type ReportOutcome } from '@/lib/day-close-view';
import { signedOut } from '@/lib/day-money-view';
import { formatDateTime, formatMoney } from '@/lib/format';

const COLUMNS = '1fr 150px';
// The count window's cash (K10): named "Oraliqdagi …" as in the owner's Telegram report, so it never
// shares a word with the day's Kirim (naqd) / Chiqim (naqd) in the Kassa panel beside it. The amount
// column is `auto` so the label keeps about 190px at the panel's 320px floor: "Oraliqdagi naqd chiqim"
// is about 150px at 14.5px, an 8-digit amount about 96px at 17px.
const WINDOW_COLUMNS = '1fr auto';

/**
 * A closed day: the count as the server saved it (money rules D12). Every figure is read from the close;
 * Farq is its `diff` with its word. `report` is the outcome the server gave when this screen closed the
 * day, which is the only way to tell a switched-off report from one not sent yet.
 */
export function DayCloseSummary({
  close,
  report,
  onCorrect,
}: {
  close: DayCloseDto;
  report?: ReportOutcome;
  onCorrect: (close: DayCloseDto) => void;
}) {
  const diff = Number(close.diff);
  const farq = farqView(diff);
  const unpaid = Number(close.unpaidServiceAtClose);

  return (
    <Panel
      head={
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[15px] font-semibold">Kun yopilgan</div>
            <div className="truncate text-[13px] text-muted-foreground">
              {closedByLine(close.closedAt, close.closedBy.fullName, formatDateTime)}
            </div>
          </div>
          {close.corrected || close.countCorrected ? <Chip tone="live">Tuzatildi</Chip> : null}
        </div>
      }
      foot={
        close.isLatest ? (
          <Button className="w-full" variant="secondary" onClick={() => onCorrect(close)}>
            Sanoqni tuzatish
          </Button>
        ) : undefined
      }
    >
      <div className="min-h-0 flex-1 overflow-auto">
        <Seam className="content-start">
          <Row columns={COLUMNS}>
            <span>Ertalab kassada</span>
            <RowMoney>{formatMoney(close.opening)}</RowMoney>
          </Row>
          <Row columns={WINDOW_COLUMNS}>
            <span>{WINDOW_CASH_LABELS.cashIn}</span>
            <RowMoney className="text-success-ink">+{formatMoney(close.cashIn)}</RowMoney>
          </Row>
          <Row columns={WINDOW_COLUMNS}>
            <span>{WINDOW_CASH_LABELS.cashOut}</span>
            <RowMoney>{signedOut(close.cashOut)}</RowMoney>
          </Row>
          <Row columns={COLUMNS}>
            <span className="font-semibold">Kutilgan</span>
            <RowMoney>{formatMoney(close.expected)}</RowMoney>
          </Row>
          <Row columns={COLUMNS}>
            <span>Sanaldi</span>
            <RowMoney>{formatMoney(close.counted)}</RowMoney>
          </Row>
          <Field tone={farq.tone} flush className="grid h-row grid-cols-[1fr_150px] items-center gap-2.5 px-pad">
            <FieldLabel>Farq</FieldLabel>
            <RowMoney>
              {diff > 0 ? '+' : ''}
              {formatMoney(close.diff)} · {farq.word}
            </RowMoney>
          </Field>
          <Row columns={COLUMNS}>
            <span>Ertaga qoladi</span>
            <RowMoney>{formatMoney(close.carryOver)}</RowMoney>
          </Row>
          <Row columns={COLUMNS}>
            <span>Egasiga berildi</span>
            <RowMoney className={Number(close.handedOver) > 0 ? 'text-success-ink' : undefined}>{formatMoney(close.handedOver)}</RowMoney>
          </Row>
          {unpaid > 0 ? (
            <Row columns={COLUMNS}>
              <span className="text-muted-foreground">Ofitsiantlar qoldig&apos;i</span>
              <RowMoney className="text-muted-foreground">{formatMoney(unpaid)}</RowMoney>
            </Row>
          ) : null}
          <Field tone="raised" className="py-2 text-[13px]">
            {reportLine(close.reportSentAt, report)}
          </Field>
        </Seam>
      </div>
    </Panel>
  );
}
