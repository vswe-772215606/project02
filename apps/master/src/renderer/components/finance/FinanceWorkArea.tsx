import { useMemo } from 'react';

import { Chip, Field, FieldLabel, MoneyField, Row, RowHeader, RowMoney, RowSub, Seam, type ChipTone } from '@/components/blocks';
import { formatDateTime, formatMoney, formatQuantity } from '@/lib/format';
import { MEAL_TABLE_HEAD, chegirmaRow, financeTiles, xarajatSection, xizmatRow } from '@/lib/day-money-view';
import type { FinanceDaily } from '@/api/finance';
import { WaiterPayoutLines } from './WaiterPayoutLines';

type MealRowDisplay =
  | { type: 'category'; data: FinanceDaily['mealSalesByCategory'][number] }
  | { type: 'item'; data: FinanceDaily['mealSales'][number] };

const MEAL_COLUMNS = '1fr 56px 112px 112px 112px';
const PURCHASE_COLUMNS = '120px 1fr 120px 130px';
const EXPENSE_COLUMNS = '1fr 170px 130px';
const DEBT_COLUMNS = '1fr 140px';

const CANCELLED_CHIP: { tone: ChipTone; label: string } = { tone: 'inert', label: 'Bekor qilingan' };
const REPAY_CHIP: Record<FinanceDaily['operatingExpenses'][number]['repayStatus'], { tone: ChipTone; label: string } | null> = {
  NOT_REPAYABLE: null,
  PENDING: { tone: 'live', label: 'Kutilmoqda' },
  PARTIAL: { tone: 'live', label: 'Qisman' },
  RETURNED: { tone: 'settled', label: 'Qaytarildi' },
  WRITTEN_OFF: { tone: 'owed', label: "Yo'qotildi" },
};

function SectionHead({ title }: { title: string }) {
  return (
    <Field tone="raised" className="py-2">
      <FieldLabel>{title}</FieldLabel>
    </Field>
  );
}

/**
 * The work area: today's sales, purchases, expenses and debt movement.
 *
 * It leads with the day's four words, read from `money`: Sotuv, Tan narx,
 * Xarajat and Foyda (Sotuv - Tan narx - Xarajat). ADMIN sees Foyda at every
 * grain (money rules D18). The dish table is food only (D17): Xizmat haqi is
 * its own row under `Jami`, from `serviceLine`. Nothing is added up here.
 */
export function FinanceWorkArea({ data, isLoading }: { data: FinanceDaily | undefined; isLoading: boolean }) {
  const mealRows = useMemo<MealRowDisplay[]>(() => {
    if (!data) return [];
    const itemsByCategory = new Map<string, FinanceDaily['mealSales']>();
    for (const item of data.mealSales) {
      const list = itemsByCategory.get(item.categoryId) ?? [];
      list.push(item);
      itemsByCategory.set(item.categoryId, list);
    }
    const out: MealRowDisplay[] = [];
    for (const category of data.mealSalesByCategory) {
      out.push({ type: 'category', data: category });
      for (const item of itemsByCategory.get(category.categoryId) ?? []) {
        out.push({ type: 'item', data: item });
      }
    }
    return out;
  }, [data]);

  if (!data) {
    return (
      <div className="flex flex-1 items-center justify-center bg-field px-pad py-16 text-center text-[14px] text-muted-foreground">
        {isLoading ? 'Yuklanmoqda…' : "Ma'lumot yo'q"}
      </div>
    );
  }

  const tiles = financeTiles(data.money, data.mealSalesTotal.qty);
  const xarajat = xarajatSection(data);
  const chegirma = chegirmaRow(data.sales.discounts);
  const xizmat = xizmatRow(data.serviceLine);

  return (
    <Seam className="content-start">
      <Seam className="shrink-0">
        {[tiles.slice(0, 2), tiles.slice(2)].map((pair) => (
          <Seam key={pair[0]!.label} direction="row" columns="1fr 1fr">
            {pair.map((t) => (
              <MoneyField key={t.label} label={t.label} value={t.value} note={t.note} />
            ))}
          </Seam>
        ))}
      </Seam>

      {/* ─── Sotilgan ovqatlar ─────────────────────────────────────── */}
      <SectionHead title="Sotilgan ovqatlar" />
      <RowHeader columns={MEAL_COLUMNS}>
        {MEAL_TABLE_HEAD.map((label, i) => (
          <span key={label} className={i === 0 ? undefined : 'text-right'}>
            {label}
          </span>
        ))}
      </RowHeader>
      {mealRows.length === 0 ? (
        <div className="bg-field px-pad py-3 text-[13px] text-muted-foreground">Bugun sotuv yo&apos;q</div>
      ) : (
        mealRows.map((row) =>
          row.type === 'category' ? (
            <Row key={`cat-${row.data.categoryId}`} columns={MEAL_COLUMNS} className="bg-field-raised">
              <span className="text-[12px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                {row.data.categoryName}
              </span>
              <span className="text-right text-[13px] font-semibold tabular-nums">{row.data.qty}</span>
              <RowMoney>{formatMoney(row.data.revenue)}</RowMoney>
              <RowMoney>{formatMoney(row.data.cogs)}</RowMoney>
              <RowMoney>{formatMoney(row.data.profit)}</RowMoney>
            </Row>
          ) : (
            <Row key={row.data.menuItemId} columns={MEAL_COLUMNS}>
              <span className="min-w-0 truncate pl-4">{row.data.menuItemName}</span>
              <span className="text-right text-[13px] tabular-nums">{row.data.qty}</span>
              <RowMoney>{formatMoney(row.data.revenue)}</RowMoney>
              <RowMoney className="text-muted-foreground">{formatMoney(row.data.cogs)}</RowMoney>
              <RowMoney>{formatMoney(row.data.profit)}</RowMoney>
            </Row>
          ),
        )
      )}
      {data.mealSalesTotal.qty > 0 ? (
        <Row columns={MEAL_COLUMNS}>
          <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Jami</span>
          <span className="text-right text-[13px] font-semibold tabular-nums">{data.mealSalesTotal.qty}</span>
          <RowMoney>{formatMoney(data.mealSalesTotal.revenue)}</RowMoney>
          <RowMoney>{formatMoney(data.mealSalesTotal.cogs)}</RowMoney>
          <RowMoney>{formatMoney(data.mealSalesTotal.profit)}</RowMoney>
        </Row>
      ) : null}
      {chegirma ? (
        <Row columns={MEAL_COLUMNS}>
          <span className="min-w-0 truncate">
            {chegirma.label}
            <RowSub>{chegirma.sub}</RowSub>
          </span>
          <span />
          <RowMoney className="text-owed">{chegirma.value}</RowMoney>
          <span />
          <span />
        </Row>
      ) : null}
      {xizmat ? (
        <Row inert columns={MEAL_COLUMNS} className="mt-1">
          <span className="min-w-0 truncate">
            {xizmat.label}
            <RowSub>{xizmat.sub}</RowSub>
          </span>
          <span />
          <RowMoney>{xizmat.value}</RowMoney>
          <span />
          <span />
        </Row>
      ) : null}

      {/* ─── Xaridlar ──────────────────────────────────────────────── */}
      {data.ingredientPurchases.length > 0 ? (
        <>
          <SectionHead title="Mahsulot xaridi" />
          <RowHeader columns={PURCHASE_COLUMNS}>
            <span>Vaqti</span>
            <span>Mahsulot</span>
            <span className="text-right">Miqdor</span>
            <span className="text-right">Summa</span>
          </RowHeader>
          {data.ingredientPurchases.map((purchase) => (
            <Row key={purchase.id} columns={PURCHASE_COLUMNS}>
              <span className="text-[13px] text-muted-foreground">{formatDateTime(purchase.occurredAt)}</span>
              <span className="min-w-0 truncate">
                {purchase.ingredientName}
                {purchase.supplierNote ? <RowSub>{purchase.supplierNote}</RowSub> : null}
              </span>
              <span className="text-right text-[13px] tabular-nums">
                {formatQuantity(purchase.quantityBuyUnit, purchase.buyUnit)}
              </span>
              <RowMoney>{formatMoney(purchase.totalCostUzs)}</RowMoney>
            </Row>
          ))}
          <Row columns={PURCHASE_COLUMNS}>
            <span className="col-span-3 text-[13px] font-semibold uppercase tracking-[0.06em]">
              Jami mahsulot xaridi ({data.ingredientPurchasesTotal.count} ta)
            </span>
            <RowMoney>{formatMoney(data.ingredientPurchasesTotal.amount)}</RowMoney>
          </Row>
        </>
      ) : null}

      {/* ─── Xarajat ───────────────────────────────────────────────── */}
      {xarajat.rows.length > 0 || xarajat.writeOffRows.length > 0 ? (
        <>
          <SectionHead title="Xarajat" />
          <RowHeader columns={EXPENSE_COLUMNS}>
            <span>Sabab</span>
            <span>Holat</span>
            <span className="text-right">Summa</span>
          </RowHeader>
          {xarajat.rows.map((expense) => (
            <Row key={expense.id} columns={EXPENSE_COLUMNS}>
              <span className="min-w-0 truncate">
                <span className={expense.cancelled ? 'line-through' : undefined}>{expense.reason}</span>
                <RowSub>
                  {formatDateTime(expense.occurredAt)} · {expense.categoryName}
                </RowSub>
              </span>
              <span className="flex items-center gap-1.5">
                {expense.paymentMethod === 'CARD' ? <Chip tone="inert">Karta</Chip> : null}
                {expense.cancelled ? <Chip tone="inert">Bekor qilingan</Chip> : null}
              </span>
              <RowMoney className={Number(expense.amount) < 0 ? 'text-owed' : undefined}>
                {formatMoney(expense.amount)}
              </RowMoney>
            </Row>
          ))}
          {xarajat.writeOffRows.map((w) => (
            <Row key={w.key} columns={EXPENSE_COLUMNS}>
              <span className="min-w-0 truncate">
                {w.label}
                <RowSub>{w.name}</RowSub>
              </span>
              <span />
              <RowMoney>{formatMoney(w.amount)}</RowMoney>
            </Row>
          ))}
          <Row columns={EXPENSE_COLUMNS}>
            <span className="col-span-2 text-[13px] font-semibold uppercase tracking-[0.06em]">
              Xarajat ({xarajat.count} ta)
            </span>
            <RowMoney>{formatMoney(xarajat.total)}</RowMoney>
          </Row>
        </>
      ) : null}

      {/* ─── Avans ─────────────────────────────────────────────────── */}
      {xarajat.avansRows.length > 0 ? (
        <>
          <SectionHead title="Avans (Chiqim, Xarajat emas)" />
          <RowHeader columns={EXPENSE_COLUMNS}>
            <span>Sabab</span>
            <span>Holat</span>
            <span className="text-right">Summa</span>
          </RowHeader>
          {xarajat.avansRows.map((a) => {
            const chip = a.status === 'CANCELLED' ? CANCELLED_CHIP : REPAY_CHIP[a.status];
            return (
              <Row key={a.id} columns={EXPENSE_COLUMNS}>
                <span className="min-w-0 truncate">
                  <span className={a.status === 'CANCELLED' ? 'line-through' : undefined}>{a.reason}</span>
                  <RowSub>
                    {formatDateTime(a.occurredAt)} · {a.categoryName}
                  </RowSub>
                </span>
                <span className="flex items-center gap-1.5">
                  {a.paymentMethod === 'CARD' ? <Chip tone="inert">Karta</Chip> : null}
                  {chip ? <Chip tone={chip.tone}>{chip.label}</Chip> : null}
                </span>
                <RowMoney>{formatMoney(a.amount)}</RowMoney>
              </Row>
            );
          })}
          <Row columns={EXPENSE_COLUMNS}>
            <span className="col-span-2 text-[13px] font-semibold uppercase tracking-[0.06em]">
              Avans jami ({xarajat.avansRows.length} ta)
            </span>
            <RowMoney>{formatMoney(xarajat.avansTotal)}</RowMoney>
          </Row>
        </>
      ) : null}

      <WaiterPayoutLines ledger={data.ledger} />

      {/* ─── Nasiya (bugun) ────────────────────────────────────────── */}
      <SectionHead title="Nasiya (bugun)" />
      <Row columns={DEBT_COLUMNS}>
        <span>
          Bugun ochilgan
          <RowSub>{data.debtToday.openedCount} ta</RowSub>
        </span>
        <RowMoney className="text-owed">+{formatMoney(data.debtToday.openedAmount)}</RowMoney>
      </Row>
      <Row columns={DEBT_COLUMNS}>
        <span>
          Bugun olingan to&apos;lov
          <RowSub>{data.debtToday.collectedCount} ta</RowSub>
        </span>
        <RowMoney className="text-settled">{formatMoney(data.debtToday.collectedAmount)}</RowMoney>
      </Row>
      <Row columns={DEBT_COLUMNS}>
        <span className="text-[13px] font-semibold uppercase tracking-[0.06em]">Jami ochiq qoldiq</span>
        <RowMoney>{formatMoney(data.debtToday.lifetimeOutstanding)}</RowMoney>
      </Row>
    </Seam>
  );
}
