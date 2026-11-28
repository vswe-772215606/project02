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
import { afterUndoRefusal, undoWording, type UndoCorrection } from '@/lib/expense-form';

export type ReversalTarget = {
  id: string;
  reason: string;
  amount: string;
  /** The trading day the row belongs to (the server's `tradingDay`). */
  tradingDay: string;
  /** What this undo corrects (past day, or today's counted window), or null for a plain undo. */
  correction: UndoCorrection;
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
  /** `corrected` is true when the undo was written as a correction (the owner was told). */
  onSuccess?: (corrected: boolean) => void;
}) {
  const queryClient = useQueryClient();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  // Starts as the row's own answer; a refusal ("the count happened meanwhile") can turn it into a correction.
  const [correction, setCorrection] = useState<UndoCorrection>(null);

  useEffect(() => {
    setNote('');
    setError(null);
    setCorrection(target?.correction ?? null);
  }, [target?.id, target?.correction]);

  const wording = undoWording(correction);

  const mutation = useMutation({
    // Everything the request and its toast need travels in the variables: closing the dialog
    // mid-request must not turn a correction into a plain undo.
    mutationFn: (args: { id: string; note: string; flag: boolean }) =>
      expensesApi.reverse(args.id, args.note, args.flag),
    onSuccess: (_done, args) => {
      onSuccess?.(args.flag);
      onClose();
    },
    onError: (err: Error & { code?: string }, args) => {
      const next = afterUndoRefusal(args.flag ? correction : null, target?.tradingDay ?? '', err);
      setCorrection(next.correction);
      setError(next.message);
    },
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
    if (!target) return;
    setError(null);
    mutation.mutate({ id: target.id, note: trimmed, flag: wording.flag });
  };

  return (
    <Dialog open={!!target} onOpenChange={(v) => { if (!v && !mutation.isPending) onClose(); }}>
      {/* While the request is in flight the dialog cannot be closed (overlay, Esc, X). */}
      <DialogContent
        hideClose={mutation.isPending}
        onInteractOutside={(e) => { if (mutation.isPending) e.preventDefault(); }}
        onEscapeKeyDown={(e) => { if (mutation.isPending) e.preventDefault(); }}
        className="sm:max-w-md"
      >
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

        {wording.notice ? (
          <Field tone="owed" className="text-[13px]" role="note">
            {wording.notice}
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
            {mutation.isPending ? 'Bekor qilinmoqda...' : wording.button}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
