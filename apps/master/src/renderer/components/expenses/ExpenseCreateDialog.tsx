import { useEffect, useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { expensesApi } from '@/api/expenses';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Field, Seam } from '@/components/blocks';
import type { ExpensePaymentMethod } from '@/lib/expense-tile';
import {
  buildExpenseBody,
  correctionNotice,
  expenseFormLayout,
  latestCorrectableDay,
  type ExpenseFormRowId,
  pickedDay,
  type ExpenseDay,
  type ExpenseKind,
} from '@/lib/expense-form';
import { tradingDayKey } from '@/lib/trading-day';
import { isTyped, useDiscardGuard } from '@/lib/discard-guard';
import { amountTextEdit } from '@/lib/som-input';

/** Every row of the form is one 48 px line with its label beside it, so the default state fits without scrolling. */
function FieldRow({ label, htmlFor, children }: { label: string; htmlFor?: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-3">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

/** A label beside its two-button choice. */
function ChoiceRow({
  label,
  labelId,
  children,
}: {
  label: string;
  labelId: string;
  children: React.ReactNode;
}) {
  return (
    <div className="grid grid-cols-[120px_1fr] items-center gap-3">
      <Label id={labelId}>{label}</Label>
      <div role="group" aria-labelledby={labelId}>
        <Seam direction="row" columns="1fr 1fr">
          {children}
        </Seam>
      </div>
    </div>
  );
}

/** One 13 px line, only for the non-default choice. */
function Hint({ children }: { children: React.ReactNode }) {
  return <p className="text-[13px] text-muted-foreground">{children}</p>;
}

export function ExpenseCreateDialog({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** `correctionDay` is the past day that was corrected, or null for an entry of today. */
  onCreated?: (correctionDay: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const kindLabelId = useId();
  const methodLabelId = useId();
  const dayLabelId = useId();
  const [amount, setAmount] = useState('');
  const [reason, setReason] = useState('');
  const [note, setNote] = useState('');
  const [kind, setKind] = useState<ExpenseKind | null>(null);
  const [day, setDay] = useState<ExpenseDay>({ type: 'today' });
  const [repayable, setRepayable] = useState(false);
  const [method, setMethod] = useState<ExpensePaymentMethod>('CASH');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAmount('');
      setReason('');
      setNote('');
      setKind(null);
      setDay({ type: 'today' });
      setRepayable(false);
      setMethod('CASH');
      setError(null);
    }
  }, [open]);

  const guard = useDiscardGuard(isTyped(amount) || isTyped(reason) || isTyped(note), `${amount}\u0000${reason}\u0000${note}`, open);
  const discardWarning = guard.warning;
  // Escape, the corner X, the overlay and Bekor qilish all come here: with something typed the first one only warns.
  const requestClose = () => { if (mutation.isPending) return; if (guard.press()) onOpenChange(false); };

  const today = tradingDayKey();
  const chosenDay = pickedDay(day);
  const isPast = day.type === 'past';

  const mutation = useMutation({
    mutationFn: (args: { body: Parameters<typeof expensesApi.create>[0]; correctionDay: string | null }) =>
      expensesApi.create(args.body),
    onSuccess: (_created, args) => {
      onCreated?.(args.correctionDay);
      onOpenChange(false);
    },
    onError: (err: Error) => setError(err.message || "Chiqimni saqlab bo'lmadi"),
    // After a refusal too: a 409 means the list on screen was out of date.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
    },
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // A second press while the first is in flight would be a second expense and a second owner message.
    if (mutation.isPending) return;
    const built = buildExpenseBody({
      amount,
      reason,
      note,
      kind,
      repayable,
      paymentMethod: method,
      day,
      today: tradingDayKey(),
    });
    if (!built.ok) {
      setError(built.error);
      return;
    }
    setError(null);
    mutation.mutate({ body: built.body, correctionDay: built.correctionDay });
  };

  const layout = expenseFormLayout({ kind, method, day, repayable });

  const choice = <T extends string | null>(current: T, value: T, set: (v: T) => void, text: React.ReactNode, className?: string) => (
    <Button type="button" aria-pressed={current === value} variant={current === value ? 'default' : 'secondary'} className={className} onClick={() => set(value)}>
      {text}
    </Button>
  );

  const renderRow = (id: ExpenseFormRowId): React.ReactNode => {
    switch (id) {
      case 'day':
        return (
          <ChoiceRow label="Qaysi kun" labelId={dayLabelId}>
            <Button type="button" aria-pressed={!isPast} variant={!isPast ? 'default' : 'secondary'} onClick={() => setDay({ type: 'today' })}>
              Bugun
            </Button>
            <Button type="button" aria-pressed={isPast} variant={isPast ? 'default' : 'secondary'} onClick={() => setDay({ type: 'past', day: chosenDay })}>
              O&apos;tgan kun
            </Button>
          </ChoiceRow>
        );
      case 'amount':
        return (
          <FieldRow label="Summa (UZS)" htmlFor="expense-amount">
            <Input id="expense-amount" type="text" inputMode="numeric" pattern="[0-9]*" placeholder="0" value={amount} onChange={(e) => setAmount((prev) => amountTextEdit(prev, e.target.value))} autoFocus className="tabular-nums" />
          </FieldRow>
        );
      case 'reason':
        return (
          <FieldRow label="Sabab / Maqsad" htmlFor="expense-reason">
            <Input id="expense-reason" placeholder="Masalan: Aziza opaga avans, Gaz balloni" value={reason} onChange={(e) => setReason(e.target.value)} />
          </FieldRow>
        );
      case 'note':
        return (
          <FieldRow label="Izoh (ixtiyoriy)" htmlFor="expense-note">
            <Input id="expense-note" placeholder="..." value={note} onChange={(e) => setNote(e.target.value)} />
          </FieldRow>
        );
      case 'kind':
        return (
          <ChoiceRow label="Turi" labelId={kindLabelId}>
            {choice<ExpenseKind | null>(kind, 'OPERATING', setKind, 'Xarajat')}
            {choice<ExpenseKind | null>(kind, 'FOOD_PURCHASE', setKind, 'Mahsulot xaridi')}
            {/* The row is two columns wide; the third kind takes a full line under the first two. */}
            {choice<ExpenseKind | null>(kind, 'OWNER_DRAW', setKind, 'Egasi oldi', 'col-span-2')}
          </ChoiceRow>
        );
      case 'method':
        return (
          <ChoiceRow label="To'lov" labelId={methodLabelId}>
            {choice<ExpensePaymentMethod>(method, 'CASH', setMethod, 'Naqd')}
            {choice<ExpensePaymentMethod>(method, 'CARD', setMethod, 'Karta')}
          </ChoiceRow>
        );
      case 'repayable':
        return (
          <label className="flex h-control cursor-pointer items-center gap-3 bg-field px-3">
            <Checkbox id="expense-repayable" checked={repayable} onCheckedChange={(v) => setRepayable(v === true)} />
            <span className="text-sm font-medium">Qaytariladi</span>
          </label>
        );
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => { if (v) onOpenChange(v); else requestClose(); }}>
      {/* While the request is in flight the dialog cannot be closed (overlay, Esc, X): a reset form could be sent twice. */}
      <DialogContent
        hideClose={mutation.isPending}
        onInteractOutside={(e) => { if (mutation.isPending) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (mutation.isPending) e.preventDefault(); }}
        className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Yangi chiqim</DialogTitle>
          <DialogDescription>Kassadan chiqqan pulni yozing.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
            {layout.rows.map((row) => (
              <div key={row.id} className="space-y-1">
                {renderRow(row.id)}
                {row.hint ? <Hint>{row.hint}</Hint> : null}
              </div>
            ))}
          </div>

          {layout.correction ? (
            <div className="space-y-2">
              <Input
                type="date"
                value={chosenDay ?? ''}
                max={latestCorrectableDay(today)}
                onChange={(e) => setDay({ type: 'past', day: e.target.value || null })}
                aria-label="Tuzatiladigan kun"
              />
              <Field tone="owed" className="text-[13px]" role="note">
                {correctionNotice(chosenDay)}
              </Field>
            </div>
          ) : null}

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          {discardWarning ? (
            <p role="alert" className="text-[13px] text-owed-ink">
              {discardWarning}
            </p>
          ) : null}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={requestClose}
              disabled={mutation.isPending}
            >
              Bekor qilish
            </Button>
            <Button type="submit" disabled={mutation.isPending}>
              {mutation.isPending ? 'Saqlanmoqda…' : isPast ? 'Tuzatishni saqlash' : 'Saqlash'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
