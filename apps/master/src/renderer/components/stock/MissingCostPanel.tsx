import { useState } from 'react';

import { Panel } from '@/components/layout/Screen';
import { Field, FieldLabel, Seam } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { costPriceError } from '@/lib/menu-form';
import type { MissingCostItem } from '@/api/stock';

/** The dish in hand: one box, the cost of one portion. Save moves on to the next dish without one. */
export function MissingCostPanel({
  item,
  hasNext,
  submitting,
  error,
  onSave,
}: {
  item: MissingCostItem;
  hasNext: boolean;
  submitting: boolean;
  error: string | null;
  onSave: (costPrice: string) => void;
}) {
  // Starts on the figure typed for this dish in an earlier version, when there is one: the admin
  // checks it and saves, instead of typing every dish. Nothing is saved until the button.
  const offered = item.previousCost ?? null;
  const [value, setValue] = useState(offered ?? '');
  const [touched, setTouched] = useState(false);
  const valueError = costPriceError('FOOD', value);

  const save = () => {
    setTouched(true);
    if (valueError) return;
    onSave(String(Number(value.replace(/[\s ]/g, ''))));
  };

  const shownError = (touched ? valueError : null) ?? error;

  return (
    <Panel
      head={
        <>
          <div className="text-[15px] font-semibold">{item.name}</div>
          <div className="text-[13px] text-muted-foreground">{item.categoryName}</div>
        </>
      }
      foot={
        <Seam>
          {shownError ? (
            <div className="bg-owed px-pad py-2 text-[13px] text-owed-foreground">{shownError}</div>
          ) : null}
          <Button size="action" className="w-full" disabled={submitting} onClick={save}>
            {submitting ? 'Saqlanmoqda…' : hasNext ? 'SAQLA VA KEYINGISI' : 'SAQLASH'}
          </Button>
        </Seam>
      }
    >
      <Field>
        <FieldLabel>Tan narx (1 porsiya)</FieldLabel>
        <Input
          autoFocus
          type="text"
          inputMode="decimal"
          numeric
          value={value}
          onChange={(e) => {
            setValue(e.target.value);
            setTouched(true);
          }}
          className="mt-1.5"
        />
      </Field>
      <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">
        Bir porsiyani tayyorlash uchun ketgan pul, so'mda.
      </div>
      {offered !== null ? (
        <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">
          Bu taom uchun avval kiritilgan tan narx ko'rsatildi. To'g'ri bo'lsa saqlang, bo'lmasa o'zgartiring.
        </div>
      ) : null}
    </Panel>
  );
}
