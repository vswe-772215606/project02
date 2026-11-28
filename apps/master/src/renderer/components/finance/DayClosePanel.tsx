import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { dayCloseApi, type DayCloseDto, type DayCloseReport, type DayClosePreview } from '@/api/day-close';
import { Panel } from '@/components/layout/Screen';
import { AmountField, Field, FieldLabel, Row, RowMoney, Seam } from '@/components/blocks';
import { ExpenseCreateDialog } from '@/components/expenses/ExpenseCreateDialog';
import { WaiterPayPanel } from '@/components/salaries/WaiterPayPanel';
import { Button } from '@/components/ui/button';
import { closeHeadLine, closesDayLine, closeView, correctionBody, farqText, LEAVE_WARNING, leaveStep, WINDOW_CASH_LABELS } from '@/lib/day-close-view';
import { signedOut } from '@/lib/day-money-view';
import { formatDate, formatMoney } from '@/lib/format';

const COLUMNS = '1fr 150px';
// The count window's cash (K10): named "Oraliqdagi …" as in the owner's Telegram report, so it never
// shares a word with the day's Kirim (naqd) / Chiqim (naqd) in the Kassa panel beside it. The amount
// column is `auto` so the label keeps about 190px at the panel's 320px floor: "Oraliqdagi naqd chiqim"
// is about 150px at 14.5px, an 8-digit amount about 96px at 17px.
const WINDOW_COLUMNS = '1fr auto';
const TOAST_POSITION = 'bottom-center' as const;

type ActiveField = 'opening' | 'counted' | 'carryOver';

/**
 * Closing the day: the count against Kutilgan (money rules D12, §3.3).
 *
 * The server owns the money. The panel shows its Ertalab kassada, Oraliqdagi naqd kirim and Oraliqdagi naqd chiqim as sent, and
 * previews Kutilgan, Farq and Egasiga berildi while the admin types (`closeView`); after saving, the
 * summary shows the server's own answer.
 *
 * Layout: head and foot sit outside the scroll (`Panel`), so "Kunni yopish" never falls below the fold at
 * 1236 x 623, and the live Farq sits in the foot so the count and its difference are on screen together
 * while the keypad is open. The middle is the only scroller; the keypad opens under the field that has focus only,
 * and every field also takes the hardware keyboard: Enter moves on or confirms, Escape cancels.
 *
 * `correcting` reopens the latest saved close with its values (Sanoqni tuzatish): the figures come from
 * that close, there is no preview, no forgotten-expense or waiter block, and no `expectedSeen`.
 */
export function DayClosePanel({
  preview,
  correcting,
  onDone,
}: {
  preview: DayClosePreview | undefined;
  correcting?: DayCloseDto;
  /** Called when the form is left; with the saved close's id and the report outcome when it saved one. */
  onDone: (saved?: { id: string; report?: DayCloseReport }) => void;
}) {
  const queryClient = useQueryClient();
  const isCorrection = correcting !== undefined;
  const firstClose = !isCorrection && preview?.firstClose === true;
  // Correcting the first close ever: its Ertalab kassada was typed, so it is offered again (K7).
  const correctingFirst = correcting?.firstClose === true;

  const [counted, setCounted] = useState(correcting ? Number(correcting.counted) : 0);
  const [countedTyped, setCountedTyped] = useState(isCorrection);
  const [carryOver, setCarryOver] = useState(correcting ? Number(correcting.carryOver) : 0);
  const [typedOpening, setTypedOpening] = useState(correctingFirst ? Number(correcting.opening) : 0);
  const [openingTyped, setOpeningTyped] = useState(correctingFirst);
  const [active, setActive] = useState<ActiveField>(firstClose ? 'opening' : 'counted');
  const [expenseOpen, setExpenseOpen] = useState(false);
  const [payingWaiter, setPayingWaiter] = useState<string | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);
  // Something was typed into Sanaldi, Ertaga qoladi or Ertalab kassada; a first Escape then only warns (K11).
  const [typed, setTyped] = useState(false);
  const [leaveWarned, setLeaveWarned] = useState(false);

  const refs = {
    opening: useRef<HTMLDivElement>(null),
    counted: useRef<HTMLDivElement>(null),
    carryOver: useRef<HTMLDivElement>(null),
  };
  useEffect(() => {
    refs[active].current?.scrollIntoView?.({ block: 'nearest' });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const opening = correcting
    ? correctingFirst
      ? null
      : Number(correcting.opening)
    : preview?.opening != null
      ? Number(preview.opening)
      : null;
  const movement = correcting
    ? Number(correcting.cashIn) - Number(correcting.cashOut)
    : preview
      ? Number(preview.movement)
      : 0;
  const view = closeView({
    opening,
    typedOpening: openingTyped ? typedOpening : null,
    movement,
    counted,
    countedTyped,
    carryOver,
  });

  const mutation = useMutation({
    mutationFn: async (): Promise<{ id: string; report?: DayCloseReport }> => {
      if (correcting) {
        const { close } = await dayCloseApi.correct(correcting.id, correctionBody({ counted, carryOver, firstClose: correctingFirst, typedOpening }));
        return { id: close.id };
      }
      const { close, report } = await dayCloseApi.close({
        counted,
        carryOver,
        ...(firstClose ? { opening: typedOpening } : {}),
        expectedSeen: view.expected ?? 0,
      });
      return { id: close.id, report };
    },
    onSuccess: (saved) => {
      toast.success(correcting ? 'Tuzatildi' : 'Kun yopildi', { position: TOAST_POSITION });
      onDone(saved);
    },
    onError: (err: Error) => setServerError(err.message),
    // After a refusal too: DAY_CLOSE_STALE means the Kutilgan on screen was out of date.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['day-close'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
    },
  });

  const submit = () => {
    if (!view.canClose || mutation.isPending) return;
    setServerError(null);
    mutation.mutate();
  };

  /** Escape and Bekor qilish: two steps when figures were typed (`leaveStep`). */
  const requestLeave = () => {
    if (mutation.isPending) return;
    const step = leaveStep({ typed, warned: leaveWarned });
    setLeaveWarned(step.warned);
    if (step.leave) onDone();
  };

  const busyElsewhere = payingWaiter !== null || expenseOpen;
  useEffect(() => {
    if (busyElsewhere) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') requestLeave();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });

  if (payingWaiter !== null) {
    return (
      <WaiterPayPanel
        waiterId={payingWaiter}
        onDone={() => {
          // The payout is naqd Chiqim: Kutilgan and the unpaid list move. Typed values stay.
          queryClient.invalidateQueries({ queryKey: ['day-close', 'current'] });
          setPayingWaiter(null);
        }}
        onClose={() => setPayingWaiter(null)}
      />
    );
  }

  if (!correcting && !preview) {
    return (
      <div className="flex flex-1 items-center justify-center bg-field px-pad text-center text-[14px] text-muted-foreground">
        Yuklanmoqda…
      </div>
    );
  }

  // A new close names the day it closes (the previous one for a morning count of a forgotten night).
  const day = correcting?.day ?? preview!.closesDay;
  const morningLine = !isCorrection && preview ? closesDayLine(preview.day, preview.closesDay) : null;
  const unpaid = preview?.unpaidWaiters ?? [];
  const unpaidTotal = Number(preview?.unpaidTotal ?? 0);
  const openOrders = preview?.openOrders ?? 0;
  const message = view.error ?? serverError;
  const edit = <T,>(set: (v: T) => void) => (v: T) => {
    setServerError(null);
    setTyped(true);
    setLeaveWarned(false);
    set(v);
  };

  return (
    <>
      <Panel
        head={
          <>
            <div className="text-[15px] font-semibold">{isCorrection ? 'Sanoqni tuzatish' : 'Kunni yopish'}</div>
            <div className="text-[13px] text-muted-foreground">
              {isCorrection ? formatDate(`${day}T12:00:00+05:00`) : closeHeadLine(day, firstClose)}
            </div>
            {morningLine ? <div className="text-[13px] font-semibold">{morningLine}</div> : null}
          </>
        }
        foot={
          <div className="flex flex-col gap-seam">
            {message ? (
              <Field tone="owed" className="py-2 text-[13px]" role="alert">
                {message}
              </Field>
            ) : null}
            {leaveWarned ? (
              <Field tone="owed" className="py-2 text-[13px]" role="alert">
                {LEAVE_WARNING}
              </Field>
            ) : null}
            {view.diff !== null ? (
              <Field tone={view.tone ?? 'raised'} flush className="grid h-9 grid-cols-[1fr_auto] items-center gap-2.5 px-pad" aria-live="polite">
                <FieldLabel>Farq</FieldLabel>
                <RowMoney>{farqText(view.diff)}</RowMoney>
              </Field>
            ) : null}
            <Seam columns="1fr 2fr">
              <Button size="action" variant="secondary" className="w-full" onClick={requestLeave} disabled={mutation.isPending}>
                Bekor qilish
              </Button>
              <Button size="action" className="w-full" onClick={submit} disabled={!view.canClose || mutation.isPending}>
                {mutation.isPending ? 'Saqlanmoqda…' : isCorrection ? 'Tuzatishni saqlash' : 'Kunni yopish'}
              </Button>
            </Seam>
          </div>
        }
      >
        <div className="min-h-0 flex-1 overflow-auto">
          <Seam className="content-start">
            {opening === null ? (
              <div ref={refs.opening} onFocusCapture={() => setActive('opening')}>
                <AmountField
                  label="Ertalab kassada"
                  value={typedOpening}
                  onChange={edit((v: number) => {
                    setTypedOpening(v);
                    setOpeningTyped(true);
                  })}
                  onDone={() => setActive('counted')}
                  showKeypad={active === 'opening'}
                  autoFocus={active === 'opening'}
                />
              </div>
            ) : (
              <Row columns={COLUMNS}>
                <span>Ertalab kassada</span>
                <RowMoney>{formatMoney(opening)}</RowMoney>
              </Row>
            )}
            <Row columns={WINDOW_COLUMNS}>
              <span>{WINDOW_CASH_LABELS.cashIn}</span>
              <RowMoney className="text-success-ink">+{formatMoney(correcting ? correcting.cashIn : preview!.cashIn)}</RowMoney>
            </Row>
            <Row columns={WINDOW_COLUMNS}>
              <span>{WINDOW_CASH_LABELS.cashOut}</span>
              <RowMoney>{signedOut(correcting ? correcting.cashOut : preview!.cashOut)}</RowMoney>
            </Row>
            <Row columns={COLUMNS}>
              <span className="font-semibold">Kutilgan</span>
              <RowMoney>{view.expected === null ? '—' : formatMoney(view.expected)}</RowMoney>
            </Row>

            <div ref={refs.counted} onFocusCapture={() => setActive('counted')}>
              <AmountField
                label="Sanaldi"
                value={counted}
                onChange={edit((v: number) => {
                  setCounted(v);
                  setCountedTyped(true);
                })}
                onDone={() => setActive('carryOver')}
                showKeypad={active === 'counted'}
                autoFocus={active === 'counted'}
              />
            </div>
            <Field tone={view.tone ?? 'raised'} flush className="grid h-row grid-cols-[1fr_150px] items-center gap-2.5 px-pad">
              <FieldLabel>Farq</FieldLabel>
              <RowMoney>
                {view.diff === null ? '—' : farqText(view.diff)}
              </RowMoney>
            </Field>

            {view.shortage && !isCorrection ? (
              <>
                <Button variant="secondary" className="w-full" onClick={() => setExpenseOpen(true)}>
                  Kiritilmagan xarajat qo&apos;shish
                </Button>
                {unpaid.length > 0 ? (
                  <>
                    <Field tone="raised" className="py-2">
                      <FieldLabel>Ofitsiantlarga to&apos;lanmagan</FieldLabel>
                    </Field>
                    {unpaid.map((w) => (
                      <Row key={w.waiterId} columns={COLUMNS} onClick={() => setPayingWaiter(w.waiterId)}>
                        <span className="truncate">{w.waiterName}</span>
                        <RowMoney>{formatMoney(w.owed)}</RowMoney>
                      </Row>
                    ))}
                  </>
                ) : null}
              </>
            ) : null}

            {openOrders > 0 && !isCorrection ? (
              <Row>
                <span className="text-[13px] leading-tight text-muted-foreground">
                  Ochiq buyurtmalar: {openOrders} — keyingi yopishga o&apos;tadi
                </span>
              </Row>
            ) : null}

            <div ref={refs.carryOver} onFocusCapture={() => setActive('carryOver')}>
              <AmountField
                label="Ertaga qoladi"
                value={carryOver}
                onChange={edit(setCarryOver)}
                onDone={submit}
                showKeypad={active === 'carryOver'}
                autoFocus={active === 'carryOver'}
              />
            </div>
            {unpaidTotal > 0 && !isCorrection ? (
              <Row columns="1fr auto">
                <span className="text-[13px] leading-tight">Ofitsiantlar qoldig&apos;i: {formatMoney(unpaidTotal)}</span>
                <Button size="sm" variant="secondary" className="px-3 text-[13px]" onClick={() => edit(setCarryOver)(unpaidTotal)}>
                  Shuncha qoldirish
                </Button>
              </Row>
            ) : null}
            <Row columns={COLUMNS}>
              <span>Egasiga berildi</span>
              <RowMoney className={view.handedOver !== null && view.handedOver > 0 ? 'text-success-ink' : undefined}>
                {view.handedOver === null || view.error !== null ? '—' : formatMoney(view.handedOver)}
              </RowMoney>
            </Row>
          </Seam>
        </div>
      </Panel>

      <ExpenseCreateDialog
        open={expenseOpen}
        onOpenChange={setExpenseOpen}
        onCreated={() => queryClient.invalidateQueries({ queryKey: ['day-close', 'current'] })}
      />
    </>
  );
}
