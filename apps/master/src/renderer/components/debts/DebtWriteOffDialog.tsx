import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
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
import { writeOffReasonError, writeOffToast } from '@/lib/debt-view';
import { formatMoney } from '@/lib/format';
import { isTyped, useDiscardGuard } from '@/lib/discard-guard';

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

  // The balance may have changed since the list was read (a repayment landed), and the server writes off
  // what the debt holds when the request arrives: read it again when the dialog opens, and show that.
  const fresh = useQuery({
    queryKey: ['debts', 'detail', target?.id, 'write-off'],
    queryFn: () => debtsApi.getById(target?.id as string),
    enabled: !!target,
    staleTime: 0,
    gcTime: 0,
  });
  const remaining = fresh.data?.remainingAmount ?? target?.remainingAmount ?? '0';

  useEffect(() => {
    setReason('');
    setError(null);
  }, [target?.id]);

  const mutation = useMutation({
    mutationFn: (text: string) => {
      if (!target) throw new Error('Tanlanmagan');
      return debtsApi.writeOff(target.id, text);
    },
    onSuccess: (debt) => {
      toast.success(writeOffToast(debt.writtenOffAmount));
      onClose();
    },
    onError: (err: Error) => setError(err.message || "Saqlab bo'lmadi"),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['debts'] });
      void queryClient.invalidateQueries({ queryKey: ['finance'] });
      onDone?.();
    },
  });

  const guard = useDiscardGuard(isTyped(reason), reason, !!target);
  const discardWarning = guard.warning;
  const requestClose = () => { if (mutation.isPending) return; if (guard.press()) onClose(); };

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
    <Dialog open={!!target} onOpenChange={(open) => { if (!open) requestClose(); }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Qarzni hisobdan chiqarish</DialogTitle>
          <DialogDescription>
            {target ? (
              <>
                <span className="font-medium text-foreground">{target.debtorName}</span> · Hisobdan chiqariladigan qoldiq:{' '}
                <span className="font-medium tabular-nums text-foreground">{formatMoney(remaining)} so&apos;m</span>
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

        {discardWarning ? (
          <p role="alert" className="text-[13px] text-owed-ink">
            {discardWarning}
          </p>
        ) : null}

        <DialogFooter>
          <Button variant="secondary" onClick={requestClose} disabled={mutation.isPending}>
            Yopish
          </Button>
          <Button variant="destructive" onClick={submit} disabled={mutation.isPending || fresh.isFetching}>
            {mutation.isPending ? 'Yozilmoqda…' : 'Hisobdan chiqarish'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
