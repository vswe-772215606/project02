/* eslint-disable @typescript-eslint/no-explicit-any */
// What profit is built from, as found wrong on the live till (2026-12-03):
// "Egasi oldi": cash the owner takes out of the drawer. It is Chiqim and never Xarajat.
// On the live till this money was typed as an ordinary expense ("... KASSA"), so profit lost it.
// Tan narx: 142 of 151 dishes had none; most still carry the figure typed in an earlier version.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { at, boot, buildWorld, capturePrints, n, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D = '2026-11-10';

const ledger = () => env.svc.reports.dailyLedger(D);
const words = (l: any) => ({
  chiqimNaqd: n(l.money.chiqim.naqd),
  chiqimJami: n(l.money.chiqim.jami),
  kassa: n(l.money.kassa),
  xarajat: n(l.money.xarajat),
  foyda: n(l.money.foyda),
});
const moved = (before: any, after: any) => {
  const a = words(after);
  const b = words(before);
  return Object.fromEntries(Object.keys(a).map((k) => [k, (a as any)[k] - (b as any)[k]]));
};

beforeAll(async () => {
  setClock(at(`${D}T09:00`));
  env = await boot('owner-draw');
  w = await buildWorld(env.base);
  // A day with a sale, a real expense and a food purchase, so every word has something in it.
  setClock(at(`${D}T10:00`));
  await sale(w, w.w1, [[w.items.choy, 50]], { payments: [{ method: 'CASH', amount: 250000 }] });
  await w.admin.post('/api/expenses', { amount: 40000, reason: 'Gaz', kind: 'OPERATING' });
  await w.admin.post('/api/expenses', { amount: 30000, reason: 'Choy bargi', kind: 'FOOD_PURCHASE' });
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Egasi oldi', () => {
  let drawId = '';

  it('leaves the drawer and does not touch Xarajat or Foyda', async () => {
    setClock(at(`${D}T11:00`));
    const before = await ledger();
    const row = await w.admin.post('/api/expenses', { amount: 100000, reason: 'Egasi kassadan oldi', kind: 'OWNER_DRAW' });
    drawId = row.id;
    const after = await ledger();
    expect({ kind: row.kind, category: row.categoryName, repayable: row.repayable })
      .toEqual({ kind: 'OWNER_DRAW', category: 'Egasi oldi', repayable: false });
    expect(moved(before, after)).toEqual({ chiqimNaqd: 100000, chiqimJami: 100000, kassa: -100000, xarajat: 0, foyda: 0 });
    expect(n(after.pnl.operatingExpense) - n(before.pnl.operatingExpense)).toBe(0);
    expect(n(after.cashflow.cashOut) - n(before.cashflow.cashOut)).toBe(100000);
  });

  it('typed as an ordinary expense instead, the same money is subtracted from Foyda (what the till did before)', async () => {
    const before = await ledger();
    const row = await w.admin.post('/api/expenses', { amount: 7000, reason: 'Abror kassa', kind: 'OPERATING' });
    expect(moved(before, await ledger())).toEqual({ chiqimNaqd: 7000, chiqimJami: 7000, kassa: -7000, xarajat: 7000, foyda: -7000 });
    await w.admin.post(`/api/expenses/${row.id}/reverse`, { note: 'Sinov' });
  });

  it('Kunlik moliya: its own row in the cash panel, the four parts add up to naqd Chiqim, and it is not listed under Xarajat', async () => {
    const d = await w.admin.get(`/api/finance/daily?date=${D}`);
    const parts = {
      mahsulotXaridi: n(d.outflow.cashOutNaqdIngredient),
      egasiOldi: n(d.outflow.cashOutNaqdOwner),
      boshqa: n(d.outflow.cashOutNaqdOther),
      ofitsiantlarga: n(d.ledger.outflow.waiterPayouts),
    };
    expect(parts).toEqual({ mahsulotXaridi: 30000, egasiOldi: 100000, boshqa: 40000, ofitsiantlarga: 0 });
    expect(parts.mahsulotXaridi + parts.egasiOldi + parts.boshqa + parts.ofitsiantlarga).toBe(n(d.money.chiqim.naqd));
    expect(d.operatingExpenses.map((e: any) => e.reason)).not.toContain('Egasi kassadan oldi');
    expect(n(d.money.xarajat)).toBe(40000);
  });

  it('the month and the period say the same: in Chiqim, not in Xarajat', async () => {
    const dayRow = (await w.owner.get(`/api/reports/monthly?month=${D.slice(0, 7)}`)).daily.find((r: any) => r.date === D);
    const period = await w.owner.get(`/api/reports/summary?from=${D}&to=${D}`);
    const day = await ledger();
    for (const money of [dayRow.money, period.money]) {
      expect({ chiqim: n(money.chiqim.jami), xarajat: n(money.xarajat), foyda: n(money.foyda) })
        .toEqual({ chiqim: 170000, xarajat: 40000, foyda: n(day.money.foyda) });
    }
  });

  it('is never an avans, and a kind that contradicts its category is refused', async () => {
    const count = () => env.prisma.expense.count();
    const before = await count();
    const avans = await w.admin.call('POST', '/api/expenses', { amount: 5000, reason: 'Egasi oldi', kind: 'OWNER_DRAW', repayable: true });
    const mixed = await w.admin.call('POST', '/api/expenses', { amount: 5000, reason: 'Egasi oldi', kind: 'OWNER_DRAW', categoryId: 'seed-cat-operational' });
    expect([avans.status, avans.body?.error?.message]).toEqual([400, "Egasi olgan pul qaytariladigan bo'lmaydi"]);
    expect([mixed.status, mixed.body?.error?.message]).toEqual([400, 'Chiqim turi va turkumi mos emas']);
    expect((await count()) - before).toBe(0);
  });

  it('is refused, not refiled as Xarajat, on a till whose database has no such category yet', async () => {
    await env.prisma.expenseCategory.update({ where: { id: 'seed-cat-owner-draw' }, data: { isActive: false } });
    try {
      const r = await w.admin.call('POST', '/api/expenses', { amount: 5000, reason: 'Egasi oldi', kind: 'OWNER_DRAW' });
      expect([r.status, r.body?.error?.message]).toEqual([400, 'Chiqim turi topilmadi yoki faol emas']);
    } finally {
      await env.prisma.expenseCategory.update({ where: { id: 'seed-cat-owner-draw' }, data: { isActive: true } });
    }
  });

  it('undone the same day, the cash is back in the drawer', async () => {
    setClock(at(`${D}T12:00`));
    const before = await ledger();
    await w.admin.post(`/api/expenses/${drawId}/reverse`, { note: "Noto'g'ri kiritildi" });
    expect(moved(before, await ledger())).toEqual({ chiqimNaqd: -100000, chiqimJami: -100000, kassa: 100000, xarajat: 0, foyda: 0 });
    expect(n((await w.admin.get(`/api/finance/daily?date=${D}`)).outflow.cashOutNaqdOwner)).toBe(0);
  });
});

describe('a dish without a tan narx is offered the one it carried before', () => {
  it('lists the earlier figure as the starting value, only when it is no higher than the price, and saves nothing by itself', async () => {
    const category = (await w.admin.get('/api/menu/categories'))[0].id as string;
    const make = (name: string, price: number, legacy: number | null) =>
      env.prisma.menuItem.create({ data: { categoryId: category, name, price, kind: 'FOOD', unitCostSnapshot: legacy } });
    const [joja, limon, yangi] = await Promise.all([
      make('Audit joja', 35000, 24000),
      make('Audit limon', 5000, 8000),
      make('Audit yangi', 12000, null),
    ]);
    const list = await w.admin.get('/api/stock/missing-cost');
    const offer = (id: string) => list.find((i: any) => i.id === id)?.previousCost;
    expect([offer(joja.id), offer(limon.id), offer(yangi.id)]).toEqual(['24000', null, null]);
    // Still on the to-do list: the offer is not a tan narx until somebody saves it.
    expect((await env.prisma.menuItem.findUnique({ where: { id: joja.id } }))?.costPrice).toBeNull();

    const saved = await w.admin.call('PATCH', `/api/menu/items/${joja.id}`, { costPrice: 24000 });
    const after = await w.admin.get('/api/stock/missing-cost');
    expect([saved.status, after.some((i: any) => i.id === joja.id)]).toEqual([200, false]);
  });

  it('is not shown to a waiter', async () => {
    expect((await w.w1.call('GET', '/api/stock/missing-cost')).status).toBe(403);
  });
});

