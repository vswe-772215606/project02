/* eslint-disable @typescript-eslint/no-explicit-any */
// Xizmat haqi is the waiter's pay (money rules D16, D25): a payout is recorded,
// a negative one is cash taken back, and Maoshlar gives each waiter's month.
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { at, boot, buildWorld, moneyWords, n, sale, setClock, type Env, type World } from './harness';

let env: Env;
let w: World;
const cash = (amount: number) => ({ payments: [{ method: 'CASH', amount }] });

async function clock(local: string) {
  setClock(at(local));
  await w.relogin(); // sessions last hours
}
const pay = (body: Record<string, unknown>) => w.admin.call('POST', '/api/finance/waiter-payouts', body);
const month = async (m: string) => {
  const r = await w.admin.get(`/api/finance/waiter-pay?month=${m}`);
  return { r, by: Object.fromEntries(r.waiters.map((x: any) => [x.waiterName, x])) as Record<string, any> };
};
const figures = (x: any) => ({ orderCount: x.orderCount, earned: n(x.earned), paid: n(x.paid), owed: n(x.owed) });

beforeAll(async () => {
  process.env.TZ = 'UTC';
  setClock(at('2026-09-28T09:00'));
  env = await boot('waiter-pay');
  w = await buildWorld(env.base);
  await env.prisma.setting.upsert({
    where: { key: 'waiter_pay_since' },
    update: { value: '2026-09-01' },
    create: { key: 'waiter_pay_since', value: '2026-09-01' },
  });
  await env.svc.settings.loadAll();

  await clock('2026-09-28T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000)); // Aziz, 10 000
  await clock('2026-10-01T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 2]], cash(55000)); // Aziz, 10 000
  await clock('2026-10-01T13:00');
  await sale(w, w.w2, [[w.items.osh, 1], [w.items.xizmat, 4]], { payments: [{ method: 'CARD', amount: 65000 }] }); // Bekzod, 20 000
  await clock('2026-10-05T12:00');
  await sale(w, w.w1, [[w.items.osh, 1], [w.items.xizmat, 3]], cash(60000)); // Aziz, 15 000
});

afterAll(async () => {
  await env.close();
});

describe('Waiter pay', () => {
  it('[issue 6][D16] a payout of Xizmat haqi to a waiter is recorded', async () => {
    await clock('2026-10-05T18:00');
    const r = await pay({ waiterId: w.waiterIds.w1, amount: 10000, note: 'Avans' });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ amount: '10000', note: 'Avans', waiterName: 'Aziz' });
    const audit = await env.prisma.auditLog.findMany({ where: { action: 'WAITER_PAYOUT_RECORDED' as any } });
    expect(audit).toHaveLength(1);
    expect(audit[0]!.metadata).toMatchObject({ waiterId: w.waiterIds.w1, amount: '10000' });
  });

  it("[D25] Maoshlar gives each waiter's month: Ishlagan, Berilgan, Qoldiq", async () => {
    const oct = await month('2026-10');
    expect(figures(oct.by.Aziz)).toEqual({ orderCount: 2, earned: 25000, paid: 10000, owed: 25000 });
    expect(figures(oct.by.Bekzod)).toEqual({ orderCount: 1, earned: 20000, paid: 0, owed: 20000 });
    expect(figures(oct.r.totals)).toEqual({ orderCount: 3, earned: 45000, paid: 10000, owed: 45000 });
    expect(oct.r.since).toBe('2026-09-01');
    expect(oct.by.Aziz.payouts).toHaveLength(1);
    const sep = await month('2026-09');
    expect(figures(sep.by.Aziz)).toMatchObject({ earned: 10000, paid: 0, owed: 25000 });

    const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
    const owed = Object.fromEntries((await waiterPayService.owedByWaiter()).map((x) => [x.waiterName, x.owed]));
    expect(owed).toEqual({ Aziz: '25000', Bekzod: '20000' });
  });

  it('[D16] partial payouts and an avans beyond what was earned both work', async () => {
    await clock('2026-10-31T20:00');
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 15000 })).status).toBe(201);
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 20000 })).status).toBe(201);
    const oct = await month('2026-10');
    expect(figures(oct.by.Aziz)).toMatchObject({ paid: 45000, owed: -10000 });
  });

  it('[D16] cash taken back is a negative payout', async () => {
    await clock('2026-10-31T20:30');
    const r = await pay({ waiterId: w.waiterIds.w1, amount: -10000, note: 'Qaytarib oldi' });
    expect(r.status).toBe(201);
    const oct = await month('2026-10');
    expect(figures(oct.by.Aziz)).toMatchObject({ paid: 35000, owed: 0 });
  });

  it('[D16] a payout lowers Kassa and leaves Xarajat and Foyda alone', async () => {
    // 2026-10-31 holds three Aziz payouts so far: 15 000 + 20 000 - 10 000 = 25 000 of naqd Chiqim, Kassa -25 000.
    const day = '2026-10-31';
    const read = async () => {
      const l = await env.svc.reports.dailyLedger(day);
      return {
        cashOut: n(l.cashflow.cashOut), drawerMovement: n(l.cashflow.drawerMovement), money: moneyWords(l.money),
        operatingExpense: n(l.pnl.operatingExpense), profit: n(l.pnl.profit), realCashIn: n(l.cashflow.realCashIn),
        waiterPayouts: n(l.outflow.waiterPayouts), rows: l.lines.waiterPayouts.length,
      };
    };
    const before = await read();
    expect(before).toMatchObject({ cashOut: 25000, drawerMovement: -25000, waiterPayouts: 25000, rows: 3 });
    expect(before.money).toMatchObject({ chiqim: { naqd: 25000, karta: 0, jami: 25000 }, kassa: -25000, xarajat: 0, foyda: 0 });

    await clock('2026-10-31T21:00');
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 5000 })).status).toBe(201);
    const after = await read();
    expect({
      cashOut: after.cashOut - before.cashOut, drawerMovement: after.drawerMovement - before.drawerMovement,
      naqd: after.money.chiqim.naqd - before.money.chiqim.naqd, jami: after.money.chiqim.jami - before.money.chiqim.jami,
      kassa: after.money.kassa - before.money.kassa, xarajat: after.money.xarajat - before.money.xarajat,
      foyda: after.money.foyda - before.money.foyda, operatingExpense: after.operatingExpense - before.operatingExpense,
      profit: after.profit - before.profit, realCashIn: after.realCashIn - before.realCashIn,
    }).toEqual({ cashOut: 5000, drawerMovement: -5000, naqd: 5000, jami: 5000, kassa: -5000, xarajat: 0, foyda: 0, operatingExpense: 0, profit: 0, realCashIn: 0 });
    expect(after.waiterPayouts).toBe(30000); // 15 000 + 20 000 - 10 000 + 5 000
    expect(after.rows).toBe(4);
  });

  it('control: the day, the month and the period agree on a payout day', async () => {
    const day = '2026-10-31';
    const ownerDay = (await w.owner.get(`/api/reports/daily?date=${day}`)).ledger;
    const adminDay = await w.admin.get(`/api/finance/daily?date=${day}`);
    const row = (await w.owner.get('/api/reports/monthly?month=2026-10')).daily.find((r: any) => r.date === day);
    const period = await w.owner.get(`/api/reports/summary?from=${day}&to=${day}`);
    const words = moneyWords(ownerDay.money);
    expect(words).toMatchObject({ chiqim: { naqd: 30000, jami: 30000 }, kassa: -30000, xarajat: 0, foyda: 0 });
    expect({ admin: moneyWords(adminDay.ledger.money), row: moneyWords(row.money), period: moneyWords(period.money) })
      .toEqual({ admin: words, row: words, period: words });
    expect(n(adminDay.drawer.movement)).toBe(words.kassa);
    // No card that day: the cash-basis net of the month's row and the period's Farq are the drawer movement.
    expect(n(row.results.cashflowBasedNet)).toBe(n(ownerDay.cashflow.drawerMovement));
    expect(n(period.cash.farq)).toBe(n(ownerDay.cashflow.drawerMovement));
    expect({ owner: n(ownerDay.pnl.profit), row: n(row.pnl.profit), period: n(period.pnl.profit), money: words.foyda }).toEqual({ owner: 0, row: 0, period: 0, money: 0 });
    // The payout total travels beside `money` on all three.
    expect([n(ownerDay.outflow.waiterPayouts), n(row.waiterPayouts), n(period.waiterPayouts)]).toEqual([30000, 30000, 30000]);
  });

  it('[D16] a payout taken back raises Kassa again, on the day, the month and the period', async () => {
    const day = '2026-10-31';
    const kassa = async () => ({
      day: n((await env.svc.reports.dailyLedger(day)).money.kassa),
      month: n((await w.owner.get('/api/reports/monthly?month=2026-10')).totals.money.kassa),
      period: n((await w.owner.get(`/api/reports/summary?from=2026-10-01&to=${day}`)).money.kassa),
    });
    const before = await kassa();
    await clock('2026-10-31T21:30');
    expect((await pay({ waiterId: w.waiterIds.w1, amount: -5000, note: 'Qaytarib oldi' })).status).toBe(201);
    const after = await kassa();
    expect({ day: after.day - before.day, month: after.month - before.month, period: after.period - before.period }).toEqual({ day: 5000, month: 5000, period: 5000 });
  });

  it('[D11] a payout at 03:00 on 1 November belongs to October', async () => {
    await clock('2026-11-01T03:00');
    expect((await pay({ waiterId: w.waiterIds.w2, amount: 20000 })).status).toBe(201);
    const oct = await month('2026-10');
    expect(figures(oct.by.Bekzod)).toMatchObject({ paid: 20000, owed: 0 });
    const nov = await month('2026-11');
    expect(n(nov.by.Bekzod.paid)).toBe(0);
  });

  it('[D16] every breakdown of Chiqim carries Ofitsiantlarga berildi and still adds up', async () => {
    // 2026-10-31 now holds 15 000 + 20 000 - 10 000 + 5 000 - 5 000 (Aziz) + 20 000 (Bekzod, 03:00 on 1 Nov) = 45 000
    // of payouts, and no expense: Chiqim 45 000.
    const day = '2026-10-31';
    const anchor = env.svc.time.tradingDayStart(day);
    const amount = (msg: string, label: string) => {
      const hit = msg.match(new RegExp(`${label}: <b>(-?[\\d ]+)</b>`));
      return hit ? Number(hit[1]!.replace(/ /g, '')) : null;
    };
    const ledger = await env.svc.reports.dailyLedger(day);
    expect([n(ledger.money.chiqim.jami), n(ledger.outflow.waiterPayouts)]).toEqual([45000, 45000]);

    // /xarajatlar: Kiritilgan - Bekor qilingan + Ofitsiantlarga berildi = Chiqim.
    const expenses: string = await env.svc.telegram.buildExpensesMessage(day);
    expect({ kiritilgan: amount(expenses, 'Kiritilgan'), payouts: amount(expenses, 'Ofitsiantlarga berildi'), chiqim: amount(expenses, 'Chiqim') })
      .toEqual({ kiritilgan: 0, payouts: 45000, chiqim: 45000 });
    expect(expenses).toContain('Naqd: 45 000 so\'m · Karta: 0 so\'m');

    // /bugun, /umumiy and /oylik: the row sits under Chiqim with the ledger's figure.
    const daily: string = env.svc.telegram.formatReportMessage(anchor, await env.svc.reports.daily(anchor));
    const summary: string = env.svc.telegram.formatSummaryMessage(await env.svc.reports.summary({ from: anchor, to: anchor }));
    const monthly: string = env.svc.telegram.formatMonthlyMessage(await env.svc.reports.monthly(anchor));
    // The month also holds Aziz's 10 000 of 5 Oct: 10 000 + 45 000 = 55 000.
    for (const [name, msg, total] of [['bugun', daily, 45000], ['umumiy', summary, 45000], ['oylik', monthly, 55000]] as const) {
      expect(amount(msg, 'Ofitsiantlarga berildi'), name).toBe(total);
      expect(amount(msg, 'Chiqim'), name).toBe(total);
      // /bugun and /oylik show payouts as their own marked line, never a lone bullet under Chiqim or Naqd.
      if (name !== 'umumiy') {
        expect(msg, name).toContain("so'm (Chiqim tarkibida)");
        expect(msg, name).not.toContain('• Ofitsiantlarga berildi');
      }
    }
  });

  it("[PRD 14 G3] a payout is whole so'm, not zero, and only to a waiter", async () => {
    const before = await env.prisma.waiterPayout.count();
    for (const amount of [0, 1000.5, '1 000']) {
      const r = await pay({ waiterId: w.waiterIds.w1, amount });
      expect(r.status, `amount ${JSON.stringify(amount)}`).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION');
    }
    const adminId = (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).id;
    const notWaiter = await pay({ waiterId: adminId, amount: 1000 });
    expect(notWaiter.status).toBe(400);
    expect(notWaiter.body.error.message).toBe('Maosh faqat ofitsiantga beriladi');
    expect((await pay({ waiterId: 'no-such-user', amount: 1000 })).status).toBe(404);
    expect(await env.prisma.waiterPayout.count()).toBe(before);
  });

  it('[D18] a waiter can neither read nor record payouts', async () => {
    expect((await w.w1.call('GET', '/api/finance/waiter-pay')).status).toBe(403);
    expect((await w.w1.call('POST', '/api/finance/waiter-payouts', { waiterId: w.waiterIds.w1, amount: 1000 })).status).toBe(403);
  });
});

describe('waiter_pay_since that cannot be read', () => {
  const setSince = async (value: string) => {
    await env.prisma.setting.update({ where: { key: 'waiter_pay_since' }, data: { value } });
    await env.svc.settings.loadAll();
  };
  // A payout dated BEFORE the start (30 Sep, Aziz 7 000): Qoldiq counts earnings and payouts from the same
  // start, so it must not lower Qoldiq; the month it falls in (September) still shows it as Berilgan.
  let early: { id: string };
  beforeAll(async () => {
    early = await env.prisma.waiterPayout.create({
      data: {
        waiterId: w.waiterIds.w1,
        createdById: (await env.prisma.user.findFirstOrThrow({ where: { username: 'admin' } })).id,
        amount: 7000,
        note: 'Sentabrdagi avans',
        paidAt: at('2026-09-30T12:00'),
      },
    });
  });
  afterAll(async () => {
    await env.prisma.waiterPayout.delete({ where: { id: early.id } });
    await setSince('2026-09-01');
  });

  it.each([['empty', ''], ['malformed', '2026-13-45'], ['not a date', 'abc']])(
    '[D25] a %s value counts from the first day of the current trading month, warns once, never from 2000',
    async (_name, value) => {
      await clock('2026-10-31T20:00');
      await setSince(value);
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
      try {
        const first = await month('2026-10');
        expect(first.r.since).toBe('2026-10-01');
        // Aziz: earned since 1 Oct 10 000 + 15 000 = 25 000; payouts since 1 Oct 10 000 + 15 000 + 20 000 - 10 000
        // = 35 000 (the 7 000 of 30 Sep is excluded); Qoldiq = 25 000 - 35 000 = -10 000. Bekzod: 20 000 - 20 000 = 0.
        expect(n(first.by.Aziz.owed)).toBe(-10000);
        expect(n(first.by.Bekzod.owed)).toBe(0);
        // The same figures as an explicit first-of-month value: September's earnings and payouts are not counted.
        await setSince('2026-10-01');
        const explicit = await month('2026-10');
        expect(figures(first.by.Aziz)).toEqual(figures(explicit.by.Aziz));
        expect(figures(first.r.totals)).toEqual(figures(explicit.r.totals));
        // The month's own Berilgan stays the month's payouts: September holds the 7 000.
        expect(n((await month('2026-09')).by.Aziz.paid)).toBe(7000);
        const { waiterPayService } = await import('../src/main/server/services/waiter-pay.service');
        expect(Object.fromEntries((await waiterPayService.owedByWaiter()).map((x) => [x.waiterName, x.owed]))).toEqual({ Aziz: '-10000' });
        await setSince(value);
        await month('2026-10');
        const mine = warn.mock.calls.filter((c) => String(c[0]).includes('waiter_pay_since'));
        expect(mine).toHaveLength(1);
      } finally {
        warn.mockRestore();
      }
    },
  );

  it('[D25] with a valid start Qoldiq also ignores a payout dated before it', async () => {
    await clock('2026-10-31T20:00');
    await setSince('2026-10-01');
    const oct = await month('2026-10');
    expect(n(oct.by.Aziz.owed)).toBe(-10000);
    await setSince('2026-09-01'); // start earlier: the 7 000 now counts, and so do September's earnings
    const sep = await month('2026-10');
    expect(n(sep.by.Aziz.owed)).toBe(-7000); // earned 35 000 - paid (35 000 + 7 000)
  });
});

describe('the owner moves the start of Qoldiq (waiter_pay_since)', () => {
  const setting = (who: 'owner' | 'admin', value: string) =>
    w[who].call('PATCH', '/api/settings', { key: 'waiter_pay_since', value });
  afterAll(async () => {
    await env.prisma.setting.update({ where: { key: 'waiter_pay_since' }, data: { value: '2026-09-01' } });
    await env.svc.settings.loadAll();
  });

  it('OWNER reads it and sets it; the change is audited and Qoldiq follows the new start', async () => {
    await clock('2026-10-31T20:00');
    expect((await w.owner.get('/api/settings')).waiter_pay_since).toBe('2026-09-01');
    const before = n((await month('2026-10')).by.Aziz.owed);

    const r = await setting('owner', '2026-10-05');
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ key: 'waiter_pay_since', value: '2026-10-05' });
    const viaApi = await month('2026-10');
    expect(viaApi.r.since).toBe('2026-10-05');
    const audit = await env.prisma.auditLog.findFirst({
      where: { action: 'SETTINGS_CHANGED', entityId: 'waiter_pay_since' },
      orderBy: { createdAt: 'desc' },
    });
    expect(audit?.metadata).toMatchObject({ key: 'waiter_pay_since', value: '2026-10-05' });

    // The same start stored straight in the table gives the same Qoldiq: the API changed the rule's input, nothing else.
    await env.prisma.setting.update({ where: { key: 'waiter_pay_since' }, data: { value: '2026-10-05' } });
    await env.svc.settings.loadAll();
    const direct = await month('2026-10');
    expect(figures(viaApi.by.Aziz)).toEqual(figures(direct.by.Aziz));
    expect(figures(viaApi.r.totals)).toEqual(figures(direct.r.totals));
    // Aziz's 10 000 of 1 Oct is before the new start, so his Qoldiq is lower than from 1 Sep.
    expect(n(viaApi.by.Aziz.owed)).not.toBe(before);
  });

  it('ADMIN cannot change it (403); it stays as it was', async () => {
    await clock('2026-10-31T20:00');
    const r = await setting('admin', '2026-10-01');
    expect(r.status).toBe(403);
    expect((await month('2026-10')).r.since).toBe('2026-10-05');
  });

  it.each([['a future trading day', '2026-11-01'], ['an impossible date', '2026-02-30'], ['not a date', 'kecha'], ['empty', '']])(
    '%s is refused with 400 and nothing changes',
    async (_name, value) => {
      await clock('2026-10-31T20:00');
      const audits = await env.prisma.auditLog.count({ where: { action: 'SETTINGS_CHANGED', entityId: 'waiter_pay_since' } });
      const r = await setting('owner', value);
      expect(r.status).toBe(400);
      expect(r.body.error.code).toBe('VALIDATION');
      expect((await month('2026-10')).r.since).toBe('2026-10-05');
      expect(await env.prisma.auditLog.count({ where: { action: 'SETTINGS_CHANGED', entityId: 'waiter_pay_since' } })).toBe(audits);
    },
  );

  it("today's trading day is allowed (at 02:00 that is still the evening before)", async () => {
    await clock('2026-11-01T02:00'); // trading day 2026-10-31
    expect((await setting('owner', '2026-11-01')).status).toBe(400);
    expect((await setting('owner', '2026-10-31')).status).toBe(200);
  });
});

describe("Chiqimlar' Chiqim (D17)", () => {
  it("[D17] on a payout day Chiqimlar's Chiqim is the ledger's Chiqim", async () => {
    // 2026-11-02: an ordinary 12 000 naqd expense and a 5 000 payout to Aziz. Chiqim = 12 000 + 5 000 = 17 000.
    await clock('2026-11-02T12:00');
    expect((await w.admin.call('POST', '/api/expenses', { amount: 12000, reason: 'Gaz', occurredAt: at('2026-11-02T11:00').toISOString() })).status).toBe(201);
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 5000 })).status).toBe(201);
    const day = '2026-11-02';
    const admin = await w.admin.get(`/api/finance/daily?date=${day}`);
    const owner = await w.owner.get(`/api/reports/daily?date=${day}`);
    expect(admin.ledger.money.chiqim.jami).toBe('17000'); // what the Chiqimlar tile now reads
    expect(owner.ledger.money.chiqim.jami).toBe(admin.ledger.money.chiqim.jami);
    // The expense totals stay expense-only: the payout is not counted twice.
    const list = await w.admin.get(`/api/expenses?date=${day}`);
    expect(list.totals.cashOut).toBe('12000');
    expect(admin.ledger.lines.waiterPayouts).toHaveLength(1);
    expect(admin.ledger.lines.waiterPayouts[0]).toMatchObject({ waiterName: 'Aziz', amount: '5000' });
  });

  it("[D16][D17] Kunlik moliya's three parts of naqd Chiqim add up: Mahsulot xaridi + Ofitsiantlarga berildi + Boshqa", async () => {
    // 2026-11-03: a Keldi of osh paid 30 000 naqd, a plain 12 000 naqd expense, 8 000 paid to Aziz.
    // Chiqim (naqd) = 30 000 + 8 000 + 12 000 = 50 000. Boshqa is built from expense rows only, so it holds
    // the 12 000 and never the payout.
    await clock('2026-11-03T10:00');
    expect((await w.admin.call('POST', `/api/stock/${w.items.osh}/restock`, { qty: 2, paidUzs: 30000 })).status).toBe(201);
    setClock(at('2026-11-03T10:30')); // the expense is entered at its own moment: never dated later than now
    expect((await w.admin.call('POST', '/api/expenses', { amount: 12000, reason: 'Gaz', occurredAt: at('2026-11-03T10:30').toISOString() })).status).toBe(201);
    expect((await pay({ waiterId: w.waiterIds.w1, amount: 8000 })).status).toBe(201);
    const d = await w.admin.get('/api/finance/daily?date=2026-11-03');
    const parts = {
      mahsulotXaridi: n(d.outflow.cashOutNaqdIngredient),
      ofitsiantlarga: n(d.ledger.outflow.waiterPayouts),
      boshqa: n(d.outflow.cashOutNaqdOther),
    };
    expect(parts, JSON.stringify(d.outflow)).toEqual({ mahsulotXaridi: 30000, ofitsiantlarga: 8000, boshqa: 12000 });
    expect(parts.mahsulotXaridi + parts.ofitsiantlarga + parts.boshqa).toBe(n(d.money.chiqim.naqd));
    expect(n(d.money.chiqim.naqd)).toBe(50000);
  });

  it('[D16] on a day whose net payout is negative the three parts still add up to naqd Chiqim', async () => {
    // 2026-11-04: a 20 000 naqd expense and 6 000 taken back from Aziz. Chiqim (naqd) = 0 + (-6 000) + 20 000 = 14 000.
    await clock('2026-11-04T10:00');
    expect((await w.admin.call('POST', '/api/expenses', { amount: 20000, reason: 'Svet', occurredAt: at('2026-11-04T09:30').toISOString() })).status).toBe(201);
    expect((await pay({ waiterId: w.waiterIds.w1, amount: -6000, note: 'Qaytardi' })).status).toBe(201);
    const d = await w.admin.get('/api/finance/daily?date=2026-11-04');
    const parts = [n(d.outflow.cashOutNaqdIngredient), n(d.ledger.outflow.waiterPayouts), n(d.outflow.cashOutNaqdOther)];
    expect(parts).toEqual([0, -6000, 20000]);
    expect(parts.reduce((a, b) => a + b, 0)).toBe(n(d.money.chiqim.naqd));
    expect(n(d.money.chiqim.naqd)).toBe(14000);
  });
});
