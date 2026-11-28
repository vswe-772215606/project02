import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import { toast } from 'sonner';

import { debtsApi } from '@/api/debts';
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
import { writeOffReasonError } from '@/lib/debt-view';
import { formatMoney } from '@/lib/format';

export type DebtWriteOffTarget = { id: string; debtorName: string; remainingAmount: string };

/**
 * Hisobdan chiqarish — asks first: the loss becomes today's Xarajat and the
 * owner is told (money rules D14). The confirm button is off while the request
 * is in flight, and the lists refetch whether it succeeds or fails, because a
 * refused write-off usually means the debt moved under us.
 */
export function DebtWriteOffDialog({
  target,
  onClose,
  onDone,
}: {
  target: DebtWriteOffTarget | null;
  onClose: () => void;
  /** Called after the request settles, success or failure, so the page can refetch the debt. */
  onDone?: () => void;
}) {
  const queryClient = useQueryClient();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReason('');
    setError(null);
  }, [target?.id]);

  const mutation = useMutation({
    mutationFn: (text: string) => {
      if (!target) throw new Error('Tanlanmagan');
      return debtsApi.writeOff(target.id, text);
    },
    onSuccess: () => {
      toast.success('Qarz hisobdan chiqarildi');
      onClose();
    },
    onError: (err: Error) => setError(err.message || "Saqlab bo'lmadi"),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['debts'] });
      void queryClient.invalidateQueries({ queryKey: ['finance'] });
      onDone?.();
    },
  });

  const submit = () => {
    if (mutation.isPending) return;
    const problem = writeOffReasonError(reason);
    if (problem) {
      setError(problem);
      return;
    }
    setError(null);
    mutation.mutate(reason.trim());
  };

  return (
    <Dialog open={!!target} onOpenChange={(open) => { if (!open && !mutation.isPending) onClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Qarzni hisobdan chiqarish</DialogTitle>
          <DialogDescription>
            {target ? (
              <>
                <span className="font-medium text-foreground">{target.debtorName}</span> · Hisobdan chiqariladigan qoldiq:{' '}
                <span className="font-medium tabular-nums text-foreground">{formatMoney(target.remainingAmount)} so&apos;m</span>
              </>
            ) : null}
          </DialogDescription>
        </DialogHeader>

        <Alert>
          <AlertTriangle className="h-4 w-4 text-warning" />
          <AlertDescription className="text-[13px]">
            Bu summa bugungi Xarajatga yoziladi va foydani kamaytiradi. Kassa o&apos;zgarmaydi. Egasiga xabar boradi. Qarzdor
            keyin to&apos;lasa, to&apos;lovni shu yerda qabul qilasiz.
          </AlertDescription>
        </Alert>

        <div className="space-y-1.5">
          <Label htmlFor="debt-writeoff-reason">Sabab</Label>
          <Textarea
            id="debt-writeoff-reason"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="Masalan: Shahardan ketgan, topib bo'lmadi"
            autoFocus
            rows={3}
          />
        </div>

        {error ? (
          <Alert variant="destructive">
            <AlertTriangle className="h-4 w-4" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        ) : null}

        <DialogFooter>
          <Button variant="secondary" onClick={onClose} disabled={mutation.isPending}>
            Yopish
          </Button>
          <Button variant="destructive" onClick={submit} disabled={mutation.isPending}>
            {mutation.isPending ? 'Yozilmoqda…' : 'Hisobdan chiqarish'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
