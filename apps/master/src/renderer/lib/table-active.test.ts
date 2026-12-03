import { describe, expect, it } from 'vitest';
import { deactivateBlocked } from './table-active';

describe('deactivateBlocked', () => {
  it('blocks switching off an active table that has an open order', () => {
    expect(deactivateBlocked({ isActive: true, activeOrderId: 'ord-1' })).toBe(true);
  });

  it('allows switching off an active table with no open order', () => {
    expect(deactivateBlocked({ isActive: true, activeOrderId: null })).toBe(false);
    expect(deactivateBlocked({ isActive: true })).toBe(false);
    expect(deactivateBlocked({ isActive: true, activeOrderId: '' })).toBe(false);
  });

  it('never blocks switching an inactive table back on', () => {
    expect(deactivateBlocked({ isActive: false, activeOrderId: null })).toBe(false);
    expect(deactivateBlocked({ isActive: false, activeOrderId: 'ord-1' })).toBe(false);
  });
});
