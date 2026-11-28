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

/** The toast after a write-off: the amount the server actually wrote off, which may differ from the one shown when a repayment landed meanwhile. */
export function writeOffToast(writtenOffAmount: string | null): string {
  return writtenOffAmount === null ? 'Qarz hisobdan chiqarildi' : `Qarz hisobdan chiqarildi: ${formatMoney(writtenOffAmount)} so'm`;
}
