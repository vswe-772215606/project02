import { Chip, Row, RowHeader, RowMoney, RowSub, Seam, type ChipTone } from '@/components/blocks';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { formatDate, formatDateTime, formatMoney } from '@/lib/format';
import type { ExpenseItem, ExpenseRepayStatus } from '@/api/expenses';
import { expenseEmptyText } from '@/lib/chiqim-tile';

// Holat is wide enough for the longest chip on this page, "Bekor qilingan" (14 capitals, 12px).
const COLUMNS = '1fr 168px 130px';

const REPAY_CHIP: Record<ExpenseRepayStatus, { tone: ChipTone; label: string } | null> = {
  NOT_REPAYABLE: null,
  PENDING: { tone: 'live', label: 'Kutilmoqda' },
  PARTIAL: { tone: 'live', label: 'Qisman' },
  RETURNED: { tone: 'settled', label: 'Qaytarildi' },
  WRITTEN_OFF: { tone: 'owed', label: "Yo'qotildi" },
  CANCELLED: { tone: 'owed', label: 'Bekor qilingan' },
};

const STATUS_CHIP: Record<ExpenseItem['status'], { tone: ChipTone; label: string } | null> = {
  ACTIVE: null,
  REVERSED: { tone: 'owed', label: 'Bekor qilingan' },
  REVERSAL: { tone: 'inert', label: 'Qaytarilish' },
};

function statusChip(item: ExpenseItem) {
  if (item.repayable) return REPAY_CHIP[item.repayStatus];
  return STATUS_CHIP[item.status];
}

/**
 * The expense list.
 *
 * Selecting a row is the only way in now — its actions used to be 28px
 * buttons crowded into this same row; they live in the panel instead, where
 * `Avans qaytdi` and `Yo'qotish` get room and the 16px moat.
 */
export function ExpenseList({
  items,
  search,
  onSearchChange,
  openRepayableOnly,
  onOpenRepayableOnlyChange,
  selectedId,
  onSelect,
  isLoading,
  payoutCount = 0,
  day,
}: {
  items: ExpenseItem[];
  search: string;
  onSearchChange: (value: string) => void;
  openRepayableOnly: boolean;
  onOpenRepayableOnlyChange: (value: boolean) => void;
  selectedId: string | null;
  onSelect: (item: ExpenseItem) => void;
  isLoading: boolean;
  /** The day's payout rows listed below; with any, an empty expense list is not "no Chiqim". */
  payoutCount?: number;
  /** The day on screen, so an empty list does not say "Bugungi" over another day. */
  day?: string;
}) {
  const emptyText = expenseEmptyText({ isLoading, searching: search.trim() !== '' || openRepayableOnly, payoutCount, day });
  return (
    <Seam className="content-start">
      <Seam direction="row" columns="1fr auto" className="shrink-0">
        <Input
          value={search}
          onChange={(e) => onSearchChange(e.target.value)}
          placeholder="Sabab yoki izoh bo'yicha qidirish"
          aria-label="Qidirish"
        />
        <label className="flex h-control items-center gap-2.5 whitespace-nowrap bg-field px-pad text-[13px] font-medium">
          <Checkbox
            checked={openRepayableOnly}
            onCheckedChange={(v) => onOpenRepayableOnlyChange(v === true)}
          />
          Faqat ochiq qaytariladiganlar
        </label>
      </Seam>

      <RowHeader columns={COLUMNS}>
        <span>Sabab</span>
        <span>Holat</span>
        <span className="text-right">Summa</span>
      </RowHeader>

      {items.length === 0 ? (
        emptyText ? <div className="bg-field px-pad py-3 text-[13px] text-muted-foreground">{emptyText}</div> : null
      ) : (
        items.map((item) => {
          const chip = statusChip(item);
          return (
            <Row key={item.id} columns={COLUMNS} selected={item.id === selectedId} onClick={() => onSelect(item)}>
              <span className="min-w-0 truncate">
                <span className={item.status === 'REVERSED' ? 'line-through text-muted-foreground' : undefined}>
                  {item.reason}
                </span>
                {item.purchaseId ? <Chip tone="inert" className="ml-2">Xarid</Chip> : null}
                {item.paymentMethod === 'CARD' ? <Chip tone="inert" className="ml-2">Karta</Chip> : null}
                <RowSub>
                  {item.isCorrection
                    ? `Tuzatish · ${formatDate(item.createdAt)} da kiritildi · ${item.categoryName}`
                    : `${formatDateTime(item.occurredAt)} · ${item.categoryName}`}
                </RowSub>
              </span>
              <span>{chip ? <Chip tone={chip.tone} className="whitespace-nowrap">{chip.label}</Chip> : null}</span>
              <RowMoney className={item.status === 'REVERSAL' ? 'text-owed-ink' : undefined}>
                {item.status === 'REVERSAL' ? '-' : ''}
                {formatMoney(item.amount)}
              </RowMoney>
            </Row>
          );
        })
      )}
    </Seam>
  );
}
