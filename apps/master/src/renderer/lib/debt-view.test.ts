import { describe, expect, it } from 'vitest';

import {
  DEBT_STATUS_FILTERS,
  canRepay,
  canWriteOff,
  debtStatusChip,
  debtLedgerSubLines,
  lossNowLine,
  writeOffReasonError,
  writeOffToast,
  writtenOffLine,
  writtenOffSubLine,
} from './debt-view';

const at = '2026-10-10T06:00:00.000Z';
/** formatMoney groups with a non-breaking space; the words are what is pinned. */
const plain = (text: string) => text.replace(/\u00a0/g, ' ');

describe('debtStatusChip', () => {
  it('a written-off debt reads Hisobdan chiqarildi', () => {
    expect(debtStatusChip({ status: 'WRITTEN_OFF', writtenOffAt: at })).toEqual({ tone: 'owed', label: 'Hisobdan chiqarildi' });
  });
  it('a debt paid in full after a write-off is Yopilgan and says it was written off', () => {
    expect(debtStatusChip({ status: 'PAID', writtenOffAt: at })).toEqual({
      tone: 'settled',
      label: 'Yopilgan',
      note: 'Hisobdan chiqarilgan edi',
    });
  });
  it('the ordinary statuses keep their words', () => {
    expect(debtStatusChip({ status: 'PARTIAL', writtenOffAt: null }).label).toBe('Qisman');
    expect(debtStatusChip({ status: 'OPEN', writtenOffAt: null }).label).toBe('Ochiq');
    expect(debtStatusChip({ status: 'PAID', writtenOffAt: null })).toEqual({ tone: 'settled', label: 'Yopilgan' });
  });
  it("no label anywhere is Yo'qotilgan or To'landi", () => {
    const labels = [
      ...(['OPEN', 'PARTIAL', 'PAID', 'WRITTEN_OFF'] as const).flatMap((status) =>
        [null, at].map((writtenOffAt) => {
          const chip = debtStatusChip({ status, writtenOffAt });
          return `${chip.label} ${chip.note ?? ''}`;
        }),
      ),
      ...DEBT_STATUS_FILTERS.map((f) => f.label),
    ].join('|');
    expect(labels).not.toMatch(/Yo'qotilgan|To'landi/);
  });
  it('the filter for written-off debts is Hisobdan chiqarilgan', () => {
    expect(DEBT_STATUS_FILTERS.find((f) => f.value === 'WRITTEN_OFF')?.label).toBe('Hisobdan chiqarilgan');
  });
});

describe('canWriteOff', () => {
  it.each([
    ['OPEN', '45000', true],
    ['PARTIAL', '40000', true],
    ['WRITTEN_OFF', '60000', false],
    ['PAID', '0', false],
  ] as const)('%s with %s left: %s', (status, remainingAmount, expected) => {
    expect(canWriteOff({ status, remainingAmount })).toBe(expected);
  });
});

describe('canRepay', () => {
  it.each([
    ['WRITTEN_OFF', '60000', true],
    ['PAID', '0', false],
    ['OPEN', '45000', true],
    ['PARTIAL', '40000', true],
  ] as const)('%s with %s left: %s', (status, remainingAmount, expected) => {
    expect(canRepay({ status, remainingAmount })).toBe(expected);
  });
});

describe('writeOffReasonError', () => {
  it('asks for at least 3 letters', () => {
    expect(writeOffReasonError('  ab ')).toBe('Sababini kamida 3 ta harf bilan yozing');
    expect(writeOffReasonError('')).toBe('Sababini kamida 3 ta harf bilan yozing');
  });
  it('accepts a real reason', () => {
    expect(writeOffReasonError('Shahardan ketgan')).toBeNull();
  });
});

describe('writtenOffLine', () => {
  it('names the day, the amount and who did it', () => {
    expect(plain(writtenOffLine({ writtenOffAt: '2026-10-10T06:00:00.000Z', writtenOffAmount: '100000', writtenOffByName: 'Admin' }))).toBe(
      "Hisobdan chiqarildi: 10.10.2026 · 100 000 so'm · Admin",
    );
  });
  it('leaves out an unknown actor', () => {
    expect(plain(writtenOffLine({ writtenOffAt: '2026-10-10T06:00:00.000Z', writtenOffAmount: '100000', writtenOffByName: null }))).toBe(
      "Hisobdan chiqarildi: 10.10.2026 · 100 000 so'm",
    );
  });
});

describe('writeOffToast', () => {
  it('names the amount the server wrote off', () => {
    expect(writeOffToast('60000').replace(/\u00a0/g, ' ')).toBe("Qarz hisobdan chiqarildi: 60 000 so'm");
  });
  it('falls back to the bare sentence when the response carries no amount', () => {
    expect(writeOffToast(null)).toBe('Qarz hisobdan chiqarildi');
  });
});

describe('lossNowLine and writtenOffSubLine', () => {
  it("say the loss as it stands and what was written off, only when the server sent the figure", () => {
    expect(plain(lossNowLine('60000') ?? '')).toBe("zarar hozir: 60 000 so'm");
    expect(plain(lossNowLine('0') ?? '')).toBe("zarar hozir: 0 so'm");
    expect(lossNowLine(undefined)).toBeNull();
    expect(plain(writtenOffSubLine('100000') ?? '')).toBe("hisobdan chiqarilgan: 100 000 so'm");
    expect(writtenOffSubLine(undefined)).toBeNull();
  });
});

describe('debtLedgerSubLines (Hisobot, under the Hisobdan chiqarildi badge)', () => {
  const row = (r: Partial<Parameters<typeof debtLedgerSubLines>[0]>) => debtLedgerSubLines({ status: 'WRITTEN_OFF', writtenOffAmount: '100000', ...r }).map(plain);

  it('written off, nothing paid: one labelled line, never a bare number', () => {
    expect(row({})).toEqual(["hisobdan chiqarilgan: 100 000 so'm"]);
  });
  it('written off day with a later payment: both figures and the loss now', () => {
    expect(row({ lossNow: '60000' })).toEqual(["hisobdan chiqarilgan: 100 000 so'm", "zarar hozir: 60 000 so'm"]);
  });
  it('the day 40 000 arrived: the write-off amount and the as-of-day figure, both labelled', () => {
    expect(row({ writtenOffAmount: '60000', writtenOffAtWriteOff: '100000' })).toEqual(["hisobdan chiqarilgan: 100 000 so'm", "kun oxirida: 60 000 so'm"]);
  });
  it('the day the rest was paid: kun oxirida 0', () => {
    expect(row({ writtenOffAmount: '0', writtenOffAtWriteOff: '100000' })).toEqual(["hisobdan chiqarilgan: 100 000 so'm", "kun oxirida: 0 so'm"]);
  });
  it('the write-off day, 40 000 paid the same day: zarar hozir, not also kun oxirida when they are equal', () => {
    expect(row({ writtenOffAmount: '60000', writtenOffAtWriteOff: '100000', lossNow: '60000' })).toEqual(["hisobdan chiqarilgan: 100 000 so'm", "zarar hozir: 60 000 so'm"]);
  });
  it('the write-off day, paid more later: kun oxirida and zarar hozir differ, so both show', () => {
    expect(row({ writtenOffAmount: '60000', writtenOffAtWriteOff: '100000', lossNow: '30000' })).toEqual([
      "hisobdan chiqarilgan: 100 000 so'm", "kun oxirida: 60 000 so'm", "zarar hozir: 30 000 so'm",
    ]);
  });
  it('a debt not written off has no lines', () => {
    expect(debtLedgerSubLines({ status: 'PARTIAL', writtenOffAmount: '0' })).toEqual([]);
  });
});
