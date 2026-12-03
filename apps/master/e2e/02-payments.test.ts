/* eslint-disable @typescript-eslint/no-explicit-any */
// Payment legs at Tasdiqlash (F5, F6, C10, C11).
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { allowWaiterSentEdits, boot, buildWorld, capturePrints, itemState, openOrder, sendOrder, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;

beforeAll(async () => {
  env = await boot('payments');
  w = await buildWorld(env.base);
  await allowWaiterSentEdits(env); // the waiter edits sent bills in this file (see the helper)
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

async function sentOrder(lines: Array<[string, number]>) {
  const id = await openOrder(w.w1, w.nextTable(), lines);
  await sendOrder(w.w1, id);
  return id;
}

describe('Payment legs', () => {
  it('control: payments that do not add up to the bill are refused', async () => {
    const id = await sentOrder([[w.items.osh, 1]]); // 45 000
    const r = await w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 44000 }] });
    expect(r.status).toBeGreaterThanOrEqual(400);
    await w.admin.post(`/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 45000 }] });
  });

  it('[issue 27] a negative payment leg is refused', async () => {
    const id = await sentOrder([[w.items.osh, 2]]); // 90 000
    const r = await w.admin.call('POST', `/api/orders/${id}/confirm`, {
      payments: [{ method: 'CASH', amount: 120000 }, { method: 'CARD', amount: -30000 }],
    });
    const day = env.svc.time.tradingDayOf();
    const ledger = await env.svc.reports.dailyLedger(day);
    expect(
      r.status,
      `server answered ${r.status}; the day now shows Karta ${ledger.cashflow.orderCard} and Naqd ${ledger.cashflow.orderCash}`,
    ).toBe(400);
  });

  it('[issue 28] a second Nasiya leg is refused and nothing is written', async () => {
    const id = await sentOrder([[w.items.osh, 2]]); // 90 000
    const r = await w.admin.call('POST', `/api/orders/${id}/confirm`, {
      payments: [{ method: 'DEBT', amount: 50000 }, { method: 'DEBT', amount: 40000 }],
      debt: { debtorName: 'Ikki qism' },
    });
    const payments = await env.prisma.payment.count({ where: { orderId: id } });
    const debts = await env.prisma.debt.count({ where: { orderId: id } });
    const order = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    expect(
      { status: r.status, code: r.body?.error?.code, payments, debts, order: order.status },
      JSON.stringify(r.body?.error ?? ''),
    ).toEqual({ status: 400, code: 'VALIDATION', payments: 0, debts: 0, order: 'SENT' });
  });

  it('[PRD 14 G3] a Nasiya leg of 0 is refused and nothing is written', async () => {
    const id = await sentOrder([[w.items.osh, 2]]); // 90 000
    // The ticket drops a zero Nasiya leg before it sends. One that arrives anyway
    // would open a debt of 0 that can never be repaid.
    const r = await w.admin.call('POST', `/api/orders/${id}/confirm`, {
      payments: [{ method: 'DEBT', amount: 0 }, { method: 'CASH', amount: 90000 }],
      debt: { debtorName: 'Nol qism' },
    });
    const payments = await env.prisma.payment.count({ where: { orderId: id } });
    const debts = await env.prisma.debt.count({ where: { orderId: id } });
    const order = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    expect(
      { status: r.status, code: r.body?.error?.code, payments, debts, order: order.status },
      JSON.stringify(r.body?.error ?? ''),
    ).toEqual({ status: 400, code: 'VALIDATION', payments: 0, debts: 0, order: 'SENT' });
  });

  it('[issue 26] confirming the same bill twice at the same moment charges it once', async () => {
    const report: string[] = [];
    let duplicated = 0;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = await sentOrder([[w.items.somsa, 2]]); // 16 000
      const body = { payments: [{ method: 'CASH', amount: 16000 }] };
      const [a, b] = await Promise.all([
        w.admin.call('POST', `/api/orders/${id}/confirm`, body),
        w.admin.call('POST', `/api/orders/${id}/confirm`, body),
      ]);
      const payments = await env.prisma.payment.count({ where: { orderId: id } });
      const prints = printer.prints.filter((p) => p.orderId === id).length;
      report.push(`attempt ${attempt + 1}: HTTP ${a.status}/${b.status}, payment rows ${payments}, bills printed ${prints}`);
      // Charged and printed exactly once (PRD 14): a second bill slip is as wrong as a second payment.
      if (payments > 1 || prints > 1) duplicated += 1;
    }
    expect(duplicated, report.join('\n')).toBe(0);
  });


  it('[PRD 14 review] the losing confirm of two answers in Uzbek that the bill is already closed', async () => {
    const id = await sentOrder([[w.items.somsa, 1]]); // 8 000
    const body = { payments: [{ method: 'CASH', amount: 8000 }] };
    const answers = await Promise.all([
      w.admin.call('POST', `/api/orders/${id}/confirm`, body),
      w.admin.call('POST', `/api/orders/${id}/confirm`, body),
    ]);
    const loser = answers.find((a) => a.status >= 300);
    expect({
      outcomes: answers.map((a) => (a.status < 300 ? 'ok' : a.status)).sort(),
      code: loser?.body?.error?.code,
      message: loser?.body?.error?.message,
      status: loser?.body?.error?.details?.status,
    }).toEqual({ outcomes: [409, 'ok'], code: 'ILLEGAL_STATE', message: 'Bu hisob allaqachon yopilgan', status: 'CLOSED' });
  });
  it('[PRD 14 G1] a cancel racing a confirm never cancels a paid bill', async () => {
    const report: string[] = [];
    let broken = 0;
    const won = { confirm: 0, cancel: 0 };
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const id = await sentOrder([[w.items.somsa, 1]]); // 8 000
      // The request sent first tends to win, so alternate which one that is:
      // confirm first on odd attempts, cancel first on even ones. Either may win.
      const cancelFirst = attempt % 2 === 1;
      const sendConfirm = () => w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 8000 }] });
      const sendCancel = () => w.admin.call('POST', `/api/orders/${id}/cancel`, { reason: 'Mehmon ketdi' });
      const first = cancelFirst ? sendCancel() : sendConfirm();
      const second = cancelFirst ? sendConfirm() : sendCancel();
      const [a, b] = await Promise.all([first, second]);
      const confirm = cancelFirst ? b : a;
      const cancel = cancelFirst ? a : b;
      const order = await env.prisma.order.findUniqueOrThrow({ where: { id } });
      const payments = await env.prisma.payment.count({ where: { orderId: id } });
      const prints = printer.prints.filter((p) => p.orderId === id).length;
      if (confirm.status < 300) won.confirm += 1;
      if (cancel.status < 300) won.cancel += 1;
      report.push(`attempt ${attempt + 1} (${cancelFirst ? 'cancel' : 'confirm'} sent first): confirm ${confirm.status}, cancel ${cancel.status}, order ${order.status}, payment rows ${payments}, bills printed ${prints}`);
      const bothWon = confirm.status < 300 && cancel.status < 300;
      const paidButCanceled = order.status === 'CANCELED' && payments > 0;
      const canceledButPrinted = order.status === 'CANCELED' && prints > 0;
      if (bothWon || paidButCanceled || canceledButPrinted) broken += 1;
    }
    report.push(`won: confirm ${won.confirm}, cancel ${won.cancel}`);
    expect(broken, report.join('\n')).toBe(0);
  });
});

describe('A bill that changes while it closes', () => {
  it('[PRD 14 §10] a dish added while the admin confirms is never left out of the bill', async () => {
    const id = await sentOrder([[w.items.somsa, 1]]); // 8 000
    const { billingService } = await import('../src/main/server/services/billing.service');
    const original = billingService.computeTotals.bind(billingService);
    let armed = true;
    // The confirm's first totals call is the fast path, outside its transaction; the waiter's add
    // lands right after it (outside any transaction: one SQLite connection).
    const spy = vi.spyOn(billingService, 'computeTotals').mockImplementation(async (...args: any[]) => {
      const totals = await (original as any)(...args);
      if (armed) {
        armed = false;
        await w.w1.post(`/api/orders/${id}/items`, { menuItemId: w.items.somsa, quantity: 1 }); // now 16 000
      }
      return totals;
    });
    let first;
    try {
      first = await w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 8000 }] });
    } finally {
      spy.mockRestore();
    }
    const afterFirst = await env.prisma.order.findUniqueOrThrow({ where: { id } });
    const second = await w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 16000 }] });
    expect({
      first: first.status,
      firstCode: first.body?.error?.code,
      statusAfterFirst: afterFirst.status,
      second: second.status,
      charged: second.body?.totalSnapshot,
    }).toEqual({ first: 400, firstCode: 'PAYMENT_MISMATCH', statusAfterFirst: 'SENT', second: 200, charged: 16000 });
  });

  it('[PRD 14 §2] a dish added as the bill closes never lands on the closed bill', async () => {
    const before = (await itemState(env, w.items.somsa)).stock!;
    const id = await sentOrder([[w.items.somsa, 1]]); // 8 000
    const { menuRepo } = await import('../src/main/server/repositories/menu.repo');
    const original = menuRepo.findItemById.bind(menuRepo);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atGate = new Promise<void>((resolve) => { reached = resolve; });
    let held = false;
    // The add passes its status check, then waits here — outside any transaction — while the bill closes.
    const spy = vi.spyOn(menuRepo, 'findItemById').mockImplementation(async (itemId: string, tx?: any) => {
      if (!held && !tx && itemId === w.items.somsa) { held = true; reached(); await gate; }
      return original(itemId, tx);
    });
    let add;
    let confirm;
    try {
      const adding = w.w1.call('POST', `/api/orders/${id}/items`, { menuItemId: w.items.somsa, quantity: 1 });
      await atGate;
      confirm = await w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 8000 }] });
      release();
      add = await adding;
    } finally {
      spy.mockRestore();
    }
    const o = await env.prisma.order.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    const live = o.lines.filter((l) => !l.isCanceled);
    expect({
      confirm: confirm.status,
      add: add.status,
      addMessage: add.body?.error?.message,
      liveLines: live.length,
      charged: Number(o.totalSnapshot),
      portionsTaken: before - (await itemState(env, w.items.somsa)).stock!,
    }).toEqual({ confirm: 200, add: 409, addMessage: 'Bu hisob allaqachon yopilgan', liveLines: 1, charged: 8000, portionsTaken: 1 });
  });

  it('[PRD 14 §2] a set added as the bill closes never lands on the closed bill', async () => {
    const combo = await w.admin.post('/api/menu/combos', {
      name: 'Somsa to\'plami',
      components: [{ menuItemId: w.items.somsa, quantity: 2 }],
    });
    const before = (await itemState(env, w.items.somsa)).stock!;
    const id = await sentOrder([[w.items.somsa, 1]]); // 8 000
    const { menuRepo } = await import('../src/main/server/repositories/menu.repo');
    const original = menuRepo.findComboById.bind(menuRepo);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let reached!: () => void;
    const atGate = new Promise<void>((resolve) => { reached = resolve; });
    let held = false;
    // The add passes its status check, then waits here — outside any transaction — while the bill closes.
    const spy = vi.spyOn(menuRepo, 'findComboById').mockImplementation(async (comboId: string, tx?: any) => {
      if (!held && !tx && comboId === combo.id) { held = true; reached(); await gate; }
      return original(comboId, tx);
    });
    let add;
    let confirm;
    try {
      const adding = w.w1.call('POST', `/api/orders/${id}/combos`, { comboId: combo.id });
      await atGate;
      confirm = await w.admin.call('POST', `/api/orders/${id}/confirm`, { payments: [{ method: 'CASH', amount: 8000 }] });
      release();
      add = await adding;
    } finally {
      spy.mockRestore();
    }
    const o = await env.prisma.order.findUniqueOrThrow({ where: { id }, include: { lines: true } });
    const live = o.lines.filter((l) => !l.isCanceled);
    expect({
      confirm: confirm.status,
      add: add.status,
      addMessage: add.body?.error?.message,
      liveLines: live.length,
      charged: Number(o.totalSnapshot),
      portionsTaken: before - (await itemState(env, w.items.somsa)).stock!,
    }).toEqual({ confirm: 200, add: 409, addMessage: 'Bu hisob allaqachon yopilgan', liveLines: 1, charged: 8000, portionsTaken: 1 });
  });

  it('[PRD 14 §2] removing the same line twice at once returns its portions once', async () => {
    const id = await sentOrder([[w.items.somsa, 3]]);
    const line = await env.prisma.orderLine.findFirstOrThrow({ where: { orderId: id } });
    const before = (await itemState(env, w.items.somsa)).stock!;
    const { orderRepo } = await import('../src/main/server/repositories/order.repo');
    const original = orderRepo.findByIdWithDetails.bind(orderRepo);
    let readers = 0;
    let open!: () => void;
    const bothRead = new Promise<void>((resolve) => { open = resolve; });
    // Both requests read the order before either writes (outside any transaction).
    const spy = vi.spyOn(orderRepo, 'findByIdWithDetails').mockImplementation(async (orderId: string, tx?: any) => {
      const row = await original(orderId, tx);
      if (!tx && orderId === id && readers < 2) { readers += 1; if (readers === 2) open(); await bothRead; }
      return row;
    });
    let answers;
    try {
      const remove = () => w.w1.call('POST', `/api/orders/${id}/lines/${line.id}/cancel`, {});
      answers = await Promise.all([remove(), remove()]);
    } finally {
      spy.mockRestore();
    }
    expect({
      outcomes: answers.map((a) => (a.status < 300 ? 'ok' : `${a.status} ${a.body?.error?.code}`)).sort(),
      returned: (await itemState(env, w.items.somsa)).stock! - before,
    }).toEqual({ outcomes: ['409 LINE_NOT_LIVE', 'ok'], returned: 3 });
  });
});
