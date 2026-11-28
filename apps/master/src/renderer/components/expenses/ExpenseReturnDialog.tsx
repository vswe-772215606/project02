import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { expensesApi } from '@/api/expenses';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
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
import { MoneyCell } from '@/components/data/MoneyCell';
import { isTyped, useDiscardGuard } from '@/lib/discard-guard';
import { amountTextEdit, parseSom } from '@/lib/som-input';

export type ReturnTarget = { id: string; reason: string; remainingAmount: string };

export function ExpenseReturnDialog({
  target,
  onClose,
  onSuccess,
}: {
  target: ReturnTarget | null;
  onClose: () => void;
  onSuccess?: () => void;
}) {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setAmount(target?.remainingAmount ?? '');
    setNote('');
    setError(null);
  }, [target?.id, target?.remainingAmount]);

  const mutation = useMutation({
    mutationFn: ({ amount: amt, note: n }: { amount: number; note: string }) => {
      if (!target) throw new Error('Tanlanmagan');
      return expensesApi.recordReturn(target.id, { amount: amt, note: n || undefined });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      onSuccess?.();
      onClose();
    },
    onError: (err: Error) => setError(err.message || "Qaytgan avansni saqlab bo'lmadi"),
  });

  // The amount starts as the whole remainder: only a change from that, or a note, is something typed.
  const guard = useDiscardGuard(amount !== (target?.remainingAmount ?? '') || isTyped(note), `${amount}\u0000${note}`, !!target);
  const discardWarning = guard.warning;
  const requestClose = () => { if (mutation.isPending) return; if (guard.press()) onClose(); };

  const handleSubmit = () => {
    const parsed = parseSom(amount, { allowZero: false });
    if (!parsed.ok) {
      setError(parsed.message);
      return;
    }
    setError(null);
    mutation.mutate({ amount: parsed.value, note });
  };

  return (
    <Dialog open={!!target} onOpenChange={(v) => { if (!v) requestClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Qaytgan avans</DialogTitle>
          <DialogDescription>
            {target ? (
              <>
                <span className="font-medium text-foreground">{target.reason}</span> · Qoldiq:{' '}
                <MoneyCell value={target.remainingAmount} className="font-medium text-foreground" />
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5">
          <Label htmlFor="return-amount">Qaytgan summa (UZS)</Label>
          <Input
            id="return-amount"
            type="text"
            inputMode="numeric"
            pattern="[0-9]*"
            value={amount}
            onChange={(e) => setAmount((prev) => amountTextEdit(prev, e.target.value))}
            placeholder={target?.remainingAmount ?? ''}
            autoFocus
            className="tabular-nums"
          />
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="return-note">Izoh (ixtiyoriy)</Label>
          <Input
            id="return-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="..."
          />
        </div>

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
          <Button variant="outline" onClick={requestClose} disabled={mutation.isPending}>
            Yopish
          </Button>
          <Button onClick={handleSubmit} disabled={mutation.isPending}>
            {mutation.isPending ? 'Saqlanmoqda...' : 'Saqlash'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
