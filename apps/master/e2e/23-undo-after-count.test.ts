/* eslint-disable @typescript-eslint/no-explicit-any */
// An expense entered before today's count can be undone after it, as a correction (money rules D13).
// The list says which rows need the flag (`needsCorrection`) and which are corrections (`isCorrection`).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D0 = '2026-09-27';
const D1 = '2026-09-28';

const list = async (day: string) => (await w.admin.get(`/api/expenses?date=${day}`)) as { items: any[]; countedUntil: string | null };
const byReason = (l: { items: any[] }, reason: string) => l.items.filter((i) => i.reason === reason);
const flags = (i: any) => ({ needs: i.needsCorrection, corr: i.isCorrection });
let suv: string;

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('undo-after-count');
  w = await buildWorld(env.base);
  setClock(at(`${D1}T10:00`));
  suv = (await w.admin.post('/api/expenses', { amount: 10000, reason: 'Suv', paymentMethod: 'CASH' })).id;
  setClock(at(`${D1}T11:00`));
  await w.admin.post('/api/expenses', { amount: 5000, reason: 'Choy', paymentMethod: 'CASH' });
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Before any count', () => {
  it("no row needs a correction and the list has no count to report", async () => {
    const l = await list(D1);
    expect({ rows: l.items.map(flags), countedUntil: l.countedUntil })
      .toEqual({ rows: [{ needs: false, corr: false }, { needs: false, corr: false }], countedUntil: null });
  });
});

describe('After the count', () => {
  beforeAll(async () => {
    setClock(at(`${D1}T20:00`));
    await w.relogin();
    // Kutilgan 50 000 − 15 000 = 35 000.
    const r = await w.admin.call('POST', '/api/day-close', { opening: 50000, counted: 35000, carryOver: 0, expectedSeen: 35000 });
    expect(r.status).toBe(201);
    setClock(at(`${D1}T20:30`));
    await w.relogin();
    await w.admin.post('/api/expenses', { amount: 3000, reason: 'Non', paymentMethod: 'CASH' });
    await w.admin.post('/api/expenses', { amount: 4000, reason: 'Eski gaz', paymentMethod: 'CASH', occurredAt: at(`${D0}T12:00`).toISOString(), correction: true });
  });

  it('[D13] a pre-count row needs the flag, a post-count row does not; the list names the count', async () => {
    const l = await list(D1);
    expect({
      suv: flags(byReason(l, 'Suv')[0]), choy: flags(byReason(l, 'Choy')[0]), non: flags(byReason(l, 'Non')[0]),
      countedUntil: l.countedUntil,
    }).toEqual({
      suv: { needs: true, corr: false }, choy: { needs: true, corr: false }, non: { needs: false, corr: false },
      countedUntil: at(`${D1}T20:00`).toISOString(),
    });
  });

  it('[D13] a past-day row needs the flag and is a correction; that day was not counted inside, so no countedUntil', async () => {
    const l = await list(D0);
    expect({ row: flags(byReason(l, 'Eski gaz')[0]), countedUntil: l.countedUntil })
      .toEqual({ row: { needs: true, corr: true }, countedUntil: null });
  });

  it("[D13] undoing a pre-count row: refused without the flag; with it a correction that says Bugungi sanoq tuzatildi", async () => {
    const refused = await w.admin.call('POST', `/api/expenses/${suv}/reverse`, { note: 'Xato kiritildi' });
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
    let messages: string[];
    let done: { status: number };
    try {
      done = await w.admin.call('POST', `/api/expenses/${suv}/reverse`, { note: 'Xato kiritildi', correction: true });
      messages = spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes('tuzatildi'));
    } finally {
      spy.mockRestore();
    }
    expect({ refused: [refused.status, refused.body.error?.code], done: done.status }).toEqual({ refused: [409, 'PAST_DAY_NEEDS_CORRECTION'], done: 200 });
    expect(messages).toHaveLength(1);
    expect(messages[0]!.split('\n').slice(0, 2)).toEqual(['<b>Bugungi sanoq tuzatildi</b>', 'Kun: 28.09.2026']);
  });

  it('[D13] the undone row stays an ordinary entry; its REVERSAL row is a correction', async () => {
    const l = await list(D1);
    const original = l.items.find((i) => i.id === suv);
    const reversal = l.items.find((i) => i.status === 'REVERSAL' && i.reason === 'REVERSAL: Suv');
    expect({ original: [original.status, original.isCorrection], reversal: flags(reversal) })
      .toEqual({ original: ['REVERSED', false], reversal: { needs: true, corr: true } });
  });

  it('[D13] an entry of today dated before the count, written after it with the flag, is a correction in the list', async () => {
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
    let headers: string[];
    let r: any;
    try {
      r = await w.admin.call('POST', '/api/expenses', { amount: 7000, reason: 'Unutilgan', paymentMethod: 'CASH', occurredAt: at(`${D1}T14:00`).toISOString(), correction: true });
      headers = spy.mock.calls.map((c) => String(c[0]).split('\n')[0] ?? '').filter((t) => t.includes('tuzatildi'));
    } finally {
      spy.mockRestore();
    }
    const l = await list(D1);
    expect({ status: r.status, headers, row: flags(byReason(l, 'Unutilgan')[0]), day: byReason(l, 'Unutilgan')[0].tradingDay })
      .toEqual({ status: 201, headers: ['<b>Bugungi sanoq tuzatildi</b>'], row: { needs: true, corr: true }, day: D1 });
  });
});
