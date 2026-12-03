import { useEffect, useState } from 'react';

import { Panel } from '@/components/layout/Screen';
import { Keypad, Row, RowSub, Seam, type KeypadKey } from '@/components/blocks';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { formatDate, formatMoney } from '@/lib/format';
import {
  FRESH_STOCK_DRAFT,
  pressStockKey,
  stockSavePayload,
  type RestockField,
  type StockSavePayload,
  type StockVerb,
} from '@/lib/stock-entry';
import type { StockEntry, StockItem } from '@/api/stock';

export type { StockVerb };

function entryLine(entry: StockEntry): string {
  if (entry.kind === 'RESTOCK') {
    const paid = entry.paidUzs ? ` · ${formatMoney(entry.paidUzs)} so'm` : '';
    return `+${entry.qty}${paid} → ${entry.countAfter}`;
  }
  return `${entry.countBefore ?? '—'} → ${entry.countAfter}`;
}

/**
 * The dish in hand.
 *
 * Counting is the reason this screen exists, so the keypad is resident rather
 * than contextual — unlike the confirm panel, where typing is the exception.
 * The two verbs are a labelled switch, never two identical adjacent buttons.
 *
 * What the pad holds and when it may be saved is `lib/stock-entry.ts`: a count
 * nobody typed and a Keldi of no portions cannot be saved. The page remounts
 * this panel after a saved Keldi, so the same arrival cannot be saved twice.
 */
export function StockPanel({
  item,
  entries,
  verb,
  onVerbChange,
  submitting,
  hasNextUncounted,
  onSave,
}: {
  item: StockItem;
  entries: StockEntry[];
  verb: StockVerb;
  onVerbChange: (verb: StockVerb) => void;
  submitting: boolean;
  hasNextUncounted: boolean;
  onSave: (payload: StockSavePayload) => void;
}) {
  const [draft, setDraft] = useState(FRESH_STOCK_DRAFT);
  const [updateCost, setUpdateCost] = useState(true);
  const { counted, qty, paid, field } = draft;

  // A new dish or a new mode is a new entry — never inherit the previous one's
  // digits, and never a count nobody typed.
  useEffect(() => {
    setDraft(FRESH_STOCK_DRAFT);
  }, [item.id, verb]);

  const onKey = (key: KeypadKey) => setDraft((current) => pressStockKey(verb, current, key));
  const setField = (next: RestockField) => setDraft((current) => ({ ...current, field: next }));

  const derivedUnitCost = verb === 'restock' && paid > 0 && qty > 0 ? Math.round(paid / qty) : null;
  const payload = stockSavePayload(verb, draft, updateCost);
  const canSave = payload !== null;
  // Nothing typed is not a count of 0: the screen shows a dash until a digit is pressed.
  const countedText = counted === null ? '—' : counted;

  const save = () => {
    if (payload) onSave(payload);
  };

  const saveLabel =
    verb === 'count'
      ? hasNextUncounted
        ? 'SAQLA VA KEYINGISI'
        : 'SAQLA'
      : 'KELDINI SAQLASH';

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
          <div className="flex items-center justify-between bg-selected px-pad py-2.5 text-selected-foreground">
            <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">
              {verb === 'count' ? 'Yangi qoldiq' : 'Yangi qoldiq'}
            </span>
            <span className="text-[22px] font-semibold tabular-nums">
              {verb === 'count' ? countedText : (item.stockCount ?? 0) + qty}
            </span>
          </div>
          <Button size="action" className="w-full" disabled={!canSave || submitting} onClick={save}>
            {submitting ? 'Saqlanmoqda…' : saveLabel}
          </Button>
        </Seam>
      }
    >
      <Seam direction="row" columns="1fr 1fr" className="shrink-0">
        <Button
          variant={verb === 'count' ? 'default' : 'secondary'}
          onClick={() => onVerbChange('count')}
        >
          Sanoq
        </Button>
        <Button
          variant={verb === 'restock' ? 'default' : 'secondary'}
          onClick={() => onVerbChange('restock')}
        >
          Keldi
        </Button>
      </Seam>

      <div className="shrink-0 bg-field px-pad py-2 text-[13px] text-muted-foreground">
        {verb === 'count'
          ? 'Hozir omborda nechta borligini yozing — raqam shu qiymatga o\'rnatiladi.'
          : 'Nechta keldi va (ixtiyoriy) qancha to\'landi.'}
      </div>

      {verb === 'restock' && (
        <Seam className="shrink-0">
          <Row columns="1fr 120px" selected={field === 'qty'} onClick={() => setField('qty')}>
            <span>Nechta keldi</span>
            <span className="text-right text-[17px] font-semibold tabular-nums">{qty}</span>
          </Row>
          <Row columns="1fr 120px" selected={field === 'paid'} onClick={() => setField('paid')}>
            <span>
              To'landi
              {derivedUnitCost !== null ? <RowSub>birlik {formatMoney(derivedUnitCost)}</RowSub> : null}
            </span>
            <span className="text-right text-[17px] font-semibold tabular-nums">{formatMoney(paid)}</span>
          </Row>
          {paid > 0 && (
            <label className="flex items-center gap-3 bg-field px-pad py-2.5 text-[14px]">
              <Checkbox checked={updateCost} onCheckedChange={(v) => setUpdateCost(v === true)} />
              Tan narxni yangilash
            </label>
          )}
        </Seam>
      )}

      {verb === 'count' && (
        <div className="flex shrink-0 items-baseline justify-between bg-field px-pad py-2.5">
          <span className="text-[12px] font-semibold uppercase tracking-[0.09em] text-muted-foreground">
            Sanoq
          </span>
          <span className="text-[26px] font-semibold tabular-nums">{countedText}</span>
        </div>
      )}

      <div className="flex min-h-0 flex-1 flex-col justify-start gap-seam overflow-hidden">
        <Keypad onKey={onKey} className="w-full [&>*]:w-full" />

        <div className="min-h-0 flex-1 overflow-auto">
          <Seam className="content-start">
            <div className="bg-field-raised px-pad py-1.5 text-[12px] font-semibold uppercase tracking-[0.1em] text-muted-foreground">
              Tarix
            </div>
            {entries.length === 0 ? (
              <div className="bg-field px-pad py-2 text-[13px] text-muted-foreground">
                Hozircha yozuv yo'q
              </div>
            ) : (
              entries.slice(0, 4).map((entry) => (
                <Row key={entry.id} columns="1fr auto">
                  <span className="text-[13px] text-muted-foreground">
                    {formatDate(entry.occurredAt).slice(0, 5)}
                    {' · '}
                    {entry.kind === 'RESTOCK' ? (entry.undone ? 'Keldi (bekor qilingan)' : 'Keldi') : 'Sanoq'}
                  </span>
                  <span className="text-[13px] tabular-nums">{entryLine(entry)}</span>
                </Row>
              ))
            )}
          </Seam>
        </div>
      </div>
    </Panel>
  );
}
