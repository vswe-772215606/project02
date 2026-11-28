import { useState } from 'react';

import { Panel } from '@/components/layout/Screen';
import { Chip, Keypad, Row, RowMoney, RowSub, Seam, type KeypadKey } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { canRepay as canRepayDebt, canWriteOff as canWriteOffDebt, debtStatusChip, lossNowLine, writtenOffLine } from '@/lib/debt-view';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import type { DebtDetail, DebtListItem } from '@/api/debts';

/** Summary row from the list, upgraded to the full detail once it loads. */
export type DebtPanelData = DebtListItem & Partial<Pick<DebtDetail, 'repayments'>>;

function applyKey(current: number, key: KeypadKey): number {
  if (key === 'backspace') return Math.floor(current / 10);
  if (key === 'decimal') return current;
  if (key === '000') return current * 1000;
  const digit = Number(key);
  if (!Number.isFinite(digit)) return current;
  return current * 10 + digit;
}

/**
 * The debt in hand.
 *
 * Repayment is driven by the resident `Keypad`, the same idiom `StockPanel`
 * uses for counting — not the modal dialog this replaces. The amount and the
 * confirm action live in the foot, so a long repayment history above them
 * can never push `TO'LOVNI TASDIQLASH` off the screen.
 */
export function DebtPanel({
  debt,
  submitting,
  error,
  reprinting,
  onRepay,
  onReprint,
  onWriteOff,
}: {
  debt: DebtPanelData;
  submitting: boolean;
  error: string | null;
  reprinting: boolean;
  onRepay: (body: { amount: number; method: 'CASH' | 'CARD'; note: string }) => void;
  onReprint: (orderId: string) => void;
  /** Opens the write-off dialog; the page owns it and refetches this debt afterwards. */
  onWriteOff: () => void;
}) {
  const [amount, setAmount] = useState(0);
  const [method, setMethod] = useState<'CASH' | 'CARD'>('CASH');
  const [note, setNote] = useState('');

  // A written-off debt keeps the keypad: it is paid in full or it stays payable (D24).
  const canRepay = canRepayDebt(debt);
  const canWriteOff = canWriteOffDebt(debt);
  const remaining = Number(debt.remainingAmount);
  const chip = debtStatusChip(debt);

  const submit = () => {
    if (amount <= 0) return;
    onRepay({ amount, method, note });
  };

  return (
    <Panel
      head={
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="truncate text-[15px] font-semibold">{debt.debtorName}</div>
            <div className="text-[13px] text-muted-foreground">
              Chek #{debt.orderNumber}
              {debt.debtorPhone ? ` · ${debt.debtorPhone}` : ''}
            </div>
          </div>
          <Button size="sm" variant="secondary" disabled={reprinting} onClick={() => onReprint(debt.orderId)}>
            {reprinting ? 'Yuborilmoqda…' : 'Chek chiqarish'}
          </Button>
        </div>
      }
      foot={
        canRepay ? (
          <Seam>
            {error ? <div className="bg-owed px-pad py-2 text-[13px] text-owed-foreground">{error}</div> : null}
            {debt.writtenOffAt ? (
              <div className="bg-field-raised px-pad py-2 text-[13px] text-muted-foreground">
                Bu to&apos;lov bugungi Kirimga tushadi. Hisobdan chiqarilgan kunning zarari shu summaga kamayadi, egasiga xabar
                boradi.
              </div>
            ) : null}
            <div className="flex items-center justify-between bg-selected px-pad py-2.5 text-selected-foreground">
              <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">To&apos;lov summasi</span>
              <span className="text-[22px] font-semibold tabular-nums">{formatMoney(amount)}</span>
            </div>
            <Button
              size="action"
              className="w-full"
              disabled={amount <= 0 || amount > remaining || submitting}
              onClick={submit}
            >
              {submitting ? 'Saqlanmoqda…' : "TO'LOVNI TASDIQLASH"}
            </Button>
          </Seam>
        ) : undefined
      }
    >
      <Seam columns="1fr 1fr 1fr" className="shrink-0">
        <div className="bg-field px-pad py-2">
          <div className="text-[12px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">Asl qarz</div>
          <div className="mt-0.5 text-[17px] font-semibold tabular-nums">{formatMoney(debt.originalAmount)}</div>
        </div>
        <div className="bg-field px-pad py-2">
          <div className="text-[12px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">To&apos;langan</div>
          <div className="mt-0.5 text-[17px] font-semibold tabular-nums">{formatMoney(debt.repaidAmount)}</div>
        </div>
        <div className="bg-field px-pad py-2">
          <div className="text-[12px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">Qoldiq</div>
          <div className="mt-0.5 text-[17px] font-semibold tabular-nums">{formatMoney(debt.remainingAmount)}</div>
        </div>
      </Seam>

      {/* Everything under the tiles scrolls; the foot above never does. */}
      <div className="flex min-h-0 flex-1 flex-col gap-seam overflow-auto">
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 bg-field px-pad py-2.5">
          <Chip tone={chip.tone}>{chip.label}</Chip>
          {chip.note && debt.writtenOffAt ? (
            <span className="text-[13px] text-muted-foreground">
              {chip.note}: {formatDate(debt.writtenOffAt)}
            </span>
          ) : null}
        </div>

        {debt.status === 'WRITTEN_OFF' && debt.writtenOffAt ? (
          <div className="shrink-0 bg-field px-pad py-2 text-[13px] text-muted-foreground">
            <div>{writtenOffLine({ writtenOffAt: debt.writtenOffAt, writtenOffAmount: debt.writtenOffAmount ?? null, writtenOffByName: debt.writtenOffByName ?? null })}</div>
            {lossNowLine(debt.lossNow) ? <div>{lossNowLine(debt.lossNow)}</div> : null}
            {debt.writtenOffReason ? <div>Sabab: {debt.writtenOffReason}</div> : null}
          </div>
        ) : null}

        {canWriteOff ? (
          <Seam className="shrink-0">
            <Button size="default" variant="secondary" className="w-full" onClick={onWriteOff}>
              Hisobdan chiqarish
            </Button>
          </Seam>
        ) : null}

        {canRepay ? (
          <>
            <Seam direction="row" columns="1fr 1fr" className="shrink-0">
              <Button variant={method === 'CASH' ? 'default' : 'secondary'} onClick={() => setMethod('CASH')}>
                Naqd
              </Button>
              <Button variant={method === 'CARD' ? 'default' : 'secondary'} onClick={() => setMethod('CARD')}>
                Karta
              </Button>
            </Seam>

            <div className="shrink-0 bg-field px-pad py-2">
              <Input
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Izoh (ixtiyoriy)"
                aria-label="Izoh"
              />
            </div>

            <Keypad
              onKey={(key) => setAmount((value) => Math.min(applyKey(value, key), remaining))}
              className="w-full shrink-0 [&>*]:w-full"
            />
          </>
        ) : (
          <div className="flex shrink-0 items-center justify-center bg-field px-pad py-4 text-center text-[13px] text-muted-foreground">
            Bu qarz yopilgan — to&apos;lov qabul qilib bo&apos;lmaydi.
          </div>
        )}

        <Seam className="shrink-0 content-start">
          <div className="bg-field-raised px-pad py-1.5 text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
            To&apos;lovlar tarixi
          </div>
          {!debt.repayments ? (
            <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">Yuklanmoqda…</div>
          ) : debt.repayments.length === 0 ? (
            <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">Hali to&apos;lov qilinmagan</div>
          ) : (
            debt.repayments.map((repayment) => (
              <Row key={repayment.id} columns="1fr 72px 120px">
                <span>
                  {formatDateTime(repayment.paidAt)}
                  <RowSub>{repayment.receivedByName}</RowSub>
                </span>
                <span className="text-[13px] font-semibold uppercase tracking-[0.05em] text-muted-foreground">
                  {repayment.method === 'CASH' ? 'Naqd' : 'Karta'}
                </span>
                <RowMoney>{formatMoney(repayment.amount)}</RowMoney>
              </Row>
            ))
          )}
        </Seam>
      </div>
    </Panel>
  );
}
