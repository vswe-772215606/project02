/* eslint-disable @typescript-eslint/no-explicit-any */
// Write-offs of an avans and of a debt: who is told, what a second attempt gets, and the one loss
// booked (money rules D14, D24). The ledger figures themselves are pinned by 05, 06, 92 and 93.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { alertService } from '../src/main/server/services/alert.service';
import { debtRepo } from '../src/main/server/repositories/debt.repo';
import { expenseRepo } from '../src/main/server/repositories/expense.repo';
import { writeOffService } from '../src/main/server/services/write-off.service';
import { at, boot, buildWorld, capturePrints, n, sale, setClock, type Env, type World } from './harness';

const printer = capturePrints();
let env: Env;
let w: World;
const S = '2026-10-05';
const W = '2026-10-10';
const P = '2026-10-25';
const ledger = (day: string) => env.svc.reports.dailyLedger(day);
const expenseOf = async (day: string) => n((await ledger(day)).money.xarajat);
const answer = (r: { status: number; body: any }) => [r.status, r.body?.error?.code ?? null];
const nameOf = async (username: string) => (await env.prisma.user.findFirstOrThrow({ where: { username } })).fullName;
const avansOf = async (reason: string) => (await env.prisma.expense.findFirstOrThrow({ where: { reason } })).id;
const debtOf = async (name: string) => env.prisma.debt.findFirstOrThrow({ where: { debtorName: name } });

// Holds the first request at its read of the row (made outside any transaction: one SQLite
// connection) until the second has made the same read, so both pass the pre-check before either
// writes. Only the transaction's own claim can then refuse the second.
const collide = async <T>(repo: { findById: (id: string, tx?: any) => Promise<T> }, id: string, run: () => Promise<Array<{ status: number; body: any }>>) => {
  const original = repo.findById.bind(repo);
  let readers = 0;
  let open!: () => void;
  const bothRead = new Promise<void>((resolve) => { open = resolve; });
  const spy = vi.spyOn(repo, 'findById').mockImplementation(async (rowId: string, tx?: any) => {
    const row = await original(rowId, tx);
    if (!tx && rowId === id && readers < 2) { readers += 1; if (readers === 2) open(); await bothRead; }
    return row;
  });
  try {
    const answers = await run();
    expect(readers, 'both requests made the pre-check read').toBe(2);
    return answers;
  } finally {
    spy.mockRestore();
  }
};

const avansAlert = vi.spyOn(alertService, 'avansWriteOff').mockImplementation(async () => {});
const debtAlert = vi.spyOn(alertService, 'debtWriteOff').mockImplementation(async () => {});

beforeAll(async () => {
  setClock(at(`${S}T09:00`));
  env = await boot('write-offs');
  w = await buildWorld(env.base);
  setClock(at(`${S}T10:00`));
  for (const [debtor, osh, choy, amount] of [['Karim aka', 2, 2, 100000], ['Salim aka', 1, 3, 60000], ['Juft', 1, 0, 45000], ['Ikki marta', 1, 0, 45000]] as const) {
    const lines: Array<[string, number]> = [[w.items.osh, osh]];
    if (choy) lines.push([w.items.choy, choy]);
    await sale(w, w.w1, lines, { payments: [{ method: 'DEBT', amount }], debt: { debtorName: debtor } });
  }
  setClock(at(`${S}T14:00`));
  for (const [reason, amount] of [['Oshpazga avans', 70000], ['Bozorchiga avans', 30000]] as const) {
    await w.admin.post('/api/expenses', { amount, reason, repayable: true, occurredAt: at(`${S}T14:00`).toISOString() });
  }
  setClock(at(`${S}T15:00`));
  await w.admin.post(`/api/expenses/${await avansOf('Oshpazga avans')}/returns`, { amount: 20000 });
});
afterAll(async () => {
  printer.restore();
  await env?.close();
});

describe('Avans write-off', () => {
  it('[D14] messages the owner with the loss, the reason and who wrote it off', async () => {
    setClock(at(`${W}T11:00`));
    await w.relogin();
    const before = await expenseOf(W);
    const r = await w.admin.call('POST', `/api/expenses/${await avansOf('Oshpazga avans')}/write-off`, { reason: 'Ishdan ketdi' });
    expect(r.status).toBe(200);
    expect(avansAlert).toHaveBeenCalledTimes(1);
    expect(avansAlert.mock.calls[0]![0]).toEqual({ reason: 'Oshpazga avans', amount: '50000', writeOffReason: 'Ishdan ketdi', actorName: await nameOf('admin') });
    expect(await expenseOf(W)).toBe(before + 50000);
  });

  it('[D14] two write-offs of one avans, both past the pre-check: one lands, one alert, one loss', async () => {
    avansAlert.mockClear();
    const id = await avansOf('Bozorchiga avans');
    const before = await expenseOf(W);
    const both = await collide(expenseRepo, id, () => Promise.all([1, 2].map(() => w.admin.call('POST', `/api/expenses/${id}/write-off`, { reason: 'Topilmadi' }))));
    expect(both.map(answer).sort()).toEqual([[200, null], [409, 'EXPENSE_ALREADY_WRITTEN_OFF']]);
    expect((await env.prisma.expense.findUniqueOrThrow({ where: { id } })).writtenOffReason).toBe('Topilmadi');
    expect(await env.prisma.auditLog.count({ where: { action: 'EXPENSE_WRITTEN_OFF', entityId: id } })).toBe(1);
    expect(avansAlert).toHaveBeenCalledTimes(1);
    expect(await expenseOf(W)).toBe(before + 30000);
  });
});

describe('Avans written off, or undone', () => {
  const giveAvans = async (reason: string) => {
    await w.admin.post('/api/expenses', { amount: 20000, reason, repayable: true, occurredAt: at(`${W}T11:30`).toISOString() });
    return avansOf(reason);
  };

  it('[m1] a return on an avans already written off says so in Uzbek', async () => {
    const r = await w.admin.call('POST', `/api/expenses/${await avansOf('Oshpazga avans')}/returns`, { amount: 1000 });
    expect(r.status).toBe(400);
    expect(r.body.error.message).toBe('Bu avans allaqachon hisobdan chiqarilgan');
  });

  it('[m2] writing off an undone avans answers that it was undone, not that it was written off', async () => {
    setClock(at(`${W}T11:30`));
    await w.relogin();
    const id = await giveAvans('Bekor avans');
    expect((await w.admin.call('POST', `/api/expenses/${id}/reverse`, { note: 'Xato yozildi' })).status).toBe(200);
    const before = await expenseOf(W);
    const r = await w.admin.call('POST', `/api/expenses/${id}/write-off`, { reason: 'Topilmadi' });
    expect(answer(r)).toEqual([409, 'AVANS_REVERSED']);
    expect(r.body.error.message).toBe('Bu avans bekor qilingan');
    expect(await env.prisma.auditLog.count({ where: { action: 'EXPENSE_WRITTEN_OFF', entityId: id } })).toBe(0);
    expect(await expenseOf(W)).toBe(before);
  });

  it('[m2] an avans undone after the pre-check but before the claim gets the same answer', async () => {
    const id = await giveAvans('Bekor avans 2');
    const original = expenseRepo.findById.bind(expenseRepo);
    let undone = false;
    const spy = vi.spyOn(expenseRepo, 'findById').mockImplementation(async (rowId: string, tx?: any) => {
      const row = await original(rowId, tx);
      if (!tx && rowId === id && !undone) {
        undone = true;
        expect((await w.admin.call('POST', `/api/expenses/${id}/reverse`, { note: 'Xato yozildi' })).status).toBe(200);
      }
      return row;
    });
    let r;
    try {
      r = await w.admin.call('POST', `/api/expenses/${id}/write-off`, { reason: 'Topilmadi' });
    } finally {
      spy.mockRestore();
    }
    expect(undone).toBe(true);
    expect(answer(r)).toEqual([409, 'AVANS_REVERSED']);
    expect(await env.prisma.auditLog.count({ where: { action: 'EXPENSE_WRITTEN_OFF', entityId: id } })).toBe(0);
  });
});

describe('Debt write-off', () => {
  it('[D14] messages the owner, naming the owner when the owner did it', async () => {
    setClock(at(`${W}T12:30`));
    await w.relogin();
    const salim = await debtOf('Salim aka');
    const r = await w.owner.call('POST', `/api/debts/${salim.id}/write-off`, { reason: 'Shahardan ketgan' });
    expect(r.status).toBe(200);
    expect(debtAlert).toHaveBeenCalledTimes(1);
    expect(debtAlert.mock.calls[0]![0]).toEqual({ debtorName: 'Salim aka', amount: '60000', reason: 'Shahardan ketgan', actorName: await nameOf('owner') });
  });

  it('[D14] two write-offs of one debt, both past the pre-check: one lands, one alert, one loss', async () => {
    debtAlert.mockClear();
    const juft = await debtOf('Juft');
    const before = await expenseOf(W);
    const both = await collide(debtRepo, juft.id, () => Promise.all([1, 2].map(() => w.admin.call('POST', `/api/debts/${juft.id}/write-off`, { reason: 'Shahardan ketgan' }))));
    expect(both.map(answer).sort()).toEqual([[200, null], [409, 'DEBT_ALREADY_WRITTEN_OFF']]);
    expect((await debtOf('Juft')).status).toBe('WRITTEN_OFF');
    expect(await env.prisma.auditLog.count({ where: { action: 'DEBT_WRITTEN_OFF', entityId: juft.id } })).toBe(1);
    expect(debtAlert).toHaveBeenCalledTimes(1);
    expect(await expenseOf(W)).toBe(before + 45000);
  });

  it('[D14] a debt written off, then partly paid, cannot be written off again, and says so in Uzbek', async () => {
    const ikki = await debtOf('Ikki marta');
    setClock(at(`${W}T13:00`));
    await w.relogin();
    expect((await w.admin.call('POST', `/api/debts/${ikki.id}/write-off`, { reason: 'Topilmadi' })).status).toBe(200);
    const stamped = (await debtOf('Ikki marta')).writtenOffAt;
    setClock(at(`${P}T10:00`));
    await w.relogin();
    const paid = await w.admin.call('POST', `/api/debts/${ikki.id}/repayments`, { amount: 5000, method: 'CASH' });
    expect({ status: paid.status, debt: paid.body.status, left: paid.body.remainingAmount }).toEqual({ status: 201, debt: 'WRITTEN_OFF', left: '40000' });
    const again = await w.admin.call('POST', `/api/debts/${ikki.id}/write-off`, { reason: 'Yana' });
    expect(answer(again)).toEqual([409, 'DEBT_ALREADY_WRITTEN_OFF']);
    expect(again.body.error.message).toBe('Bu qarz allaqachon hisobdan chiqarilgan');
    expect((await debtOf('Ikki marta')).writtenOffAt).toEqual(stamped);
    expect(await env.prisma.auditLog.count({ where: { action: 'DEBT_WRITTEN_OFF', entityId: ikki.id } })).toBe(1);
  });
});

// Karim aka (100 000, sold on S) is written off whole on W; Salim aka's write-off the same day is
// already booked, so every check below is a difference against a reading taken just before.
describe('Payment on an older write-off', () => {
  const profitOf = async (day: string) => n((await ledger(day)).money.foyda);
  const cashInOf = async (day: string) => n((await ledger(day)).money.kirim.naqd);
  const kassaOf = async (day: string) => n((await ledger(day)).money.kassa);
  const corrections = () => env.prisma.auditLog.findMany({ where: { action: 'DAY_CORRECTED' }, orderBy: { createdAt: 'asc' } });
  const pay = async (name: string, amount: number) => w.admin.call('POST', `/api/debts/${(await debtOf(name)).id}/repayments`, { amount, method: 'CASH' });
  const messagesDuring = async (fn: () => Promise<unknown>) => {
    const spy = vi.spyOn(env.svc.telegram, 'sendMessage');
    try {
      await fn();
      return spy.mock.calls.map((c) => String(c[0])).filter((t) => t.includes("O'tgan kun tuzatildi"));
    } finally {
      spy.mockRestore();
    }
  };

  it('[D24] a payment on an older write-off is Kirim that day, never its profit, and corrects the write-off day', async () => {
    setClock(at(`${W}T14:00`));
    await w.relogin();
    const karim = await debtOf('Karim aka');
    expect((await w.admin.call('POST', `/api/debts/${karim.id}/write-off`, { reason: 'Topilmadi' })).status).toBe(200);
    setClock(at(`${P}T12:00`));
    await w.relogin();
    const [cashP, kassaP, profitP, profitW, lossW, rows] = [await cashInOf(P), await kassaOf(P), await profitOf(P), await profitOf(W), await expenseOf(W), (await corrections()).length];
    let r: { status: number; body: any } | undefined;
    const messages = await messagesDuring(async () => { r = await pay('Karim aka', 40000); });
    expect(r!.status).toBe(201);
    // Kirim on P, not P's profit; W's loss 40 000 smaller and W's profit 40 000 bigger.
    expect(await cashInOf(P)).toBe(cashP + 40000);
    expect(await kassaOf(P)).toBe(kassaP + 40000); // a cash repayment raises Kassa
    expect(await profitOf(P)).toBe(profitP);
    expect(await profitOf(W)).toBe(profitW + 40000);
    expect(await expenseOf(W)).toBe(lossW - 40000);
    expect({ status: r!.body.status, left: r!.body.remainingAmount }).toEqual({ status: 'WRITTEN_OFF', left: '60000' });
    const all = await corrections();
    expect(all).toHaveLength(rows + 1);
    const row = all[all.length - 1]!;
    expect(row.entityId).toBe(W);
    expect(row.metadata).toMatchObject({ tradingDay: W, sourceEntityType: 'Debt', sourceEntityId: karim.id });
    expect((row.metadata as any).what).toBe("Hisobdan chiqarilgan qarz to'landi: Karim aka, 40 000 so'm (25.10.2026)");
    expect(messages).toHaveLength(1);
    expect(messages[0]).toContain('10.10.2026');
    expect(messages[0]).toContain('Karim aka');
    // The payment's own audit row is saved with the change.
    expect(await env.prisma.auditLog.count({ where: { action: 'DEBT_PAYMENT_RECORDED', entityId: karim.id } })).toBe(1);
    // W's NASIYA row keeps W's own figure: 100 000 original = 0 repaid by W's end + 100 000 written off (source:
    // debt-ledger-row.ts debtLedgerRow, as of the day's end). lossNow is the loss as it stands, 100 000 - 40 000 = 60 000
    // (source: write-off.service lossesForRange, the debt's remainingAmount), and it is what W's money.xarajat counts.
    const wReport = await env.svc.reports.daily(env.svc.time.tradingDayStart(W));
    const karimRow = wReport.debtLedger.find((d: any) => d.debtId === karim.id);
    expect(karimRow).toMatchObject({ status: 'WRITTEN_OFF', originalAmount: '100000', totalRepaid: '0', writtenOffAmount: '100000', lossNow: '60000' });
    const wLoss = (await writeOffService.lossesForRange(env.svc.time.tradingDayStart(W), env.svc.time.tradingDayStart(P)))
      .find((l: any) => l.id === karim.id);
    expect(n(karimRow!.lossNow)).toBe(n(wLoss!.amount));
    expect(n(wReport.ledger.lines.writeOffs.find((l: any) => l.id === karim.id)!.amount)).toBe(60000);
    // Kunlik moliya's Xarajat row keeps the current loss as its amount and names what was written off in its sub-line.
    expect(wReport.ledger.lines.writeOffs.find((l: any) => l.id === karim.id)).toMatchObject({ amount: '60000', writtenOffAmount: '100000' });
  });

  it("[D24] the written-off debt stays out of Qarz qoldig'i, and Qarzlar' open balances still add up to it", async () => {
    const list = await w.admin.call('GET', '/api/debts');
    const rows: any[] = Array.isArray(list.body) ? list.body : list.body.items ?? list.body.data ?? [];
    expect(rows.length).toBeGreaterThan(0);
    const open = rows.filter((d) => d.status === 'OPEN' || d.status === 'PARTIAL').reduce((sum, d) => sum + n(d.remainingAmount), 0);
    expect(n((await ledger(P)).debt.outstandingAsOfEod)).toBe(open);
  });

  it("[D24] paying the rest closes the debt and takes the write-off day's loss to 0", async () => {
    setClock(at(`${P}T13:00`));
    await w.relogin();
    const [profitW, rows] = [await profitOf(W), (await corrections()).length];
    const r = await pay('Karim aka', 60000);
    expect(r.status).toBe(201);
    expect({ status: r.body.status, left: r.body.remainingAmount }).toEqual({ status: 'PAID', left: '0' });
    expect(await profitOf(W)).toBe(profitW + 60000);
    expect((await corrections()).length).toBe(rows + 1);
    // Still listed on its write-off day with the loss now 0 (source: remainingAmount 0), the day's figure unchanged.
    const wReport = await env.svc.reports.daily(env.svc.time.tradingDayStart(W));
    const karimRow = wReport.debtLedger.find((d: any) => d.debtId === (r.body.id as string));
    expect(karimRow).toMatchObject({ status: 'WRITTEN_OFF', writtenOffAmount: '100000', lossNow: '0' });
  });

  it('[D24] a payment on the write-off own day is no correction', async () => {
    setClock(at(`${P}T13:30`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 1]], { payments: [{ method: 'DEBT', amount: 45000 }], debt: { debtorName: 'Bir kun' } });
    setClock(at(`${P}T14:00`));
    await w.relogin();
    const bir = await debtOf('Bir kun');
    expect((await w.admin.call('POST', `/api/debts/${bir.id}/write-off`, { reason: 'Topilmadi' })).status).toBe(200);
    const rows = (await corrections()).length;
    setClock(at(`${P}T15:00`));
    await w.relogin();
    expect((await pay('Bir kun', 10000)).status).toBe(201);
    expect((await corrections()).length).toBe(rows);
    // 45 000 written off, 10 000 paid back the same day: P's only loss is 35 000.
    expect(await expenseOf(P)).toBe(35000);
  });

  // Written off at 14:00, 40 000 paid at 18:00 the same trading day (Q), 100 000 debt:
  //   write-off amount (what was taken off, Qarzlar's writtenOffAmount)      = 100 000 (nothing paid before 14:00)
  //   unpaid now / as of Q's end = 100 000 - 40 000                          =  60 000
  // Each of the three payloads carries the pair under its own names: Hisobot's debt row `writtenOffAtWriteOff` +
  // `writtenOffAmount` (as of the day's end), Kunlik moliya's write-off row `writtenOffAmount` + `amount` (the loss, what
  // Xarajat counts), Qarzlar' item `writtenOffAmount` + `lossNow`.
  it('[W1] written off at 14:00, 40 000 paid at 18:00 the same day: all three payloads carry 100 000 and 60 000', async () => {
    const Q = '2026-10-26';
    setClock(at(`${Q}T13:00`));
    await w.relogin();
    await sale(w, w.w1, [[w.items.osh, 2], [w.items.choy, 2]], { payments: [{ method: 'DEBT', amount: 100000 }], debt: { debtorName: 'Bir kunda' } });
    setClock(at(`${Q}T14:00`));
    await w.relogin();
    const debt = await debtOf('Bir kunda');
    expect((await w.admin.call('POST', `/api/debts/${debt.id}/write-off`, { reason: 'Topilmadi' })).status).toBe(200);
    setClock(at(`${Q}T18:00`));
    await w.relogin();
    expect((await pay('Bir kunda', 40000)).status).toBe(201);

    const report = await env.svc.reports.daily(env.svc.time.tradingDayStart(Q));
    const hisobot = report.debtLedger.find((d: any) => d.debtId === debt.id);
    expect(hisobot).toMatchObject({ status: 'WRITTEN_OFF', writtenOffAtWriteOff: '100000', writtenOffAmount: '60000' });

    const finance = await w.admin.get(`/api/finance/daily?date=${Q}`);
    const kunlik = finance.writeOffs.find((l: any) => l.id === debt.id);
    expect(kunlik).toMatchObject({ amount: '60000', writtenOffAmount: '100000' });

    const qarzlar = (await w.admin.call('GET', '/api/debts')).body;
    const item = (Array.isArray(qarzlar) ? qarzlar : qarzlar.items ?? qarzlar.data).find((d: any) => d.id === debt.id);
    expect(item).toMatchObject({ writtenOffAmount: '100000', lossNow: '60000' });
  });
});
