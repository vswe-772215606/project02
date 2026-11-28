import { describe, expect, it } from 'vitest';
import { auditLabel } from './audit-labels';

describe('auditLabel', () => {
  it("names today's count when a correction was of today", () => {
    expect(auditLabel('DAY_CORRECTED', { sameDay: true })).toBe('Bugungi sanoq tuzatildi');
  });
  it('keeps the past-day wording otherwise', () => {
    expect(auditLabel('DAY_CORRECTED', { tradingDay: '2026-09-30' })).toBe('O‘tgan kun tuzatildi');
    expect(auditLabel('DAY_CORRECTED', null)).toBe('O‘tgan kun tuzatildi');
  });
  it('is the plain label for any other action, and the action itself when unknown', () => {
    expect(auditLabel('EXPENSE_CREATED', { sameDay: true })).toBe('Chiqim qo‘shildi');
    expect(auditLabel('NOPE', null)).toBe('NOPE');
  });
});
