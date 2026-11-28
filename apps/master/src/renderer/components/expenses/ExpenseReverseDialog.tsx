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
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { MoneyCell } from '@/components/data/MoneyCell';
import { Field } from '@/components/blocks';
import { formatDayKey } from '@/lib/expense-form';

export type ReversalTarget = {
  id: string;
  reason: string;
  amount: string;
  /** The past trading day this undo corrects, or null for an entry of today. */
  correctionDay: string | null;
  /** A Keldi payment: its portions and tan narx are taken back too. */
  keldi: boolean;
};

export function ExpenseReverseDialog({
  target,
  onClose,
  onSuccess,
}: {
  target: ReversalTarget | null;
  onClose: () => void;
  /** `correctionDay` is the past day that was corrected, or null for an undo of today's entry. */
  onSuccess?: (correctionDay: string | null) => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setNote('');
    setError(null);
  }, [target?.id]);

  const mutation = useMutation({
    mutationFn: (n: string) => {
      if (!target) throw new Error('Tanlanmagan');
      return expensesApi.reverse(target.id, n, target.correctionDay !== null);
    },
    onSuccess: () => {
      onSuccess?.(target?.correctionDay ?? null);
      onClose();
    },
    onError: (err: Error) => setError(err.message || "Chiqimni bekor qilib bo'lmadi"),
    // After a refusal too: the list on screen may be out of date.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['expenses'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
    },
  });

  const handleSubmit = () => {
    // One undo, one owner message: a second press while the first is in flight is ignored.
    if (mutation.isPending) return;
    const trimmed = note.trim();
    if (trimmed.length < 3) {
      setError('Bekor qilish sababini kamida 3 ta harf bilan yozing');
      return;
    }
    setError(null);
    mutation.mutate(trimmed);
  };

  return (
    <Dialog open={!!target} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Chiqimni bekor qilish</DialogTitle>
          <DialogDescription>
            {target ? (
              <>
                <MoneyCell value={target.amount} className="font-medium text-foreground" /> summalik{' '}
                <span className="font-medium text-foreground">{target.reason}</span> chiqimi bekor qilinadi.
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        {target?.correctionDay ? (
          <Field tone="owed" className="text-[13px]" role="note">
            Bu {formatDayKey(target.correctionDay)} kunini tuzatadi: o&apos;sha kunning foydasi qayta hisoblanadi va egasiga xabar boradi.
          </Field>
        ) : null}
        {target?.keldi ? (
          <p className="text-[13px] text-muted-foreground">
            Keldi bekor qilinsa, taom soni va tan narxi ham qaytadi
          </p>
        ) : null}

        <div className="space-y-1.5">
          <Label htmlFor="reverse-note">Bekor qilish sababi</Label>
          <Textarea
            id="reverse-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Masalan: Adashib kiritildi..."
            autoFocus
            rows={4}
          />
        </div>

        {error && (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={mutation.isPending}>
            Yopish
          </Button>
          <Button variant="destructive" onClick={handleSubmit} disabled={mutation.isPending}>
            {mutation.isPending ? 'Bekor qilinmoqda...' : target?.correctionDay ? 'Tuzatib bekor qilish' : 'Bekor qilish'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
