import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';

import { Panel } from '@/components/layout/Screen';
import {
  AmountField,
  MoneyField,
  Row,
  RowHeader,
  RowMoney,
  RowSub,
  Seam,
} from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatMoney } from '@/lib/format';
import { cn } from '@/lib/utils';
import { cashChange } from '@/lib/cash-change';
import { balanceLine, confirmBlocker, nextAmountSlot, type AmountSlot } from '@/lib/ticket-gate';
import { debtsApi } from '@/api/debts';
import type { ConfirmBody, Order, PaymentMethod } from '@/api/orders';
import { addLeg as addLegTo, fitLegsToDue, removeLeg as removeLegFrom, setLegAmount, toPayments, type Leg } from '@/lib/payment-legs';

/** Which field the middle of the panel is currently driving. `null` = the line list. */
type Editing = { kind: 'discount' } | { kind: 'payment'; index: number } | { kind: 'debtor' } | { kind: 'reason' } | { kind: 'received' } | null;

/** One person, folded together from however many debts they already carry. */
type Debtor = { name: string; phone: string | null; outstanding: number; lastAt: string };

const METHOD_LABEL: Record<PaymentMethod, string> = {
  CASH: 'Naqd',
  CARD: 'Karta',
  DEBT: 'Nasiya',
};

/**
 * Collapse the debt ledger into one row per person, most recently seen first.
 *
 * Debtor names are free text on `Debt`, so the same customer can already own
 * several rows; the picker exists partly to stop that growing. Folding by the
 * trimmed name means picking an existing entry reuses their exact spelling
 * rather than minting a near-duplicate.
 */
function foldDebtors(items: Array<{
  debtorName: string;
  debtorPhone: string | null;
  remainingAmount: string;
  openedAt: string;
}>): Debtor[] {
  const byName = new Map<string, Debtor>();

  for (const item of items) {
    const name = item.debtorName.trim();
    if (!name) continue;

    const parsed = Number(item.remainingAmount);
    const remaining = Number.isFinite(parsed) ? parsed : 0;
    const existing = byName.get(name);

    if (!existing) {
      byName.set(name, {
        name,
        phone: item.debtorPhone,
        outstanding: remaining,
        lastAt: item.openedAt,
      });
      continue;
    }

    existing.outstanding += remaining;
    // Keep the phone number from their most recent debt — the older one is
    // more likely to be the stale number.
    if (item.openedAt > existing.lastAt) {
      existing.lastAt = item.openedAt;
      existing.phone = item.debtorPhone ?? existing.phone;
    }
  }

  return [...byName.values()].sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}

/**
 * The order in hand.
 *
 * Everything that must stay reachable — the total and TASDIQLASH — lives in
 * the panel's foot, outside the scroll. The keypad, the debtor picker and the
 * line list all share the middle rather than growing the panel, so no payment
 * method can push the confirm button off a 768px screen.
 *
 * A nasiya leg needs a debtor before it can close. Nasiya is a regulars
 * business, so the picker leads with the people already in the debt ledger —
 * one tap, no typing — and only falls back to a text field for someone new.
 */
export function OrderTicket({
  order,
  submitting,
  error,
  onConfirm,
}: {
  order: Order;
  submitting: boolean;
  error?: string | null;
  onConfirm: (body: ConfirmBody) => void;
}) {
  const [discount, setDiscount] = useState(0);
  const [discountReason, setDiscountReason] = useState('');
  const [legs, setLegs] = useState<Leg[]>([{ method: 'CASH', amount: order.totalAmount }]);
  // The seeded CASH leg is the balancing leg — it absorbs whatever the other
  // methods do not cover.
  const [balancingIndex] = useState(0);
  const [editing, setEditing] = useState<Editing>(null);
  /** Olindi — cash the customer handed over. Display only, never sent. */
  const [received, setReceived] = useState(0);
  const [debtorName, setDebtorName] = useState('');
  const [debtorPhone, setDebtorPhone] = useState<string | null>(null);
  const [typingNewDebtor, setTypingNewDebtor] = useState(false);
  /** On-screen pad, opt-in — see the toggle below the amount field. */
  const [showPad, setShowPad] = useState(false);
  /** TASDIQLASH: where focus lands after Enter in the last amount field. */
  const confirmRef = useRef<HTMLButtonElement>(null);

  // Both bases come from the LINES, not from the snapshot columns. On a SENT
  // order every snapshot is still null, so `subtotalSnapshot ?? totalAmount`
  // silently resolved to food PLUS service. The server clamps the discount at
  // the food subtotal alone (billing.service.ts), so on any order carrying a
  // XIZMAT line — which is most of them — comping the bill showed TO'LANADI 0
  // here while the server still wanted the service charge, and the operator
  // got an English PAYMENT_MISMATCH.
  const activeLines = useMemo(
    () => (order.lines ?? []).filter((line) => !line.isCanceled),
    [order.lines],
  );
  const foodBase = useMemo(
    () =>
      activeLines
        .filter((line) => line.menuItemKind !== 'SERVICE')
        .reduce((sum, line) => sum + line.price * line.quantity, 0),
    [activeLines],
  );
  const serviceBase = useMemo(
    () =>
      activeLines
        .filter((line) => line.menuItemKind === 'SERVICE')
        .reduce((sum, line) => sum + line.price * line.quantity, 0),
    [activeLines],
  );

  const due = useMemo(
    () => Math.max(foodBase - discount, 0) + serviceBase,
    [foodBase, discount, serviceBase],
  );
  // When `due` moves — a discount typed or changed — the legs follow it: a rise
  // lands on Naqd, a fall comes off Naqd and then off the newest other leg
  // (`fitLegsToDue`, Money Map issue 16).
  useEffect(() => {
    setLegs((current) => fitLegsToDue(current, due, balancingIndex));
  }, [due, balancingIndex]);

  const paid = useMemo(() => legs.reduce((sum, leg) => sum + leg.amount, 0), [legs]);
  const balanced = paid === due;
  const gap = balanceLine(due, paid);
  const hasDebtLeg = legs.some((leg) => leg.method === 'DEBT' && leg.amount > 0);
  const needsDebtor = hasDebtLeg && debtorName.trim().length === 0;
  const cashLeg = legs.find((leg) => leg.method === 'CASH');
  const cashAmount = cashLeg?.amount ?? 0;
  const change = cashChange(received, cashAmount);
  // Olindi belongs to a Naqd amount: when that goes to 0 (a discount, or Naqd
  // shrinking for another leg) the row hides, so the figure must not wait in
  // state to come back later.
  useEffect(() => {
    if (cashAmount <= 0) setReceived(0);
  }, [cashAmount]);
  const blocker = confirmBlocker({ discount, discountReason, needsDebtor });

  // Only fetched once a nasiya leg exists — the vast majority of confirms are
  // cash and never touch the debt ledger. Same key as the unfiltered Qarzlar
  // list, so the two share a cache entry.
  const { data: debts } = useQuery({
    queryKey: ['debts', ''],
    queryFn: () => debtsApi.list(),
    enabled: hasDebtLeg,
    staleTime: 60_000,
  });

  const debtors = useMemo(() => foldDebtors(debts?.items ?? []), [debts]);

  const editingValue =
    editing?.kind === 'discount'
      ? discount
      : editing?.kind === 'received'
        ? received
        : editing?.kind === 'payment'
          ? (legs[editing.index]?.amount ?? 0)
          : 0;

  const editingLabel =
    editing?.kind === 'discount'
      ? 'Chegirma'
      : editing?.kind === 'received'
        ? 'Olindi'
        : editing?.kind === 'payment'
          ? METHOD_LABEL[legs[editing.index]?.method ?? 'CASH']
          : '';

  // AmountField owns key handling now — both the on-screen pad and the
  // hardware keyboard land here as a finished number.
  const setEditingValue = (next: number) => {
    if (!editing) return;
    if (editing.kind === 'discount') {
      setDiscount(Math.min(next, foodBase));
      return;
    }
    if (editing.kind === 'received') {
      setReceived(next);
      return;
    }
    if (editing.kind !== 'payment') return;
    const index = editing.index;
    setLegs((current) => setLegAmount(current, index, next, due, balancingIndex));
  };

  const addLeg = (method: PaymentMethod) => {
    setLegs((current) => addLegTo(current, method, due, balancingIndex));
    // Naming the debtor is the next thing that has to happen, and TASDIQLASH
    // stays disabled until it does — so go straight there rather than making
    // the operator discover a second row.
    if (method === 'DEBT' && debtorName.trim().length === 0) {
      setTypingNewDebtor(false);
      setEditing({ kind: 'debtor' });
    }
  };

  const chooseDebtor = (debtor: Debtor) => {
    setDebtorName(debtor.name);
    setDebtorPhone(debtor.phone);
    setTypingNewDebtor(false);
    setEditing(null);
  };

  const startNewDebtor = () => {
    setDebtorName('');
    setDebtorPhone(null);
    setTypingNewDebtor(true);
  };

  // Leaving the discount with no reason goes straight to the reason: the bill
  // cannot close without one (D3), as a nasiya cannot without a debtor.
  const finishEditing = () => {
    if (editing?.kind === 'discount' && discount > 0 && discountReason.trim() === '') {
      setEditing({ kind: 'reason' });
      return;
    }
    setEditing(null);
  };

  // Enter in an amount field (or in the reason): the editor would unmount under the cursor and focus would fall to the
  // page, so move it on, to the next amount field in ticket order and from the last one to TASDIQLASH. Never submits.
  const advanceFrom = (from: 'discount' | 'payment' | 'received') => {
    if (editing?.kind === 'discount' && discount > 0 && discountReason.trim() === '') {
      setEditing({ kind: 'reason' });
      return;
    }
    const slot: AmountSlot = editing?.kind === 'payment' ? { kind: 'payment', index: editing.index } : from === 'received' ? { kind: 'received' } : { kind: 'discount' };
    const next = nextAmountSlot(slot, legs);
    if (next) {
      setEditing(next);
      return;
    }
    setEditing(null);
    confirmRef.current?.focus();
  };

  const submit = () => {
    const name = debtorName.trim();
    onConfirm({
      discountAmount: discount > 0 ? discount : null,
      discountReason: discount > 0 ? discountReason.trim() : null,
      payments: toPayments(legs),
      ...(hasDebtLeg && name
        ? { debt: { debtorName: name, ...(debtorPhone ? { debtorPhone } : {}) } }
        : {}),
    });
  };

  return (
    <Panel
      head={
        <>
          <div className="text-[15px] font-semibold">
            {order.tableName ?? (order.orderType === 'TAKEAWAY' ? 'Olib ketish' : 'Stol yo\'q')}
          </div>
          <div className="text-[13px] text-muted-foreground">
            {order.waiter?.fullName ?? '—'} · {order.itemCount} pozitsiya
          </div>
        </>
      }
      foot={
        <Seam>
          {error ? (
            <div className="bg-owed px-pad py-2 text-[13px] text-owed-foreground">{error}</div>
          ) : null}
          {gap ? (
            <div className="bg-field-raised px-pad py-2 text-[13px] text-muted-foreground">
              {gap.label}: {formatMoney(gap.amount)} so'm
            </div>
          ) : null}
          {blocker ? <div className="bg-owed px-pad py-2 text-[13px] text-owed-foreground">{blocker}</div> : null}
          <div className="flex items-center justify-between bg-selected px-pad py-2.5 text-selected-foreground">
            <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">To'lanadi</span>
            <span className="text-[22px] font-semibold tabular-nums">{formatMoney(due)}</span>
          </div>
          <Button ref={confirmRef} size="action" className="w-full" disabled={!balanced || blocker !== null || submitting} onClick={submit}>
            {submitting ? 'Saqlanmoqda…' : 'TASDIQLASH'}
          </Button>
        </Seam>
      }
    >
      {editing?.kind === 'reason' ? (
        <div className="flex min-h-[152px] flex-1 flex-col gap-seam">
          <RowHeader className="shrink-0">Chegirma sababi</RowHeader>
          <div className="flex min-h-0 flex-1 flex-col gap-seam bg-field-raised p-seam">
            <Input
              autoFocus
              maxLength={200}
              value={discountReason}
              onChange={(event) => setDiscountReason(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter') {
                  event.preventDefault();
                  advanceFrom('discount');
                }
              }}
              placeholder="Masalan: doimiy mijoz"
              aria-label="Chegirma sababi"
            />
            <div className="flex flex-1 items-end">
              <Button className="w-full" onClick={() => setEditing(null)}>
                Tayyor
              </Button>
            </div>
          </div>
        </div>
      ) : editing?.kind === 'debtor' ? (
        <div className="flex min-h-0 flex-1 flex-col gap-seam">
          <RowHeader className="shrink-0">
            {typingNewDebtor ? 'Yangi qarzdor' : 'Qarzdorni tanlang'}
          </RowHeader>

          {typingNewDebtor ? (
            <div className="flex min-h-0 flex-1 flex-col gap-seam bg-field-raised p-seam">
              <Input
                autoFocus
                value={debtorName}
                onChange={(event) => {
                  setDebtorName(event.target.value);
                  setDebtorPhone(null);
                }}
                placeholder="Qarzdor ismi"
                aria-label="Qarzdor ismi"
              />
              <div className="flex flex-1 items-end gap-seam">
                <Button
                  variant="secondary"
                  className="flex-1"
                  onClick={() => setTypingNewDebtor(false)}
                >
                  Ro'yxat
                </Button>
                <Button
                  className="flex-1"
                  disabled={debtorName.trim().length === 0}
                  onClick={() => setEditing(null)}
                >
                  Tayyor
                </Button>
              </div>
            </div>
          ) : (
            <>
              <div className="min-h-0 flex-1 overflow-auto">
                <Seam className="content-start">
                  {debtors.map((debtor) => (
                    <Row
                      key={debtor.name}
                      columns="1fr 110px"
                      selected={debtor.name === debtorName}
                      onClick={() => chooseDebtor(debtor)}
                    >
                      <span className="min-w-0 truncate">
                        {debtor.name}
                        <RowSub>{debtor.phone ?? 'telefon yo\'q'}</RowSub>
                      </span>
                      <RowMoney>
                        {debtor.outstanding > 0 ? formatMoney(debtor.outstanding) : '—'}
                      </RowMoney>
                    </Row>
                  ))}
                  {debtors.length === 0 ? (
                    <div className="bg-field px-pad py-3 text-[13px] text-muted-foreground">
                      Avvalgi qarzdorlar yo'q
                    </div>
                  ) : null}
                </Seam>
              </div>
              <Button size="action" className="w-full shrink-0" onClick={startNewDebtor}>
                + Yangi qarzdor
              </Button>
            </>
          )}
        </div>
      ) : editing ? (
        /* `overflow-auto` is the fix for the clipping: the pad is a fixed
           270px and this column shrinks by 48px for every payment leg above
           it, so on a short panel the bottom row used to be cut in half. */
        <div className="flex min-h-[152px] flex-1 flex-col gap-seam overflow-auto bg-field-raised p-seam">
          <AmountField
            value={editingValue}
            onChange={setEditingValue}
            onDone={() => advanceFrom(editing.kind === 'discount' || editing.kind === 'received' ? editing.kind : 'payment')}
            label={editingLabel}
            showKeypad={showPad}
          />
          {editing.kind === 'received' && change.kind !== 'none' ? (
            <MoneyField
              size="compact"
              tone={change.kind === 'change' ? 'settled' : 'owed'}
              label={change.kind === 'change' ? 'Qaytim' : 'Olindi kam'}
              value={formatMoney(change.amount)}
              unit="so'm"
              className="shrink-0"
            />
          ) : null}
          {/* Off by default. The operator's words: "enable keyboard, and if the
              keyboard is enable do not display numpad, there is no place in
              this small monoblock." Every till on site has a keyboard, so the
              pad is opt-in for finger use rather than a 270px block competing
              for a panel that does not have the room. */}
          {/* `outline` is bg-field, not bg-field-raised. A `secondary` button
              here carried the same fill as the container behind it, so both
              controls read as plain text rather than targets. */}
          <Button
            variant={showPad ? 'default' : 'outline'}
            className="w-full shrink-0"
            onClick={() => setShowPad((open) => !open)}
          >
            {showPad ? 'Raqam panelini yashirish' : 'Raqam paneli'}
          </Button>
          <Button variant="outline" className="w-full shrink-0" onClick={() => finishEditing()}>
            Tayyor
          </Button>
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-auto">
          <Seam className="content-start">
            {order.lines
              ?.filter((line) => !line.isCanceled)
              .map((line) => (
                <Row key={line.id} columns="1fr 110px">
                  <span className="min-w-0 truncate">
                    {line.quantity}× {line.nameSnapshot || line.name}
                    {line.notes ? <RowSub>{line.notes}</RowSub> : null}
                  </span>
                  <RowMoney>{formatMoney(line.price * line.quantity)}</RowMoney>
                </Row>
              ))}
          </Seam>
        </div>
      )}

      <Seam className="min-h-0 content-start overflow-auto">
        <Row columns="1fr 130px" onClick={() => setEditing({ kind: 'discount' })}>
          <span>Chegirma</span>
          <RowMoney>{formatMoney(discount)}</RowMoney>
        </Row>

        {discount > 0 ? (
          <Row columns="1fr 1fr" onClick={() => setEditing({ kind: 'reason' })}>
            <span>Sabab</span>
            <span className={cn('min-w-0 truncate text-right font-semibold', !discountReason.trim() && 'text-owed-ink')}>
              {discountReason.trim() || 'Yozilmagan'}
            </span>
          </Row>
        ) : null}

        {/* A discount never touches the service charge — that is the waiter's
            pay and is meant to survive a comped meal. Without this row a fully
            comped bill still shows an amount owed and looks like a bug. */}
        {serviceBase > 0 ? (
          <Row columns="1fr 130px">
            <span className="text-muted-foreground">Xizmat haqi</span>
            <RowMoney>{formatMoney(serviceBase)}</RowMoney>
          </Row>
        ) : null}

        {legs.map((leg, index) => (
          <Fragment key={`${leg.method}-${index}`}>
          {/* The Row below renders as a <button> (it has an onClick), so the
              remove control must sit beside it rather than inside it — a
              button nested in a button is invalid markup. This wrapper is the
              grid row instead; the Row and the × share it as flex siblings. */}
          <div className="flex gap-seam bg-seam">
            <Row
              className="flex-1"
              columns="1fr 130px"
              onClick={() => setEditing({ kind: 'payment', index })}
            >
              <span>{METHOD_LABEL[leg.method]}</span>
              <RowMoney>{formatMoney(leg.amount)}</RowMoney>
            </Row>
            {legs.length > 1 ? (
              <button
                type="button"
                aria-label={`${METHOD_LABEL[leg.method]} qatorini o'chirish`}
                className="h-control w-control bg-field text-owed-ink"
                onClick={() => {
                  setLegs((current) => removeLegFrom(current, index, due, balancingIndex));
                  if (leg.method === 'CASH') setReceived(0);
                  setEditing(null);
                }}
              >
                ×
              </button>
            ) : null}
          </div>
          {leg.method === 'CASH' && leg.amount > 0 ? (
            <Row columns="1fr 1fr" onClick={() => setEditing({ kind: 'received' })}>
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="text-[13px] text-muted-foreground">Olindi</span>
                <span className="text-[17px] font-semibold tabular-nums">{received > 0 ? formatMoney(received) : '—'}</span>
              </span>
              {change.kind === 'none' ? (
                <span />
              ) : (
                <span className={cn('flex min-w-0 items-baseline justify-end gap-2', change.kind === 'short' && 'text-owed-ink')}>
                  <span className="text-[13px]">{change.kind === 'change' ? 'Qaytim' : 'Olindi kam'}</span>
                  <span className="text-[17px] font-semibold tabular-nums">{formatMoney(change.amount)}</span>
                </span>
              )}
            </Row>
          ) : null}
          </Fragment>
        ))}

        {hasDebtLeg ? (
          <Row
            columns="1fr 1fr"
            onClick={() => {
              setTypingNewDebtor(false);
              setEditing({ kind: 'debtor' });
            }}
          >
            <span>Qarzdor</span>
            <span className="min-w-0 truncate text-right font-semibold">
              {debtorName.trim() || 'Tanlanmagan'}
            </span>
          </Row>
        ) : null}

        <div className="flex gap-seam bg-field px-pad py-2">
          {(['CASH', 'CARD', 'DEBT'] as const)
            .filter((method) => !legs.some((leg) => leg.method === method))
            .map((method) => (
              <Button key={method} variant="secondary" size="sm" onClick={() => addLeg(method)}>
                + {METHOD_LABEL[method]}
              </Button>
            ))}
        </div>
      </Seam>
    </Panel>
  );
}
