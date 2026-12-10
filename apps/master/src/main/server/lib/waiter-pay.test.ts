import { Prisma } from '@prisma/client';
import { describe, expect, it } from 'vitest';

import { overlapsBeyond, payoutDay, waiterPayRows, type WaiterPayInput } from './waiter-pay';

const d = (value: number) => new Prisma.Decimal(value);
const map = <T>(entries: Array<[string, T]>) => new Map<string, T>(entries);

const sobir = { id: 'sobir', fullName: 'Sobir', isActive: false };
const doston = { id: 'doston', fullName: 'Doston', isActive: false };
const zafar = { id: 'zafar', fullName: 'Zafar', isActive: true };
const bekzod = { id: 'bekzod', fullName: 'Bekzod', isActive: true };
const aziz = { id: 'aziz', fullName: 'Aziz', isActive: true };
const waiters = [sobir, doston, zafar, bekzod, aziz];

const input: WaiterPayInput = {
  waiters,
  rangeEarned: map([['aziz', d(25000)], ['bekzod', d(20000)]]),
  rangePaid: map([['aziz', d(10000)]]),
  rangeOrders: map([['aziz', 2], ['bekzod', 1]]),
  earnedSince: map([['aziz', d(35000)], ['bekzod', d(20000)], ['doston', d(5000)]]),
  paidSince: map([['aziz', d(10000)]]),
};

const plain = (row: ReturnType<typeof waiterPayRows>['rows'][number]) => ({
  name: row.waiterName,
  orderCount: row.orderCount,
  earned: row.earned.toNumber(),
  paid: row.paid.toNumber(),
  owed: row.owed.toNumber(),
});

describe('waiterPayRows', () => {
  const result = waiterPayRows(input);
  const byName = Object.fromEntries(result.rows.map((r) => [r.waiterName, plain(r)]));

  it('gives a waiter the month earned and paid, and what is owed since the start', () => {
    expect(byName.Aziz).toEqual({ name: 'Aziz', orderCount: 2, earned: 25000, paid: 10000, owed: 25000 });
    expect(byName.Bekzod).toEqual({ name: 'Bekzod', orderCount: 1, earned: 20000, paid: 0, owed: 20000 });
  });

  it('leaves out an inactive waiter with nothing anywhere', () => {
    expect(byName.Sobir).toBeUndefined();
  });

  it('lists an inactive waiter who is still owed, with zeros for the month', () => {
    expect(byName.Doston).toEqual({ name: 'Doston', orderCount: 0, earned: 0, paid: 0, owed: 5000 });
  });

  it('lists an active waiter with nothing at all, with zeros', () => {
    expect(byName.Zafar).toEqual({ name: 'Zafar', orderCount: 0, earned: 0, paid: 0, owed: 0 });
  });

  it('orders by owed descending, then by name', () => {
    expect(result.rows.map((r) => r.waiterName)).toEqual(['Aziz', 'Bekzod', 'Doston', 'Zafar']);
  });

  it('totals the rows', () => {
    expect(result.totals.orderCount).toBe(3);
    expect(result.totals.earned.toNumber()).toBe(45000);
    expect(result.totals.paid.toNumber()).toBe(10000);
    expect(result.totals.owed.toNumber()).toBe(50000);
  });

  it('shows an avans beyond what was earned as a negative owed', () => {
    const r = waiterPayRows({
      ...input,
      waiters: [aziz],
      earnedSince: map([['aziz', d(10000)]]),
      paidSince: map([['aziz', d(15000)]]),
    });
    expect(r.rows[0]?.owed.toNumber()).toBe(-5000);
  });

  it('gives what is left of the range: earned minus paid, negative when more was given', () => {
    const due = Object.fromEntries(result.rows.map((r) => [r.waiterName, r.due.toNumber()]));
    expect(due).toEqual({ Aziz: 15000, Bekzod: 20000, Doston: 0, Zafar: 0 });
    expect(result.totals.due.toNumber()).toBe(35000);
    const over = waiterPayRows({ ...input, waiters: [aziz], rangePaid: map([['aziz', d(40000)]]) });
    expect(over.rows[0]?.due.toNumber()).toBe(-15000);
  });

  it('orders equal owed by name', () => {
    const r = waiterPayRows({ ...input, waiters: [bekzod, aziz], earnedSince: new Map(), paidSince: new Map(), rangeEarned: new Map(), rangePaid: new Map(), rangeOrders: new Map() });
    expect(r.rows.map((x) => x.waiterName)).toEqual(['Aziz', 'Bekzod']);
  });
});

describe('payoutDay', () => {
  it('is the last day of the period the payout pays for', () => {
    expect(payoutDay({ periodTo: '2026-10-04' }, '2026-10-05')).toBe('2026-10-04');
  });

  it('is the day it was paid when it names no period', () => {
    expect(payoutDay({ periodTo: null }, '2026-10-05')).toBe('2026-10-05');
  });
});

describe('overlapsBeyond', () => {
  const range = { from: '2026-10-05', to: '2026-10-11' };

  it('is true for a period that shares days with the range and ends after it', () => {
    expect(overlapsBeyond({ from: '2026-10-08', to: '2026-10-14' }, range)).toBe(true);
    expect(overlapsBeyond({ from: '2026-10-01', to: '2026-10-31' }, range)).toBe(true);
    expect(overlapsBeyond({ from: '2026-10-11', to: '2026-10-12' }, range)).toBe(true);
  });

  it('is false for a period that ends inside the range (the range counts it)', () => {
    expect(overlapsBeyond({ from: '2026-10-01', to: '2026-10-11' }, range)).toBe(false);
    expect(overlapsBeyond({ from: '2026-10-05', to: '2026-10-07' }, range)).toBe(false);
  });

  it('is false for a period wholly after the range, and for no period', () => {
    expect(overlapsBeyond({ from: '2026-10-12', to: '2026-10-18' }, range)).toBe(false);
    expect(overlapsBeyond(null, range)).toBe(false);
  });
});
