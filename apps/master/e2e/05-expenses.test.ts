/* eslint-disable @typescript-eslint/no-explicit-any */
// Chiqimlar, avans and Keldi payments across two days (F15–F20, C16–C25).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, capturePrints, itemState, n, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const D1 = '2026-09-28';
const D2 = '2026-09-29';

const ledger = (day: string) => env.svc.reports.dailyLedger(day);
const fmt = (v: number) => (v < 0 ? '-' : '') + String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ');
const messagesDuring = async (fn: () => Promise<unknown>) => {
  const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
  try {
    await fn();
    return spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes("O'tgan kun tuzatildi"));
  } finally {
    spy.mockRestore();
  }
};

beforeAll(async () => {
  setClock(at(`${D1}T09:00`));
  env = await boot('expenses');
  w = await buildWorld(env.base);
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Day 1', () => {
  it('[issue 3] tea bought at the bazaar, filed as Mahsulot xaridi, reaches profit once (D15)', async () => {
    // 20 cups of choy (tan narx 1 000) sold for 100 000; the tea itself bought for 20 000.
    setClock(at(`${D1}T10:00`));
    await sale(w, w.w1, [[w.items.choy, 20]], { payments: [{ method: 'CASH', amount: 100000 }] });
    // Keldi refuses an uncounted dish, so the tea goes through the expense form.
    const keldi = await w.admin.call('POST', `/api/stock/${w.items.choy}/restock`, { qty: 20, paidUzs: 20000 });
    expect(keldi.status, 'Keldi for an uncounted dish').toBeGreaterThanOrEqual(400);
    const before = await ledger(D1);
    const row = await w.admin.post('/api/expenses', { amount: 20000, reason: 'Choy bargi', kind: 'FOOD_PURCHASE' });
    const l = await ledger(D1);
    expect({
      category: row.categoryName,
      isFoodPurchase: row.isFoodPurchase,
      tradingDay: row.tradingDay,
      profit: n(l.pnl.profit),
      xarajat: n(l.pnl.operatingExpense) - n(before.pnl.operatingExpense),
      chiqim: n(l.cashflow.cashOut) - n(before.cashflow.cashOut),
    }).toEqual({ category: 'Mahsulot xaridi', isFoodPurchase: true, tradingDay: D1, profit: 80000, xarajat: 0, chiqim: 20000 });
  });

  it('[D15] a Mahsulot xaridi is never repayable', async () => {
    const before = await env.prisma.expense.count();
    const r = await w.admin.call('POST', '/api/expenses', { amount: 30000, reason: 'Guruch', kind: 'FOOD_PURCHASE', repayable: true });
    expect({ status: r.status, code: r.body?.error?.code, written: (await env.prisma.expense.count()) - before })
      .toEqual({ status: 400, code: 'VALIDATION', written: 0 });
  });

  it('control: a paid Keldi stays out of profit and is inside cash out', async () => {
    setClock(at(`${D1}T11:00`));
    const before = await ledger(D1);
    await w.admin.post(`/api/stock/${w.items.somsa}/restock`, { qty: 20, paidUzs: 80000 });
    const after = await ledger(D1);
    expect({
      operating: n(after.pnl.operatingExpense) - n(before.pnl.operatingExpense),
      cashOut: n(after.cashflow.cashOut) - n(before.cashflow.cashOut),
    }).toEqual({ operating: 0, cashOut: 80000 });
  });

  it('[D15] Kunlik moliya lists every Mahsulot xaridi of the day: Keldi payments and form entries, Naqd and Karta, an undo by the same-day rule', async () => {
    // Its own day (27 Sep; the server refuses an undo on a later day, so no cross-day reversal exists) so the figures of Day 1 stay as the tests below expect them.
    const DB = '2026-09-27';
    const INGREDIENTS = 'seed-cat-ingredients';
    const cat = (await w.admin.get('/api/menu/categories'))[0].id as string;
    setClock(at(`${DB}T09:00`));
    const dish = (await w.admin.post('/api/menu/items', { categoryId: cat, name: 'Bozor taomi', price: 10000, mode: 'COUNTED', costPrice: 1000, initialCount: 5 })).id as string;
    // Each entry is typed at its own moment: an expense is never dated later than now.
    const form = (reason: string, amount: number, day: string, time: string, extra: object = {}) => {
      setClock(at(`${day}T${time}`));
      return w.admin.post('/api/expenses', { amount, reason, categoryId: INGREDIENTS, occurredAt: at(`${day}T${time}`).toISOString(), ...extra });
    };

    setClock(at(`${DB}T10:00`));
    await form('Piyoz', 15000, DB, '10:00'); // a bazaar purchase typed in the form, naqd
    await form('Ziravor', 5000, DB, '10:05', { paymentMethod: 'CARD' });
    await w.admin.post(`/api/stock/${dish}/restock`, { qty: 4, paidUzs: 40000 }); // a Keldi payment, naqd
    const xato = await form('Xato', 7000, DB, '10:10');
    setClock(at(`${DB}T10:30`));
    await w.admin.post(`/api/expenses/${xato.id}/reverse`, { note: "Noto'g'ri kiritildi" }); // undone the same day

    const daily = await w.admin.get(`/api/finance/daily?date=${DB}`);
    const fp = daily.foodPurchases;
    const rows = fp.items.map((i: any) => `${i.reason}|${i.status}|${i.paymentMethod}|${i.amount}|${i.counted}`).sort();
    expect(rows).toEqual([
      'Keldi: Bozor taomi|ACTIVE|CASH|40000|40000',
      'Piyoz|ACTIVE|CASH|15000|15000',
      'REVERSAL: Xato|REVERSAL|CASH|7000|-7000',
      'Xato|REVERSED|CASH|7000|7000',
      'Ziravor|ACTIVE|CARD|5000|5000',
    ].sort());
    // 15 000 + 40 000 + 5 000 + (7 000 − 7 000) = 60 000: the rows add up to the total, naqd 55 000 is the drawer's row, karta 5 000
    expect({
      sum: fp.items.reduce((s: number, i: any) => s + n(i.counted), 0),
      total: n(fp.total), naqd: n(fp.naqd), karta: n(fp.karta),
      drawerRow: n(daily.outflow.cashOutNaqdIngredient),
    }).toEqual({ sum: 60000, total: 60000, naqd: 55000, karta: 5000, drawerRow: 55000 });
  });

  it('[issue 8] Telegram /xarajatlar "Xarajat" equals the expense counted in profit (as /bugun shows it)', async () => {
    const l = await ledger(D1);
    const msg: string = await env.svc.telegram.buildExpensesMessage(D1);
    const shown = Number((msg.match(/Xarajat: <b>([^<]+)<\/b>/)?.[1] ?? '').replace(/\D/g, ''));
    expect(shown, `/xarajatlar shows ${shown}; /bugun and the P&L use ${l.pnl.operatingExpense}`).toBe(n(l.pnl.operatingExpense));
  });

  it('[issue 19] undoing a Keldi payment also takes back the stock and the tan narx it set', async () => {
    setClock(at(`${D1}T12:00`));
    const before = await itemState(env, w.items.somsa);
    const entry = await w.admin.post(`/api/stock/${w.items.somsa}/restock`, { qty: 10, paidUzs: 60000, setCostFromPaid: true });
    await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const after = await itemState(env, w.items.somsa);
    expect(after, `before ${JSON.stringify(before)}, after undo ${JSON.stringify(after)}`).toEqual(before);
  });

  it('[issue 19] after a Sanoq, undoing an earlier Keldi payment leaves the counted stock alone', async () => {
    setClock(at(`${D1}T12:30`));
    const entry = await w.admin.post(`/api/stock/${w.items.osh}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true }); // 60, tan narx 30 000
    setClock(at(`${D1}T12:35`));
    await w.admin.post(`/api/stock/${w.items.osh}/count`, { countedQty: 55 });
    setClock(at(`${D1}T12:40`));
    await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const history = await w.admin.get(`/api/stock/${w.items.osh}/entries`);
    expect({ item: await itemState(env, w.items.osh), undone: history.find((e: any) => e.id === entry.id)?.undone })
      .toEqual({ item: { stock: 55, cost: 25000 }, undone: true });
  });

  it('[issue 19] undoing a Keldi keeps a tan narx typed by hand since', async () => {
    setClock(at(`${D1}T12:45`)); // after the Sanoq above, so this Keldi has none after it
    const entry = await w.admin.post(`/api/stock/${w.items.osh}/restock`, { qty: 4, paidUzs: 120000, setCostFromPaid: true }); // 59, tan narx 30 000
    await w.admin.patch(`/api/menu/items/${w.items.osh}`, { costPrice: '28000' });
    await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const after = await itemState(env, w.items.osh);
    await w.admin.patch(`/api/menu/items/${w.items.osh}`, { costPrice: '25000' }); // as the world expects
    expect(after).toEqual({ stock: 55, cost: 28000 });
  });

  it('[issue 19] undoing the Keldi that set the only tan narx puts back "none", and the dish keeps selling', async () => {
    setClock(at(`${D1}T13:00`));
    const cat = (await w.admin.get('/api/menu/categories'))[0].id as string;
    const dish = (await w.admin.post('/api/menu/items', { categoryId: cat, name: 'Eski taom', price: 10000, mode: 'COUNTED', costPrice: 1000, initialCount: 20 })).id as string;
    await env.prisma.menuItem.update({ where: { id: dish }, data: { costPrice: null } }); // an old dish that never had a tan narx
    const entry = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 50000, setCostFromPaid: true }); // 30, tan narx 5 000
    const during = await itemState(env, dish);
    await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const after = await itemState(env, dish);
    await sale(w, w.w1, [[dish, 1]], { payments: [{ method: 'CASH', amount: 10000 }] });
    // 20 + 10 = 30 with tan narx 50 000 ÷ 10 = 5 000; undone: 30 − 10 = 20 and no tan narx; one portion sold: 19
    expect({ during, after, afterSale: await itemState(env, dish) })
      .toEqual({ during: { stock: 30, cost: 5000 }, after: { stock: 20, cost: null }, afterSale: { stock: 19, cost: null } });
  });

  it('[issue 19] undoing a Keldi after some of its portions were sold takes back only what is left, never below 0', async () => {
    setClock(at(`${D1}T13:10`));
    const cat = (await w.admin.get('/api/menu/categories'))[0].id as string;
    const dish = (await w.admin.post('/api/menu/items', { categoryId: cat, name: 'Tez taom', price: 10000, mode: 'COUNTED', costPrice: 1000, initialCount: 5 })).id as string;
    const entry = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 20000 }); // 15
    await sale(w, w.w1, [[dish, 12]], { payments: [{ method: 'CASH', amount: 120000 }] }); // 3 left
    await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    // 5 + 10 − 12 = 3 on the shelf; 10 delivered, only 3 can come back off: 0, not 3 − 10 = −7
    expect(await itemState(env, dish)).toEqual({ stock: 0, cost: 1000 });
  });

  const newDish = async (name: string, initialCount: number, costPrice: number) => {
    const cat = (await w.admin.get('/api/menu/categories'))[0].id as string;
    return (await w.admin.post('/api/menu/items', { categoryId: cat, name, price: 10000, mode: 'COUNTED', costPrice, initialCount })).id as string;
  };

  it('[review] two undo requests at the same moment: the cash and the portions come back once', async () => {
    setClock(at(`${D1}T13:20`));
    const { expenseRepo } = await import('../src/main/server/repositories/expense.repo');
    const original = expenseRepo.findById.bind(expenseRepo);
    const dish = await newDish('Poyga taom', 20, 1000);
    const cashBefore = n((await ledger(D1)).cashflow.cashOut);
    const entry = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 60000, setCostFromPaid: true }); // 30, tan narx 6 000
    // Both requests read the expense (outside any transaction: one SQLite connection) before either writes.
    let readers = 0;
    let open!: () => void;
    const bothRead = new Promise<void>((resolve) => { open = resolve; });
    const spy = vi.spyOn(expenseRepo, 'findById').mockImplementation(async (id: string, tx?: any) => {
      const row = await original(id, tx);
      if (!tx && id === entry.expenseId && readers < 2) { readers += 1; if (readers === 2) open(); await bothRead; }
      return row;
    });
    let answers;
    try {
      const undo = () => w.admin.call('POST', `/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
      answers = await Promise.all([undo(), undo()]);
    } finally {
      spy.mockRestore();
    }
    const reversals = await env.prisma.expense.count({ where: { reversedExpenseId: entry.expenseId, status: 'REVERSAL' } });
    // 20 + 10 = 30; one undo takes 10 back: 20 (a second one would give 10). Cash out is back to where it was.
    expect({
      outcomes: answers.map((a) => (a.status < 300 ? 'ok' : `${a.status} ${a.body?.error?.code}`)).sort(),
      reversals,
      item: await itemState(env, dish),
      cashOutChange: n((await ledger(D1)).cashflow.cashOut) - cashBefore,
    }).toEqual({ outcomes: ['409 EXPENSE_ALREADY_REVERSED', 'ok'], reversals: 1, item: { stock: 20, cost: 1000 }, cashOutChange: 0 });
  });

  it('[review] undoing an older Keldi keeps the tan narx a later Keldi at the same price set', async () => {
    setClock(at(`${D1}T13:30`));
    const dish = await newDish('Ikki Keldi', 100, 25000);
    const a = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true });
    setClock(at(`${D1}T13:31`));
    const b = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true });
    const during = await itemState(env, dish);
    await w.admin.post(`/api/expenses/${a.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const afterA = await itemState(env, dish);
    await w.admin.post(`/api/expenses/${b.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const afterB = await itemState(env, dish);
    // 100 + 10 + 10 = 120; A: 300 000 ÷ 10 = 30 000 (before 25 000); B: 30 000 again (before 30 000).
    // Undo A: 10 portions back = 110; B set the cost last, so 30 000 stays (not A's 25 000).
    // Undo B: 100; B's cost equals what the dish has and nothing later set it: back to B's own before, 30 000.
    expect({ during, afterA, afterB }).toEqual({
      during: { stock: 120, cost: 30000 },
      afterA: { stock: 110, cost: 30000 },
      afterB: { stock: 100, cost: 30000 },
    });
  });

  it('[review] undoing B then A restores the tan narx A replaced (an undone later Keldi does not block it)', async () => {
    setClock(at(`${D1}T13:32`));
    const dish = await newDish('Qaytarilgan Keldi', 100, 25000);
    const a = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true });
    setClock(at(`${D1}T13:33`));
    const b = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true });
    const during = await itemState(env, dish);
    await w.admin.post(`/api/expenses/${b.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const afterB = await itemState(env, dish);
    await w.admin.post(`/api/expenses/${a.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const afterA = await itemState(env, dish);
    // Start: stock 100, cost 25 000. A: +10 = 110, cost 300 000 / 10 = 30 000 (A before 25 000).
    // B: +10 = 120, cost 30 000 (B before 30 000). Undo B: 110, cost back to B's before = 30 000.
    // Undo A: B is undone, so nothing later stands: 100, cost back to A's before = 25 000.
    expect({ during, afterB, afterA }).toEqual({
      during: { stock: 120, cost: 30000 },
      afterB: { stock: 110, cost: 30000 },
      afterA: { stock: 100, cost: 25000 },
    });
  });

  it('[review] three Keldi, undo the middle one: a later standing Keldi set the tan narx, so it stays', async () => {
    setClock(at(`${D1}T13:34`));
    const dish = await newDish('Uch Keldi', 100, 25000);
    await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true });
    setClock(at(`${D1}T13:35`));
    const b = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 320000, setCostFromPaid: true });
    setClock(at(`${D1}T13:36`));
    await w.admin.post(`/api/stock/${dish}/restock`, { qty: 10, paidUzs: 300000, setCostFromPaid: true });
    const during = await itemState(env, dish);
    await w.admin.post(`/api/expenses/${b.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const afterB = await itemState(env, dish);
    // Start 100 / 25 000. A: 110, 30 000. B: 120, 320 000 / 10 = 32 000 (before 30 000). C: 130, 30 000 (before 32 000).
    // Undo B: 10 portions back = 120. B's unit cost 32 000 is not the current cost 30 000 (C replaced it),
    // and C, a later standing Keldi, set the cost: nothing is restored, the cost stays 30 000.
    expect({ during, afterB }).toEqual({
      during: { stock: 130, cost: 30000 },
      afterB: { stock: 120, cost: 30000 },
    });
  });

  it('[review] a fractional tan narx survives a Menyu save that only renames the dish, and the undo still restores', async () => {
    setClock(at(`${D1}T13:40`));
    const dish = await newDish('Kasr narx', 10, 7000);
    const entry = await w.admin.post(`/api/stock/${dish}/restock`, { qty: 3, paidUzs: 100000, setCostFromPaid: true }); // 13, tan narx 100 000 / 3
    const menu = await w.admin.get('/api/menu/items');
    const shown = (menu.items ?? menu).find((i: any) => i.id === dish);
    await w.admin.patch(`/api/menu/items/${dish}`, { name: 'Kasr narx (yangi)', costPrice: shown.costPrice });
    const mid = await env.prisma.menuItem.findUniqueOrThrow({ where: { id: dish }, select: { costPrice: true, name: true } });
    const set = await env.prisma.stockEntry.findUniqueOrThrow({ where: { id: entry.id }, select: { unitCost: true } });
    await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    // The Menyu form sends the cost back unchanged, so the stored tan narx is the same number the Keldi wrote
    // (3 portions for 100 000 = 33 333.33...) and the undo recognises it and puts the old 7 000 back.
    expect({ renamed: mid.name, sameCost: String(mid.costPrice) === String(set.unitCost), after: await itemState(env, dish) })
      .toEqual({ renamed: 'Kasr narx (yangi)', sameCost: true, after: { stock: 10, cost: 7000 } });
  });

  it('[issue 30] undoing an open avans (API only) leaves the profit-side Chiqim at 0, not negative', async () => {
    setClock(at(`${D1}T13:00`));
    const before = await ledger(D1);
    const avans = await w.admin.post('/api/expenses', { amount: 50000, reason: 'Avans (xato)', repayable: true, occurredAt: at(`${D1}T13:00`).toISOString() });
    await w.admin.post(`/api/expenses/${avans.id}/reverse`, { note: "Xato yozildi" });
    const after = await ledger(D1);
    expect({
      chiqimChange: n(after.pnl.operatingExpense) - n(before.pnl.operatingExpense),
      pendingChange: n(after.outflow.pendingRepayable) - n(before.outflow.pendingRepayable),
    }, `Chiqim ${before.pnl.operatingExpense} → ${after.pnl.operatingExpense}; Kutilayotgan qaytim ${before.outflow.pendingRepayable} → ${after.outflow.pendingRepayable}`).toEqual({ chiqimChange: 0, pendingChange: 0 });
  });

  it('setup: an avans of 100 000 given on day 1', async () => {
    setClock(at(`${D1}T14:00`));
    await w.admin.post('/api/expenses', { amount: 100000, reason: 'Oshpazga avans', repayable: true, occurredAt: at(`${D1}T14:00`).toISOString() });
  });
});

describe('Day 2', () => {
  let d1Before: any;

  it('[issue 5] a past day is booked only as an explicit correction (D13)', async () => {
    setClock(at(`${D2}T11:00`));
    await w.relogin();
    d1Before = await ledger(D1);
    const d2Before = await ledger(D2);
    // What Chiqimlar used to send while its date picker showed yesterday: noon of that day.
    const body = { amount: 300000, reason: 'Qassobga (kecha uchun)', occurredAt: at(`${D1}T12:00`).toISOString() };
    const silent = await w.admin.call('POST', '/api/expenses', body);
    const afterSilent = await ledger(D1);
    let corrected: any;
    const messages = await messagesDuring(async () => {
      corrected = await w.admin.call('POST', '/api/expenses', { ...body, correction: true });
    });
    const d1After = await ledger(D1);
    const d2After = await ledger(D2);
    expect({
      silent: [silent.status, silent.body?.error?.code],
      silentMovedD1: n(afterSilent.pnl.profit) - n(d1Before.pnl.profit),
      corrected: [corrected.status, corrected.body?.tradingDay, corrected.body?.isCorrection],
      d1Profit: n(d1After.pnl.profit) - n(d1Before.pnl.profit),
      d1Chiqim: n(d1After.cashflow.cashOut) - n(d1Before.cashflow.cashOut),
      d2Chiqim: n(d2After.cashflow.cashOut) - n(d2Before.cashflow.cashOut),
      messages: messages.length,
      says: messages[0] ?? '',
    }).toEqual({
      silent: [409, 'PAST_DAY_NEEDS_CORRECTION'],
      silentMovedD1: 0,
      corrected: [201, D1, true],
      d1Profit: -300000,
      d1Chiqim: 300000,
      d2Chiqim: 0,
      messages: 1,
      says: expect.stringContaining(`Foyda: ${fmt(n(d1Before.pnl.profit))} → ${fmt(n(d1Before.pnl.profit) - 300000)} so'm`),
    });
  });

  it('[D13] the past-day entry is undone the same way, and the day comes back', async () => {
    const entry = (await w.admin.get(`/api/expenses?date=${D1}`)).items.find((e: any) => e.reason === 'Qassobga (kecha uchun)' && e.status === 'ACTIVE');
    const before = await ledger(D1);
    const d2Before = await ledger(D2);
    const silent = await w.admin.call('POST', `/api/expenses/${entry.id}/reverse`, { note: 'Ikki marta yozildi' });
    let undo: any;
    const messages = await messagesDuring(async () => {
      undo = await w.admin.call('POST', `/api/expenses/${entry.id}/reverse`, { note: 'Ikki marta yozildi', correction: true });
    });
    const twice = await w.admin.call('POST', `/api/expenses/${entry.id}/reverse`, { note: 'Ikki marta yozildi', correction: true });
    const after = await ledger(D1);
    const d2After = await ledger(D2);
    expect({
      silent: [silent.status, silent.body?.error?.code],
      undo: [undo.status, undo.body?.reversal?.occurredAt?.slice(0, 10) === entry.occurredAt.slice(0, 10)],
      twice: twice.status,
      d1Profit: n(after.pnl.profit) - n(before.pnl.profit),
      d1Chiqim: n(after.cashflow.cashOut) - n(before.cashflow.cashOut),
      d2: [n(d2After.cashflow.cashOut) - n(d2Before.cashflow.cashOut), n(d2After.pnl.profit) - n(d2Before.pnl.profit)],
      d1BackToStart: n(after.pnl.profit) === n(d1Before.pnl.profit),
      messages: messages.length,
    }).toEqual({
      silent: [409, 'PAST_DAY_NEEDS_CORRECTION'],
      undo: [200, true],
      twice: 409,
      d1Profit: 300000,
      d1Chiqim: -300000,
      d2: [0, 0],
      d1BackToStart: true,
      messages: 1,
    });
  });

  it('[D13] two stations undoing the same past-day expense as a correction: one succeeds, one is refused, one reversal and one DAY_CORRECTED row', async () => {
    const booked = await w.admin.call('POST', '/api/expenses', { amount: 70000, reason: 'Poyga (kecha)', occurredAt: at(`${D1}T12:30`).toISOString(), correction: true });
    expect(booked.status).toBe(201);
    const id = booked.body.id as string;
    const correctionsBefore = await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } });
    const { expenseRepo } = await import('../src/main/server/repositories/expense.repo');
    const original = expenseRepo.findById.bind(expenseRepo);
    // Both requests read the expense as active (outside any transaction) before either writes.
    let readers = 0;
    let open!: () => void;
    const bothRead = new Promise<void>((resolve) => { open = resolve; });
    const spy = vi.spyOn(expenseRepo, 'findById').mockImplementation(async (rowId: string, tx?: any) => {
      const row = await original(rowId, tx);
      if (!tx && rowId === id && readers < 2) { readers += 1; if (readers === 2) open(); await bothRead; }
      return row;
    });
    let answers;
    try {
      const undo = () => w.admin.call('POST', `/api/expenses/${id}/reverse`, { note: 'Ikki marta yozildi', correction: true });
      answers = await Promise.all([undo(), undo()]);
    } finally {
      spy.mockRestore();
    }
    expect({
      outcomes: answers.map((a) => (a.status < 300 ? 'ok' : `${a.status} ${a.body?.error?.code}`)).sort(),
      reversals: await env.prisma.expense.count({ where: { reversedExpenseId: id, status: 'REVERSAL' } }),
      originalStatus: (await env.prisma.expense.findUniqueOrThrow({ where: { id } })).status,
      correctionRows: (await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } })) - correctionsBefore,
    }).toEqual({ outcomes: ['409 EXPENSE_ALREADY_REVERSED', 'ok'], reversals: 1, originalStatus: 'REVERSED', correctionRows: 1 });
  });

  it("[issue 18] writing off yesterday's avans books the loss today, not on the day it was given", async () => {
    const avans = (await w.admin.get(`/api/expenses?date=${D1}`)).items.find((e: any) => e.reason === 'Oshpazga avans');
    const d1Before = await ledger(D1);
    const d2Before = await ledger(D2);
    await w.admin.post(`/api/expenses/${avans.id}/write-off`, { reason: 'Ishdan ketdi' });
    const d1After = await ledger(D1);
    const d2After = await ledger(D2);
    expect({
      d1ProfitChange: n(d1After.pnl.profit) - n(d1Before.pnl.profit),
      d2ProfitChange: n(d2After.pnl.profit) - n(d2Before.pnl.profit),
    }).toEqual({ d1ProfitChange: 0, d2ProfitChange: -100000 });
  });

  it('[latent] an avans return must be whole so\'m', async () => {
    setClock(at(`${D2}T12:00`)); // the avans is entered at its own moment: never dated later than now
    const avans = await w.admin.post('/api/expenses', { amount: 100000, reason: 'Ofitsiantga avans', repayable: true, occurredAt: at(`${D2}T12:00`).toISOString() });
    const r = await w.admin.call('POST', `/api/expenses/${avans.id}/returns`, { amount: 99999.5 });
    const state = r.status < 300 ? `${r.body.repayStatus}, remaining ${r.body.remainingAmount}` : '';
    expect(r.status, `a 99 999.5 return was answered ${r.status} ${state}`).toBeGreaterThanOrEqual(400);
  });

  it("[PRD 14 G3] an expense must be whole so'm and above zero", async () => {
    const before = await env.prisma.expense.count();
    const book = (amount: unknown) =>
      w.admin.call('POST', '/api/expenses', { amount, reason: 'Summa sinovi', occurredAt: at(`${D2}T12:00`).toISOString() });
    const answers = {
      fractional: await book(12500.5),
      zero: await book(0),
      negative: await book(-5000),
      text: await book('12 500'),
    };
    expect(
      {
        statuses: Object.fromEntries(Object.entries(answers).map(([what, r]) => [what, r.status])),
        written: (await env.prisma.expense.count()) - before,
      },
      JSON.stringify(Object.values(answers).map((r) => r.body?.error?.code)),
    ).toEqual({ statuses: { fractional: 400, zero: 400, negative: 400, text: 400 }, written: 0 });
  });
});

describe('Corrections to a whole day (D11, D13, D23)', () => {
  const D3 = '2026-09-30';
  const D4 = '2026-10-01';
  let base = 0; // the day's profit before any expense: Osh ×2 sold for 90 000 less 2 × its tan narx now

  it('control: Osh ×2 on a fresh day makes 90 000 less two tan narx of profit', async () => {
    setClock(at(`${D3}T10:00`));
    await w.relogin();
    const cost = (await itemState(env, w.items.osh)).cost as number;
    await sale(w, w.w1, [[w.items.osh, 2]], { payments: [{ method: 'CASH', amount: 90000 }] });
    base = 90000 - 2 * cost;
    expect(n((await ledger(D3)).pnl.profit)).toBe(base);
  });

  it('[D11] at 04:30 an expense still belongs to the evening before; no correction needed', async () => {
    setClock(at(`${D4}T04:30`));
    await w.relogin();
    const r = await w.admin.call('POST', '/api/expenses', { amount: 10000, reason: 'Non' });
    expect({ status: r.status, day: r.body?.tradingDay, correction: r.body?.isCorrection, profit: n((await ledger(D3)).pnl.profit) })
      .toEqual({ status: 201, day: D3, correction: false, profit: base - 10000 });
  });

  it('[D13] a forgotten Gaz bill is written to the day the cash left, and the owner is told', async () => {
    setClock(at(`${D4}T11:00`));
    await w.relogin();
    const d3Before = await ledger(D3);
    let r: any;
    const messages = await messagesDuring(async () => {
      r = await w.admin.call('POST', '/api/expenses', { amount: 30000, reason: 'Gaz', occurredAt: at(`${D3}T12:00`).toISOString(), correction: true });
    });
    const d3 = await ledger(D3);
    const d4 = await ledger(D4);
    const audit = await env.prisma.auditLog.findFirstOrThrow({ where: { action: 'DAY_CORRECTED', entityId: D3 }, orderBy: { createdAt: 'desc' } });
    expect({
      status: r.status,
      d3Profit: n(d3.pnl.profit),
      d3Chiqim: n(d3.cashflow.cashOut) - n(d3Before.cashflow.cashOut),
      d4: [n(d4.cashflow.cashOut), n(d4.pnl.profit)],
      audit: [audit.userId, (audit.metadata as any).before.profit, (audit.metadata as any).after.profit],
      messages,
    }).toEqual({
      status: 201,
      d3Profit: base - 40000,
      d3Chiqim: 30000,
      d4: [0, 0],
      audit: ['seed-admin', String(base - 10000), String(base - 40000)],
      messages: [`<b>O'tgan kun tuzatildi</b>\nKun: 30.09.2026\nNima: Chiqim qo'shildi: Gaz — 30 000 so'm\nKim: Admin\nFoyda: ${fmt(base - 10000)} → ${fmt(base - 40000)} so'm`],
    });
  });

  it('[D13] a Mahsulot xaridi written to a past day changes its Chiqim, not its profit', async () => {
    const before = await ledger(D3);
    const messages = await messagesDuring(() =>
      w.admin.post('/api/expenses', { amount: 25000, reason: "Go'sht", kind: 'FOOD_PURCHASE', occurredAt: at(`${D3}T12:00`).toISOString(), correction: true }));
    const after = await ledger(D3);
    expect({ profit: n(after.pnl.profit), chiqim: n(after.cashflow.cashOut) - n(before.cashflow.cashOut), says: messages[0] })
      .toEqual({ profit: base - 40000, chiqim: 25000, says: expect.stringContaining(`Nima: Chiqim qo'shildi: Go'sht — 25 000 so'm (Mahsulot xaridi)\nKim: Admin\nFoyda: ${fmt(base - 40000)} → ${fmt(base - 40000)} so'm`) });
  });

  it('[D13] a later day is refused and nothing is written', async () => {
    const before = await env.prisma.expense.count();
    const r = await w.admin.call('POST', '/api/expenses', { amount: 5000, reason: 'Ertaga', occurredAt: at('2026-10-02T12:00').toISOString() });
    expect({ status: r.status, code: r.body?.error?.code, written: (await env.prisma.expense.count()) - before })
      .toEqual({ status: 400, code: 'FUTURE_DAY', written: 0 });
  });

  it('[D23] the owner undoes the Gaz entry; the day is told, and nothing moves to today', async () => {
    const gaz = (await w.owner.get(`/api/expenses?date=${D3}`)).items.find((e: any) => e.reason === 'Gaz' && e.status === 'ACTIVE');
    let r: any;
    const messages = await messagesDuring(async () => {
      r = await w.owner.call('POST', `/api/expenses/${gaz.id}/reverse`, { note: 'Ikki marta yozildi', correction: true });
    });
    const d3 = await ledger(D3);
    const d4 = await ledger(D4);
    expect({ status: r.status, d3Profit: n(d3.pnl.profit), d4: [n(d4.cashflow.cashOut), n(d4.pnl.profit)], messages }).toEqual({
      status: 200,
      d3Profit: base - 10000,
      d4: [0, 0],
      messages: [`<b>O'tgan kun tuzatildi</b>\nKun: 30.09.2026\nNima: Chiqim bekor qilindi: Gaz — 30 000 so'm\nKim: Owner\nFoyda: ${fmt(base - 40000)} → ${fmt(base - 10000)} so'm`],
    });
  });
});

describe('Keldi flag and the kind/category pair (review fixes)', () => {
  const DAY = '2026-10-01';
  const rowOf = async (id: string) => (await w.admin.get(`/api/expenses?date=${DAY}`)).items.find((e: any) => e.id === id);

  it('[I1] a paid Keldi expense row is isKeldi; a form entry typed "Keldi: Somsa" is not; the flag rides list, search and create', async () => {
    setClock(at(`${DAY}T10:00`));
    const entry = await w.admin.post(`/api/stock/${w.items.somsa}/restock`, { qty: 2, paidUzs: 4000 });
    const typed = await w.admin.post('/api/expenses', { amount: 5000, reason: 'Keldi: Somsa', kind: 'FOOD_PURCHASE' });
    const plain = await w.admin.post('/api/expenses', { amount: 6000, reason: 'Un xaridi', kind: 'OPERATING' });
    const search = (await w.admin.get('/api/expenses/search?q=Keldi&limit=500')).items as any[];
    expect({
      keldiRow: (await rowOf(entry.expenseId))?.isKeldi,
      typedRow: (await rowOf(typed.id))?.isKeldi,
      typedCreate: typed.isKeldi,
      plainCreate: plain.isKeldi,
      searchFlags: Object.fromEntries(search.filter((e) => [entry.expenseId, typed.id].includes(e.id)).map((e) => [e.id, e.isKeldi])),
    }).toEqual({
      keldiRow: true,
      typedRow: false,
      typedCreate: false,
      plainCreate: false,
      searchFlags: { [entry.expenseId]: true, [typed.id]: false },
    });
  });

  it('[I1] undoing the Keldi gives the reversal pair: original isKeldi, the reversal row is not', async () => {
    setClock(at(`${DAY}T10:30`));
    const entry = await w.admin.post(`/api/stock/${w.items.somsa}/restock`, { qty: 1, paidUzs: 2000 });
    const r = await w.admin.post(`/api/expenses/${entry.expenseId}/reverse`, { note: "Noto'g'ri kiritildi" });
    const rows = (await w.admin.get(`/api/expenses?date=${DAY}`)).items as any[];
    expect({ original: r.original.isKeldi, reversal: r.reversal.isKeldi, listReversal: rows.find((e) => e.id === r.reversal.id)?.isKeldi })
      .toEqual({ original: true, reversal: false, listReversal: false });
  });

  it('[m4] a kind that contradicts the category is refused, nothing is written', async () => {
    const before = await env.prisma.expense.count();
    const a = await w.admin.call('POST', '/api/expenses', { amount: 7000, reason: 'Guruch', kind: 'FOOD_PURCHASE', categoryId: 'seed-cat-operational' });
    const b = await w.admin.call('POST', '/api/expenses', { amount: 7000, reason: 'Gaz', kind: 'OPERATING', categoryId: 'seed-cat-ingredients' });
    expect({
      a: [a.status, a.body?.error?.code, a.body?.error?.message],
      b: [b.status, b.body?.error?.code, b.body?.error?.message],
      written: (await env.prisma.expense.count()) - before,
    }).toEqual({
      a: [400, 'VALIDATION', 'Chiqim turi va turkumi mos emas'],
      b: [400, 'VALIDATION', 'Chiqim turi va turkumi mos emas'],
      written: 0,
    });
  });

  it('[m4] kind alone, categoryId alone, and a matching pair keep working', async () => {
    const a = await w.admin.call('POST', '/api/expenses', { amount: 7000, reason: 'Guruch', kind: 'FOOD_PURCHASE' });
    const b = await w.admin.call('POST', '/api/expenses', { amount: 7000, reason: 'Gaz', categoryId: 'seed-cat-operational' });
    const c = await w.admin.call('POST', '/api/expenses', { amount: 7000, reason: 'Piyoz', kind: 'FOOD_PURCHASE', categoryId: 'seed-cat-ingredients' });
    expect([a.status, b.status, c.status]).toEqual([201, 201, 201]);
  });
});

// A client cannot choose the day a return lands on: ExpenseReturn.receivedAt decides which trading day gets the naqd
// Kirim, so the server stamps the moment of the request (a past day is only changed through the correction rule).
describe('An avans return is booked now', () => {
  const D5 = '2026-10-04';
  const D6 = '2026-10-05';

  it('a return sent with yesterday as receivedAt is booked today: yesterday does not move, today does', async () => {
    setClock(at(`${D5}T10:00`));
    await w.relogin();
    const avans = await w.admin.post('/api/expenses', { amount: 50000, reason: 'Qaytish sinovi avans', repayable: true });
    setClock(at(`${D6}T11:00`));
    await w.relogin();
    const [d5, d6, rows] = [await ledger(D5), await ledger(D6), await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } })];
    const r = await w.admin.call('POST', `/api/expenses/${avans.id}/returns`, { amount: 20000, receivedAt: at(`${D5}T15:00`).toISOString() });
    expect(r.status).toBe(201);
    const [d5After, d6After] = [await ledger(D5), await ledger(D6)];
    expect({
      d5Kirim: n(d5After.money.kirim.naqd) - n(d5.money.kirim.naqd),
      d5Kassa: n(d5After.money.kassa) - n(d5.money.kassa),
      d5Pending: n(d5After.outflow.pendingRepayable) - n(d5.outflow.pendingRepayable),
      d6Kirim: n(d6After.money.kirim.naqd) - n(d6.money.kirim.naqd),
      d6Kassa: n(d6After.money.kassa) - n(d6.money.kassa),
      corrections: (await env.prisma.auditLog.count({ where: { action: 'DAY_CORRECTED' } })) - rows,
    }).toEqual({ d5Kirim: 0, d5Kassa: 0, d5Pending: 0, d6Kirim: 20000, d6Kassa: 20000, corrections: 0 });
    const stored = await env.prisma.expenseReturn.findFirst({ where: { expenseId: avans.id } });
    expect(env.svc.time.tradingDayOf(stored!.receivedAt)).toBe(D6);
  });
});

// Mahsulot xaridi as the expense form sends it (kind FOOD_PURCHASE, no category), and an old cross-day undo row.
describe('Mahsulot xaridi block', () => {
  const D7 = '2026-10-07';
  const D8 = '2026-10-08';
  let originalId = '';

  it('a bazaar purchase entered the way the form sends it lands in the block: Chiqim and Kassa move, Xarajat and Foyda do not', async () => {
    setClock(at(`${D7}T10:00`));
    await w.relogin();
    const before = await w.admin.get(`/api/finance/daily?date=${D7}`);
    // Hand computation, a day with no sale: a 30 000 naqd purchase raises Chiqim naqd by 30 000 and lowers Kassa
    // (naqd Kirim 0 - naqd Chiqim 30 000) by 30 000; it is tan narx when the dish sells, so Xarajat and Foyda stay.
    const row = await w.admin.post('/api/expenses', { amount: 30000, reason: 'Bozor: sabzi', kind: 'FOOD_PURCHASE' });
    originalId = row.id;
    const after = await w.admin.get(`/api/finance/daily?date=${D7}`);
    const fp = after.foodPurchases;
    expect(fp.items.filter((i: any) => i.id === row.id).map((i: any) => [i.reason, i.amount, i.counted])).toEqual([['Bozor: sabzi', '30000', '30000']]);
    expect(n(fp.total) - n(before.foodPurchases.total)).toBe(30000);
    expect(fp.naqd).toBe(after.outflow.cashOutNaqdIngredient);
    expect({
      xarajat: n(after.money.xarajat) - n(before.money.xarajat),
      foyda: n(after.money.foyda) - n(before.money.foyda),
      chiqimNaqd: n(after.money.chiqim.naqd) - n(before.money.chiqim.naqd),
      kassa: n(after.money.kassa) - n(before.money.kassa),
    }).toEqual({ xarajat: 0, foyda: 0, chiqimNaqd: 30000, kassa: -30000 });
  });

  it('[m5] the Avans block total is sent by the server: a given avans counts in full', async () => {
    setClock(at(`${D7}T11:00`));
    const before = await w.admin.get(`/api/finance/daily?date=${D7}`);
    await w.admin.post('/api/expenses', { amount: 40000, reason: 'Avans: blok jami', repayable: true });
    const after = await w.admin.get(`/api/finance/daily?date=${D7}`);
    expect(n(after.avansTotal) - n(before.avansTotal)).toBe(40000);
  });

  it("an undo row dated the day after its original (old databases hold such rows) counts 0 in the block", async () => {
    const user = await env.prisma.user.findFirstOrThrow();
    const original = await env.prisma.expense.findUniqueOrThrow({ where: { id: originalId } });
    // The API can no longer create this row; it is inserted as an old database holds it: stamped on D8, original on D7.
    const reversal = await env.prisma.expense.create({
      data: {
        categoryId: original.categoryId, amount: original.amount, reason: `REVERSAL: ${original.reason}`, note: 'Eski yozuv',
        occurredAt: at(`${D8}T10:00`), status: 'REVERSAL', paymentMethod: original.paymentMethod,
        reversedExpenseId: original.id, createdById: user.id,
      },
    });
    setClock(at(`${D8}T12:00`));
    await w.relogin();
    const day = await w.admin.get(`/api/finance/daily?date=${D8}`);
    const fp = day.foodPurchases;
    // Its day holds no purchase: the block's total, naqd and karta are 0 and the row is listed at counted 0.
    expect(fp.items.map((i: any) => [i.id, i.counted])).toEqual([[reversal.id, '0']]);
    expect([fp.total, fp.naqd, fp.karta]).toEqual(['0', '0', '0']);
  });
});

// Each avans row carries `counted`, the server's share of the Avans block total; the block total is their sum.
// Day D9 holds (hand computed): A1 given 40 000 (counts 40 000); A2 given 25 000 and undone the same day (0: the
// row and its undo fold into one cancelled row); A3 given 30 000, undone on D10 by an old database row (viewed on its
// own day it counts in full, 30 000); A4 given on D8 and undone on D9, an old cross-day undo row (counts 0 on D9).
// 40 000 + 0 + 30 000 + 0 = 70 000. The API refuses a cross-day undo, so A3's and A4's undo rows are inserted as an old
// database holds them.
describe('Avans block rows carry counted', () => {
  const D8 = '2026-10-08';
  const D9 = '2026-10-09';
  const D10 = '2026-10-10';

  it('the rows add up to the block total on a day with every kind of avans row', async () => {
    const user = await env.prisma.user.findFirstOrThrow();
    const give = async (reason: string, amount: number) => (await w.admin.post('/api/expenses', { amount, reason, repayable: true })).id as string;
    const undoRow = async (id: string, day: string) => {
      const original = await env.prisma.expense.findUniqueOrThrow({ where: { id } });
      await env.prisma.expense.update({ where: { id }, data: { status: 'REVERSED' } });
      return env.prisma.expense.create({
        data: {
          categoryId: original.categoryId, amount: original.amount, reason: `REVERSAL: ${original.reason}`, note: 'Eski yozuv',
          occurredAt: at(`${day}T10:00`), status: 'REVERSAL', paymentMethod: original.paymentMethod,
          reversedExpenseId: original.id, createdById: user.id,
        },
      });
    };
    setClock(at(`${D8}T10:00`));
    await w.relogin();
    const a4 = await give('Avans A4', 15000);
    setClock(at(`${D9}T10:00`));
    await w.relogin();
    const a1 = await give('Avans A1', 40000);
    const a2 = await give('Avans A2', 25000);
    expect((await w.admin.call('POST', `/api/expenses/${a2}/reverse`, { note: 'Xato yozildi' })).status).toBe(200);
    const a3 = await give('Avans A3', 30000);
    await undoRow(a3, D10);
    const a4Undo = await undoRow(a4, D9);

    const day = await w.admin.get(`/api/finance/daily?date=${D9}`);
    const rows = day.operatingExpenses.filter((r: any) => r.isAvans);
    const counted = (id: string) => rows.find((r: any) => r.id === id)?.counted;
    expect({ a1: counted(a1), a2: counted(a2), a3: counted(a3), a4Undo: counted(a4Undo.id) }).toEqual({ a1: '40000', a2: '0', a3: '30000', a4Undo: '0' });
    expect(rows.reduce((sum: number, r: any) => sum + n(r.counted), 0)).toBe(70000);
    expect(day.avansTotal).toBe('70000');
    // The server names what each row is (the renderer only maps the kind to words): A1 given today, A2 undone today and its
    // undo row (folded into A2), A3 undone on a later day, A4's old undo row from an earlier day's avans.
    const kind = (id: string) => rows.find((r: any) => r.id === id) ? { kind: rows.find((r: any) => r.id === id).kind, folded: rows.find((r: any) => r.id === id).folded } : undefined;
    const a2Undo = rows.find((r: any) => r.status === 'REVERSAL' && r.reversedExpenseId === a2);
    expect(kind(a1)).toEqual({ kind: 'ACTIVE', folded: false });
    expect(kind(a2)).toEqual({ kind: 'CANCELLED_SAME_DAY', folded: false });
    expect({ kind: a2Undo?.kind, folded: a2Undo?.folded }).toEqual({ kind: 'CANCELLED_SAME_DAY', folded: true });
    expect(kind(a3)).toEqual({ kind: 'UNDONE_LATER', folded: false });
    expect(kind(a4Undo.id)).toEqual({ kind: 'EARLIER_DAY_UNDO', folded: false });
    // Ordinary expenses carry no avans share.
    expect(day.operatingExpenses.filter((r: any) => !r.isAvans).every((r: any) => r.counted === null)).toBe(true);
  });
});

