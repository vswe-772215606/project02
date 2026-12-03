import { describe, expect, it } from 'vitest';
import { hasAutoCancelPrefix, isAutoCanceled, isEmptyDraftCancel, STALE_DRAFT_REASON, staleDraftCutoff } from './stale-draft';

describe('stale drafts', () => {
  it('names the 12 hours in the reason the cleanup writes', () => {
    expect(STALE_DRAFT_REASON).toBe('Avtomatik bekor qilindi: 12 soat yuborilmadi');
  });

  it('cuts off drafts created more than 12 hours before now', () => {
    expect(staleDraftCutoff(new Date('2026-10-02T12:00:00.000Z')).toISOString()).toBe('2026-10-02T00:00:00.000Z');
  });

  it('knows a cancel the cleanup made, whatever its hours said', () => {
    expect([STALE_DRAFT_REASON, 'Avtomatik bekor qilindi: 24 soat yuborilmadi'].map(isAutoCanceled)).toEqual([true, true]);
  });
  it('does not mistake a person\'s cancel, or none, for it', () => {
    expect(['Mehmon ketdi', '', null, undefined].map(isAutoCanceled)).toEqual([false, false, false, false]);
  });

  it('reads the prefix in any letter case, which is how the SQL filter reads it', () => {
    expect([
      'avtomatik bekor qilindi: x',
      'AVTOMATIK BEKOR QILINDI',
      'Avtomatik Bekor Qilindi: 12 soat',
    ].map(isAutoCanceled)).toEqual([true, true, true]);
  });

  it('does not trim for isAutoCanceled, but hasAutoCancelPrefix is the raw check the caller trims for', () => {
    expect([hasAutoCancelPrefix('Avtomatik bekor qilindi'), hasAutoCancelPrefix('  Avtomatik bekor qilindi')]).toEqual([true, false]);
  });

  it("knows the waiter apps' empty-draft cancel, however the apostrophe was typed", () => {
    expect([
      "Bo'sh qoralama",
      "Bo'sh qoralama avtomatik bekor qilindi",
      'Bo’sh qoralama',
      "  bo'sh qoralama ",
    ].map(isEmptyDraftCancel)).toEqual([true, true, true, true]);
  });

  it("does not take a person's reason for the apps' empty-draft cancel", () => {
    expect(['Mehmon ketdi', '', "Qoralama bo'sh edi", STALE_DRAFT_REASON].map(isEmptyDraftCancel))
      .toEqual([false, false, false, false]);
  });
});
