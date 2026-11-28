import { describe, expect, it } from 'vitest';
import { STALE_DRAFT_REASON, staleDraftCutoff } from './stale-draft';

describe('stale drafts', () => {
  it('names the 12 hours in the reason the cleanup writes', () => {
    expect(STALE_DRAFT_REASON).toBe('Avtomatik bekor qilindi: 12 soat yuborilmadi');
  });

  it('cuts off drafts created more than 12 hours before now', () => {
    expect(staleDraftCutoff(new Date('2026-10-02T12:00:00.000Z')).toISOString()).toBe('2026-10-02T00:00:00.000Z');
  });
});
