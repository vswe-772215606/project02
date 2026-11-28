/* eslint-disable @typescript-eslint/no-explicit-any */
// The remaining ranked issues that can be reproduced: 23, 25, 35, 37, 38.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, openOrder, sendOrder, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-09-28';
const D2 = '2026-09-29';

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('extras');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

const alertsDuring = async (fn: () => Promise<unknown>, needle: string) => {
  const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
  await fn();
  const hits = spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes(needle));
  spy.mockRestore();
  return hits.length;
};

describe('Large-expense alert (C46)', () => {
  it('control: a manual expense of 600 000 alerts the owner', async () => {
    setClock(at(`${D1}T09:30`)); // entered at its own moment: an expense is never dated later than now
    const count = await alertsDuring(
      () => w.admin.post('/api/expenses', { amount: 600000, reason: 'Ijara', occurredAt: at(`${D1}T09:30`).toISOString() }),
      'Katta chiqim',
    );
    expect(count).toBe(1);
  });

  it('[issue 23] a Keldi paid 600 000 from the till alerts the owner the same way', async () => {
    const count = await alertsDuring(
      () => w.admin.post(`/api/stock/${w.items.osh}/restock`, { qty: 30, paidUzs: 600000 }),
      'Katta chiqim',
    );
    expect(count, 'alerts sent for a 600 000 delivery payment').toBe(1);
  });
});

describe('Large-expense alert, Keldi without payment', () => {
  it('control: a Keldi without a payment alerts no one', async () => {
    const count = await alertsDuring(() => w.admin.post(`/api/stock/${w.items.osh}/restock`, { qty: 5 }), 'Katta chiqim');
    expect(count).toBe(0);
  });
});

describe('Billing edge cases', () => {
  it('[issue 36] a set shows its price, the sum of its dishes, and the bill charges the same', async () => {
    const combo = await w.admin.post('/api/menu/combos', {
      name: 'Tushlik',
      components: [{ menuItemId: w.items.osh, quantity: 1 }, { menuItemId: w.items.choy, quantity: 2 }],
    });
    const listed = (await w.admin.get('/api/menu/combos')).find((c: any) => c.id === combo.id);
    const id = await openOrder(w.w1, w.nextTable(), []);
    await w.w1.post(`/api/orders/${id}/combos`, { comboId: combo.id });
    const o = await w.w1.get(`/api/orders/${id}`);
    expect({ listed: listed?.price, billed: o.totalAmount }).toEqual({ listed: 55000, billed: 55000 });
  });

  it('[issue 35] after a price change, a repeat add of the same dish is billed at the new price', async () => {
    setClock(at(`${D1}T10:00`));
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.somsa, 1]]); // at 8 000
    await w.admin.patch(`/api/menu/items/${w.items.somsa}`, { price: 10000 });
    await w.w1.post(`/api/orders/${id}/items`, { menuItemId: w.items.somsa, quantity: 1 }); // at 10 000
    await sendOrder(w.w1, id);
    const o = await w.admin.get(`/api/orders/${id}`);
    await w.admin.patch(`/api/menu/items/${w.items.somsa}`, { price: 8000 });
    await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: o.totalAmount }] });
    expect(o.totalAmount, `lines: ${JSON.stringify(o.lines.map((l: any) => [l.nameSnapshot, l.quantity, l.price]))}`).toBe(18000);
  });

  it('[issue 38] the waiveServiceCharge field in a confirm body is ignored: a payment short of Xizmat haqi is refused (400) and the bill still closes with it charged and printed', async () => {
    const id = await openOrder(w.w1, w.nextTable(), [[w.items.osh, 1], [w.items.xizmat, 2]]); // 45 000 + 10 000
    await sendOrder(w.w1, id);
    const waived = await w.admin.call('POST', `/api/orders/${id}/confirm`, { waiveServiceCharge: true, payments: [{ method: 'CASH', amount: 45000 }] });
    const closed = await w.admin.post(`/api/orders/${id}/confirm`, { waiveServiceCharge: true, payments: [{ method: 'CASH', amount: 55000 }] });
    const bill = printer.billFor(id);
    const printed = bill.lines.reduce((s, l) => s + l.amount, 0);
    expect(
      { waived: waived.status, service: closed.serviceChargeSnapshot, total: closed.totalSnapshot, printed, umumiy: bill.umumiy },
      JSON.stringify(waived.body),
    ).toEqual({ waived: 400, service: 10000, total: 55000, printed: 55000, umumiy: 55000 });
  });
});

describe('Older data (before the 22.06.2026 fix)', () => {
  it('[issue 25] an old cross-day REVERSAL row on a later day counts 0: the ledger Chiqim, the row and the expense list totals agree', async () => {
    // D1: a 100 000 purchase. The old "delete purchase" flow later wrote its REVERSAL stamped D2.
    // That code path is gone (the API refuses to create such a row); the rows it wrote are still in older databases.
    setClock(at(`${D1}T12:00`));
    const original = await w.admin.post('/api/expenses', { amount: 100000, reason: 'Xarid', occurredAt: at(`${D1}T12:00`).toISOString() });
    setClock(at(`${D2}T10:00`));
    await w.relogin();
    await env.prisma.expense.update({ where: { id: original.id }, data: { status: 'REVERSED' } });
    const reversal = await env.prisma.expense.create({
      data: {
        categoryId: 'seed-cat-operational', amount: 100000, reason: 'REVERSAL: Xarid', occurredAt: at(`${D2}T10:00`),
        status: 'REVERSAL', reversedExpenseId: original.id, createdById: 'seed-admin',
      },
    });
    setClock(at(`${D2}T11:00`)); // entered at its own moment: never dated later than now
    await w.admin.post('/api/expenses', { amount: 30000, reason: 'Gaz', occurredAt: at(`${D2}T11:00`).toISOString() });
    const list = await w.admin.get(`/api/expenses?date=${D2}`);
    const daily = await w.admin.get(`/api/finance/daily?date=${D2}`);
    expect({
      ledgerChiqim: daily.money.chiqim.jami,
      reversalCounted: list.rowCounted[reversal.id],
      xarajatAgrees: daily.money.xarajat === list.totals.operating,
      rowsCounted: list.items.reduce((s: number, e: any) => s + n(list.rowCounted[e.id]), 0),
      listCashOut: n(list.totals.cashOut),
      listNaqd: n(list.totals.cashOutNaqd),
    }).toEqual({ ledgerChiqim: '30000', reversalCounted: '0', xarajatAgrees: true, rowsCounted: 30000, listCashOut: 30000, listNaqd: 30000 });
    // Hand-pinned Xarajat (the agreement above compares one function with itself): the P&L figure is the day's
    // expense rows net of reversals, and the old cross-day REVERSAL row is not an avans, so it is netted in full:
    // Gaz 30 000 - REVERSAL 100 000 = -70 000. With Sotuv 0, Foyda = 0 - (-70 000) = 70 000.
    expect({ xarajat: daily.money.xarajat, sotuv: daily.money.sotuv, foyda: daily.money.foyda })
      .toEqual({ xarajat: '-70000', sotuv: '0', foyda: '70000' });
  });
});

describe('Telegram message length', () => {
  it("[issue 37] /omborxona sends 80 counted dishes in parts, each within Telegram's 4 096 characters", async () => {
    const cat = (await w.admin.get('/api/menu/categories'))[0].id;
    for (let i = 1; i <= 78; i += 1) {
      await w.admin.post('/api/menu/items', { categoryId: cat, name: `Mol go'shtli taom ${i}`, price: 30000, mode: 'COUNTED', costPrice: 12000, initialCount: 20 });
      await new Promise((r) => setTimeout(r, 40)); // human pace; machine-speed bursts are 13-contention's subject
    }
    const { stockService } = await import('../src/main/server/services/stock.service');
    const items = await stockService.listCounted();
    const messages: string[] = env.svc.telegram.formatStockMessage(items as any);
    const all = messages.join('\n');
    const missing = items.filter((i) => all.split(`<b>${i.name}</b>`).length !== 2).map((i) => i.name);
    expect({
      fits: messages.every((m) => m.length <= 4096),
      parts: messages.length > 1,
      missing,
    }, `${items.length} counted dishes → ${messages.map((m) => m.length).join(' + ')} characters`).toEqual({ fits: true, parts: true, missing: [] });
  });
});
