/* eslint-disable @typescript-eslint/no-explicit-any */
// A day split by a count: the correction reports the count that holds the money's moment (J2).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-09-28';
const D2 = '2026-09-29';
const closeOf = async (day: string) => (await w.admin.get(`/api/day-close/day/${day}`)).close;

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('correction-names-count');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('A correction of an entry made after the first count of its day', () => {
  it('[D13] reports the NEXT count\'s Kutilgan and Farq, and the first count does not move', async () => {
    setClock(at(`${D1}T23:10`));
    await w.relogin();
    expect((await w.admin.call('POST', '/api/day-close', { opening: 100000, counted: 100000, carryOver: 100000, expectedSeen: 100000 })).status).toBe(201);
    setClock(at(`${D1}T23:50`));
    await w.relogin();
    const x = (await w.admin.post('/api/expenses', { amount: 5000, reason: 'Kechki non', paymentMethod: 'CASH' })).id;
    setClock(at(`${D2}T20:00`));
    await w.relogin();
    // Window 23:10 → 20:00: opening 100 000 − 5 000 = 95 000.
    expect((await w.admin.call('POST', '/api/day-close', { counted: 95000, carryOver: 0, expectedSeen: 95000 })).status).toBe(201);
    const firstBefore = await closeOf(D1);

    setClock(at(`${D2}T20:30`));
    await w.relogin();
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
    let msgs: string[];
    let r: any;
    try {
      r = await w.admin.call('POST', `/api/expenses/${x}/reverse`, { note: 'Xato', correction: true });
      msgs = spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes("O'tgan kun tuzatildi"));
    } finally {
      spy.mockRestore();
    }
    expect(r.status).toBe(200);
    expect(msgs).toHaveLength(1);
    const lines = msgs[0]!.split('\n');
    expect(lines).toContain('Kun: 28.09.2026');
    expect(lines).toContain('Sanoq kuni: 29.09.2026');
    // The next count: Kutilgan 95 000 → 100 000, counted 95 000 → Farq 0 → −5 000.
    expect(lines).toContain("Kutilgan: 95 000 → 100 000 so'm");
    expect(lines).toContain("Farq: 0 → -5 000 so'm (Kam)");
    const firstAfter = await closeOf(D1);
    expect({ expected: n(firstAfter.expected), diff: n(firstAfter.diff) }).toEqual({ expected: n(firstBefore.expected), diff: n(firstBefore.diff) });
    expect(n((await closeOf(D2)).expected)).toBe(100000);
  });
});
