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
  latestCorrectableDay,
  pickedDay,
  type ExpenseDay,
  type ExpenseKind,
} from '@/lib/expense-form';
import { tradingDayKey } from '@/lib/trading-day';

const KIND_HINT: Record<ExpenseKind, string> = {
  OPERATING: "Foydadan ayriladi: gaz, ijara, ta'mir.",
  FOOD_PURCHASE:
    "Bozordan olingan oziq-ovqat. Kassadan chiqadi, lekin foydadan ikkinchi marta ayrilmaydi: taomning tan narxi orqali hisoblanadi.",
};

/** A label beside its two-button choice, so each extra choice costs one row, not two. */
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
    <div className="grid grid-cols-[84px_1fr] items-center gap-3">
      <Label id={labelId}>{label}</Label>
      <div role="group" aria-labelledby={labelId}>
        <Seam direction="row" columns="1fr 1fr">
          {children}
        </Seam>
      </div>
    </div>
  );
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
  const [kind, setKind] = useState<ExpenseKind>('OPERATING');
  const [day, setDay] = useState<ExpenseDay>({ type: 'today' });
  const [repayable, setRepayable] = useState(false);
  const [method, setMethod] = useState<ExpensePaymentMethod>('CASH');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setAmount('');
      setReason('');
      setNote('');
      setKind('OPERATING');
      setDay({ type: 'today' });
      setRepayable(false);
      setMethod('CASH');
      setError(null);
    }
  }, [open]);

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

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Yangi chiqim</DialogTitle>
          <DialogDescription>Kassadan chiqqan pulni yozing.</DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col gap-3">
          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
            <div className="space-y-1.5">
              <Label htmlFor="expense-amount">Summa (UZS)</Label>
              <Input
                id="expense-amount"
                type="number"
                min="1"
                placeholder="0"
                value={amount}
                onChange={(e) => setAmount(e.target.value)}
                autoFocus
                className="tabular-nums"
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="expense-reason">Sabab / Maqsad</Label>
              <Input
                id="expense-reason"
                placeholder="Masalan: Aziza opaga avans, Gaz balloni"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="expense-note">Izoh (ixtiyoriy)</Label>
              <Input
                id="expense-note"
                placeholder="..."
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>

            <ChoiceRow label="Turi" labelId={kindLabelId}>
              <Button type="button" aria-pressed={kind === 'OPERATING'} variant={kind === 'OPERATING' ? 'default' : 'secondary'} onClick={() => setKind('OPERATING')}>
                Xarajat
              </Button>
              <Button type="button" aria-pressed={kind === 'FOOD_PURCHASE'} variant={kind === 'FOOD_PURCHASE' ? 'default' : 'secondary'} onClick={() => setKind('FOOD_PURCHASE')}>
                Mahsulot xaridi
              </Button>
            </ChoiceRow>
            <p className="bg-field px-pad py-2 text-[13px] text-muted-foreground">{KIND_HINT[kind]}</p>

            <ChoiceRow label="To'lov" labelId={methodLabelId}>
              <Button type="button" aria-pressed={method === 'CASH'} variant={method === 'CASH' ? 'default' : 'secondary'} onClick={() => setMethod('CASH')}>
                Naqd
              </Button>
              <Button type="button" aria-pressed={method === 'CARD'} variant={method === 'CARD' ? 'default' : 'secondary'} onClick={() => setMethod('CARD')}>
                Karta
              </Button>
            </ChoiceRow>
            <p className="text-[13px] text-muted-foreground">
              Karta bilan to&apos;langan chiqim kassadan chiqmaydi, lekin foydani kamaytiradi.
            </p>

            <ChoiceRow label="Qaysi kun" labelId={dayLabelId}>
              <Button type="button" aria-pressed={!isPast} variant={!isPast ? 'default' : 'secondary'} onClick={() => setDay({ type: 'today' })}>
                Bugun
              </Button>
              <Button type="button" aria-pressed={isPast} variant={isPast ? 'default' : 'secondary'} onClick={() => setDay({ type: 'past', day: chosenDay })}>
                O&apos;tgan kun
              </Button>
            </ChoiceRow>

            {isPast ? (
              <>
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
              </>
            ) : null}

            {kind === 'OPERATING' ? (
              <label className="flex cursor-pointer items-start gap-3 rounded-md border border-warning/30 bg-warning/5 px-3 py-2">
                <Checkbox
                  id="expense-repayable"
                  checked={repayable}
                  onCheckedChange={(v) => setRepayable(v === true)}
                  className="mt-0.5"
                />
                <div className="space-y-0.5">
                  <div className="text-sm font-medium">Qaytariladi</div>
                  <p className="text-xs text-muted-foreground">
                    Avans, zalog, vaqtinchalik qarz — keyinroq qaytgan avans yoki yo&apos;qotish belgilanadi.
                  </p>
                </div>
              </label>
            ) : null}
          </div>

          {error && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}

          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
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
