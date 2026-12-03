import { describe, expect, it } from 'vitest';
import { waiterListScope } from './order-list-scope';

const NOW = new Date('2026-12-02T10:00:00.000Z');

describe("a waiter's own order list", () => {
  it('is the open orders when no status is asked for, as the old apps ask', () => {
    expect(waiterListScope(undefined, undefined, NOW)).toEqual({ kind: 'open', statuses: ['DRAFT', 'SENT'] });
  });

  it('ignores a date sent without a status: open orders have no day', () => {
    expect(waiterListScope(undefined, new Date('2026-11-01T00:00:00.000Z'), NOW))
      .toEqual({ kind: 'open', statuses: ['DRAFT', 'SENT'] });
  });

  it('narrows to one open status when that is asked for', () => {
    expect([waiterListScope('DRAFT', undefined, NOW), waiterListScope('SENT', undefined, NOW)]).toEqual([
      { kind: 'open', statuses: ['DRAFT'] },
      { kind: 'open', statuses: ['SENT'] },
    ]);
  });

  it('never returns finished orders unbounded: today when no date came', () => {
    expect([waiterListScope('CLOSED', undefined, NOW), waiterListScope('CANCELED', undefined, NOW)]).toEqual([
      { kind: 'day', status: 'CLOSED', at: NOW },
      { kind: 'day', status: 'CANCELED', at: NOW },
    ]);
  });

  it('bounds finished orders to the day that was asked for', () => {
    const day = new Date('2026-11-30T00:00:00.000Z');
    expect(waiterListScope('CLOSED', day, NOW)).toEqual({ kind: 'day', status: 'CLOSED', at: day });
  });
});
