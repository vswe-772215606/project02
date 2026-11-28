import type { ChipTone } from '@/components/blocks';
import { formatDate, formatMoney } from '@/lib/format';

/**
 * How Qarzlar reads a debt (money rules D14, D24). One place for the words, so
 * the list, the panel, the filter and Hisobot say the same thing: a written-off
 * debt is "Hisobdan chiqarildi" — never "Yo'qotilgan", never "To'landi".
 */
export type DebtStatus = 'OPEN' | 'PARTIAL' | 'PAID' | 'WRITTEN_OFF';

type DebtLike = { status: DebtStatus; remainingAmount: string };

export const DEBT_STATUS_FILTERS: Array<{ value: '' | DebtStatus; label: string }> = [
  { value: '', label: 'Barchasi' },
  { value: 'OPEN', label: 'Ochiq' },
  { value: 'PARTIAL', label: 'Qisman' },
  { value: 'PAID', label: 'Yopilgan' },
  { value: 'WRITTEN_OFF', label: 'Hisobdan chiqarilgan' },
];

export function debtStatusChip(debt: { status: DebtStatus; writtenOffAt: string | null }): {
  tone: ChipTone;
  label: string;
  note?: string;
} {
  switch (debt.status) {
    case 'WRITTEN_OFF':
      return { tone: 'owed', label: 'Hisobdan chiqarildi' };
    case 'PAID':
      return debt.writtenOffAt
        ? { tone: 'settled', label: 'Yopilgan', note: 'Hisobdan chiqarilgan edi' }
        : { tone: 'settled', label: 'Yopilgan' };
    case 'PARTIAL':
      return { tone: 'live', label: 'Qisman' };
    default:
      return { tone: 'owed', label: 'Ochiq' };
  }
}

/** A debt is written off once, and only while something is still owed. */
export function canWriteOff(debt: DebtLike): boolean {
  return (debt.status === 'OPEN' || debt.status === 'PARTIAL') && Number(debt.remainingAmount) > 0;
}

/** Everything not paid in full still takes payment, a written-off debt included (D24). */
export function canRepay(debt: DebtLike): boolean {
  return debt.status !== 'PAID' && Number(debt.remainingAmount) > 0;
}

export function writeOffReasonError(reason: string): string | null {
  return reason.trim().length < 3 ? 'Sababini kamida 3 ta harf bilan yozing' : null;
}

/** "Hisobdan chiqarildi: 10.10.2026 · 100 000 so'm · Admin" */
export function writtenOffLine(debt: {
  writtenOffAt: string;
  writtenOffAmount: string | null;
  writtenOffByName: string | null;
}): string {
  const parts = [formatDate(debt.writtenOffAt)];
  if (debt.writtenOffAmount !== null) parts.push(`${formatMoney(debt.writtenOffAmount)} so'm`);
  if (debt.writtenOffByName) parts.push(debt.writtenOffByName);
  return `Hisobdan chiqarildi: ${parts.join(' · ')}`;
}

/** `zarar hozir: 60 000 so'm`: the loss as it stands, under a written-off debt's figure; null when the server sent none. */
export function lossNowLine(lossNow: string | undefined): string | null {
  return lossNow === undefined ? null : `zarar hozir: ${formatMoney(lossNow)} so'm`;
}

/** `hisobdan chiqarilgan: 100 000 so'm`: what the write-off held, under Kunlik moliya's Xarajat row (whose amount is the loss now). */
export function writtenOffSubLine(writtenOffAmount: string | undefined): string | null {
  return writtenOffAmount === undefined ? null : `hisobdan chiqarilgan: ${formatMoney(writtenOffAmount)} so'm`;
}

/** The toast after a write-off: the amount the server actually wrote off, which may differ from the one shown when a repayment landed meanwhile. */
export function writeOffToast(writtenOffAmount: string | null): string {
  return writtenOffAmount === null ? 'Qarz hisobdan chiqarildi' : `Qarz hisobdan chiqarildi: ${formatMoney(writtenOffAmount)} so'm`;
}

/**
 * The sub-lines under a written-off debt's badge on Hisobot, all labelled: what the write-off took off (the figure
 * Qarzlar shows), what is still unpaid at the day's end when that differs, and the loss now on the write-off day.
 * Everything is read from the day's debt row; none of it is computed here.
 */
export function debtLedgerSubLines(row: {
  status: DebtStatus;
  writtenOffAmount: string;
  writtenOffAtWriteOff?: string;
  lossNow?: string;
}): string[] {
  if (row.status !== 'WRITTEN_OFF') return [];
  const lines = [`hisobdan chiqarilgan: ${formatMoney(row.writtenOffAtWriteOff ?? row.writtenOffAmount)} so'm`];
  // `kun oxirida` is the day-end figure; on the write-off day, when the loss now is the same figure, `zarar hozir` says it.
  const sameAsLoss = row.lossNow !== undefined && Number(row.lossNow) === Number(row.writtenOffAmount);
  if (row.writtenOffAtWriteOff !== undefined && !sameAsLoss) lines.push(`kun oxirida: ${formatMoney(row.writtenOffAmount)} so'm`);
  const loss = lossNowLine(row.lossNow);
  if (loss) lines.push(loss);
  return lines;
}
