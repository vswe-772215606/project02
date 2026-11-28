import { describe, expect, it } from 'vitest';
import { WAITER_PAY_SINCE_LABEL, WAITER_PAY_SINCE_NOTE, waiterPaySinceError } from './waiter-pay-since';

describe('waiterPaySinceError', () => {
  it('accepts a past day and today', () => {
    expect(waiterPaySinceError('2026-11-01', '2026-11-29')).toBeNull();
    expect(waiterPaySinceError('2026-11-29', '2026-11-29')).toBeNull();
  });
  it('refuses a future trading day', () => {
    expect(waiterPaySinceError('2026-11-30', '2026-11-29')).toBe("Boshlanish kuni kelajakda bo'lishi mumkin emas");
  });
  it('refuses an empty, malformed or impossible date', () => {
    for (const v of ['', '29.11.2026', '2026-13-01', '2026-02-30', 'kecha']) {
      expect(waiterPaySinceError(v, '2026-11-29')).toBe("Sana noto'g'ri");
    }
  });
  it('carries the exact label and note', () => {
    expect(WAITER_PAY_SINCE_LABEL).toBe('Ofitsiant haqi hisobi boshlanadigan kun');
    expect(WAITER_PAY_SINCE_NOTE).toBe(
      "Shu kundan boshlab ishlangan xizmat haqi va berilgan pul hisoblanadi. Oldingi kunlar to'langan deb olinadi.",
    );
  });
});
