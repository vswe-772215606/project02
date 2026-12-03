import { ExpensePaymentMethod, ExpenseStatus, Prisma } from '@prisma/client';
import { Errors } from '../lib/errors';
import { expenseContribution } from '../lib/expense-contribution';
import { getPrisma } from '../lib/prisma';
import { expenseRepo } from '../repositories/expense.repo';
import { stockEntryRepo } from '../repositories/stockEntry.repo';
import { userRepo } from '../repositories/user.repo';
import { auditService } from './audit.service';
import { alertService } from './alert.service';
import { writeOffService } from './write-off.service';
import { stockService } from './stock.service';
import { flushDeferredEmits, withEmitContext } from '../lib/socket-events';
import { expenseDayRule, isCorrectionRow, isCountedMoment, isLaterThanNow } from '../lib/expense-day';
import { dayCloseRepo } from '../repositories/dayClose.repo';
import { formatUZS } from '../lib/format';
import { tradingDayOf, tradingDayRangeAt } from '../lib/time';
import { dayCorrectionService } from './day-correction.service';
import {
  categoryOfKind,
  countsAsXarajat,
  FOOD_PURCHASE_CATEGORY_ID,
  kindOfCategory,
  kindTag,
  mayBeRepayable,
  OWNER_DRAW_CATEGORY_ID,
  type ExpenseKind,
} from '../lib/expense-kind';

type Tx = Prisma.TransactionClient;

// A Keldi purchase, or a Chiqim filed as Mahsulot xaridi, is tan narx when the
// dish sells — never Xarajat. The category stays in the cash figures.
// Cash the owner takes (Egasi oldi) is the same: it leaves the till and is never Xarajat.
// The kinds and their categories live in lib/expense-kind.
const INGREDIENT_EXPENSE_CATEGORY_ID = FOOD_PURCHASE_CATEGORY_ID;

function decimalToString(value: Prisma.Decimal | null | undefined): string {
  return (value ?? new Prisma.Decimal(0)).toFixed(0);
}

function signedAmount(status: ExpenseStatus, amount: Prisma.Decimal): Prisma.Decimal {
  if (status === ExpenseStatus.REVERSAL) {
    return amount.negated();
  }
  return amount;
}

type RepayStatus = 'NOT_REPAYABLE' | 'PENDING' | 'PARTIAL' | 'RETURNED' | 'WRITTEN_OFF' | 'CANCELLED';

function repayStatus(item: NonNullable<Awaited<ReturnType<typeof expenseRepo.findById>>>): RepayStatus {
  if (!item.repayable) return 'NOT_REPAYABLE';
  // An undone avans is owed back by nobody: never open, whatever its returns say.
  if (item.status !== ExpenseStatus.ACTIVE) return 'CANCELLED';
  if (item.writtenOffAt) return 'WRITTEN_OFF';
  const returns = item.returns ?? [];
  const returned = returns.reduce((sum, r) => sum.plus(r.amount), new Prisma.Decimal(0));
  if (returned.gte(item.amount)) return 'RETURNED';
  if (returned.gt(0)) return 'PARTIAL';
  return 'PENDING';
}

/** The ids among `ids` that are a Keldi payment: one query for the whole page. */
function keldiIdsOf(ids: string[]) {
  return stockEntryRepo.expenseIdsWithEntry(ids);
}

/** What the list needs to say whether a row is a correction and whether undoing it now needs the flag. */
type CorrectionContext = { today: string; closedAts: Date[] };

/** Counts made after `since`: every row of the page was written after its own moment, so none is missed. */
async function correctionContext(since: Date): Promise<CorrectionContext> {
  return { today: tradingDayOf(new Date()), closedAts: await dayCloseRepo.closedAtsAfter(since) };
}

function mapExpense(item: Awaited<ReturnType<typeof expenseRepo.findById>>, keldiIds: Set<string>, ctx: CorrectionContext) {
  if (!item) {
    return null;
  }

  const returns = item.returns ?? [];
  const returnedTotal = returns.reduce((sum, r) => sum.plus(r.amount), new Prisma.Decimal(0));
  const remainingAmount = item.repayable
    ? Prisma.Decimal.max(item.amount.minus(returnedTotal), new Prisma.Decimal(0))
    : null;

  return {
    id: item.id,
    categoryId: item.categoryId,
    categoryName: item.category.name,
    amount: decimalToString(item.amount),
    signedAmount: decimalToString(signedAmount(item.status, item.amount)),
    reason: item.reason,
    note: item.note,
    occurredAt: item.occurredAt.toISOString(),
    status: item.status,
    paymentMethod: item.paymentMethod,
    reversedExpenseId: item.reversedExpenseId,
    purchaseId: item.purchaseId,
    repayable: item.repayable,
    repayStatus: repayStatus(item),
    remainingAmount: remainingAmount ? decimalToString(remainingAmount) : null,
    returnedTotal: item.repayable ? decimalToString(returnedTotal) : null,
    writtenOffAt: item.writtenOffAt ? item.writtenOffAt.toISOString() : null,
    writtenOffReason: item.writtenOffReason,
    writtenOffById: item.writtenOffById,
    writtenOffByName: item.writtenOffBy?.fullName ?? null,
    returns: returns.map((r) => ({
      id: r.id,
      amount: decimalToString(r.amount),
      receivedAt: r.receivedAt.toISOString(),
      receivedById: r.receivedById,
      receivedByName: r.receivedBy.fullName,
      note: r.note,
      createdAt: r.createdAt.toISOString(),
    })),
    createdById: item.createdById,
    createdByName: item.createdBy.fullName,
    createdAt: item.createdAt.toISOString(),
    tradingDay: tradingDayOf(item.occurredAt),
    isCorrection: isCorrectionRow({ occurredAt: item.occurredAt, createdAt: item.createdAt, closedAts: ctx.closedAts }),
    // The same pure helper the create/undo guard uses: a past day, or a moment before the latest count.
    needsCorrection: isCountedMoment({
      day: tradingDayOf(item.occurredAt),
      today: ctx.today,
      pastDayClosed: tradingDayOf(item.occurredAt) < ctx.today,
      at: item.occurredAt,
      latestCloseAt: ctx.closedAts.length > 0 ? (ctx.closedAts[ctx.closedAts.length - 1] ?? null) : null,
    }),
    isFoodPurchase: item.categoryId === FOOD_PURCHASE_CATEGORY_ID,
    // OPERATING (Xarajat), FOOD_PURCHASE (Mahsulot xaridi) or OWNER_DRAW (Egasi oldi).
    kind: kindOfCategory(item.categoryId),
    // A real Keldi payment: the expense a stock entry points at (what undoing it takes back).
    isKeldi: keldiIds.has(item.id),
  };
}

/** One expense with its Keldi flag (a single extra lookup). */
async function mapOne(item: Awaited<ReturnType<typeof expenseRepo.findById>>) {
  if (!item) return null;
  return mapExpense(item, await keldiIdsOf([item.id]), await correctionContext(item.occurredAt));
}

export type ExpenseRowKind = 'ACTIVE' | 'CANCELLED_SAME_DAY' | 'UNDONE_LATER' | 'EARLIER_DAY_UNDO';

type MappedExpense = NonNullable<ReturnType<typeof mapExpense>>;

/**
 * The Chiqimlar tiles over a list of mapped rows, exact (Decimal): the entries' sum, the avans still
 * owed back now (an open row's `remainingAmount`) and the undo rows' amounts.
 */
function listTotals(rows: MappedExpense[]): { net: string; pendingAvans: string; reversed: string } {
  let net = new Prisma.Decimal(0);
  let pendingAvans = new Prisma.Decimal(0);
  let reversed = new Prisma.Decimal(0);
  for (const row of rows) {
    net = net.plus(row.signedAmount);
    if (row.repayStatus === 'PENDING' || row.repayStatus === 'PARTIAL') pendingAvans = pendingAvans.plus(row.remainingAmount ?? '0');
    if (row.status === ExpenseStatus.REVERSAL) reversed = reversed.plus(row.amount);
  }
  return { net: decimalToString(net), pendingAvans: decimalToString(pendingAvans), reversed: decimalToString(reversed) };
}

export const expenseService = {
  async listCategories() {
    return expenseRepo.listCategories();
  },

  async listByDate(date: Date, opts: { excludeCategoryIds?: string[] } = {}) {
    const { start, end } = tradingDayRangeAt(date);
    return this.summaryForRange(start, end, opts);
  },

  /** The expense summary over the half-open window [start, end); a trading day is one such window. */
  async summaryForRange(start: Date, end: Date, opts: { excludeCategoryIds?: string[] } = {}) {
    const allItems = await expenseRepo.listForRange(start, end);
    // Optional category filter — used by finance.dailyForAdmin to keep
    // ingredient-purchase Expense rows out of the operating-expense numbers
    // (they're displayed in their own "Xaridlar" block to avoid double-count
    // against COGS).
    const exclude = new Set(opts.excludeCategoryIds ?? []);
    const items = exclude.size > 0
      ? allItems.filter((item) => !exclude.has(item.categoryId))
      : allItems;
    let gross = new Prisma.Decimal(0);
    let reversal = new Prisma.Decimal(0);

    // Same-day reversal: only REVERSAL rows whose ORIGINAL expense also occurred
    // on this day. Cross-day reversals (e.g. deleting a prior-day ingredient
    // purchase — the REVERSAL row is stamped today but the original cash left on
    // an earlier day) must NOT reduce today's cash-out, otherwise the drawer
    // shows a phantom inflow. The original is "same-day" iff it appears in this
    // day's fetched list. See docs/MOLIYA_KASSA_HISOBLASH_XATOSI.md.
    // Over any window the rule is the same: the original is in this window.
    const idsInDay = new Set(items.map((item) => item.id));
    let sameDayReversal = new Prisma.Decimal(0);
    // Kassa needs the naqd part of cash out (money rules D10). Each row's share
    // of cashOut is `sign` below: + amount for ACTIVE/REVERSED, - amount for a
    // same-day REVERSAL, 0 for a cross-day one, so the two parts always add up
    // to `gross - sameDayReversal`, the ledger's cashOut.
    let cashOutNaqd = new Prisma.Decimal(0);
    let cashOutKarta = new Prisma.Decimal(0);

    // Xarajat (operating) and Qaytishi kutilayotgan avans (pending) for the P&L: one
    // rule per row, as of this day's end — lib/expense-contribution.ts. The
    // loss of anything written off today is added after the loop.
    let operating = new Prisma.Decimal(0);
    let pendingRepayable = new Prisma.Decimal(0);

    // Per-row view of the same rule, for Kunlik moliya's Xarajat section (additive, read-only).
    const rowContributions: Record<string, { operating: string; isAvans: boolean }> = {};
    // For an avans row (or the undo of one): its share of the Avans block total, decided in the same pass; null for any other row.
    const rowAvansCounted: Record<string, string | null> = {};
    // What each row is, decided in the same pass: a row given and undone the same day (and its undo row, `folded` into
    // it), one undone on a later day, the undo of an earlier day's row, or an ordinary one. The renderer only names it.
    const rowKinds: Record<string, { kind: ExpenseRowKind; folded: boolean }> = {};
    let avansTotal = new Prisma.Decimal(0);
    // Avans ids whose undo row is on this same day: such an avans and its undo fold into one cancelled row counting 0.
    const undoneToday = new Set(
      items.filter((item) => item.status === ExpenseStatus.REVERSAL && item.reversedExpenseId && idsInDay.has(item.reversedExpenseId)).map((item) => item.reversedExpenseId as string),
    );
    // The two parts of naqd Chiqim: ingredient-category rows (Mahsulot xaridi, Keldi) and the rest.
    let cashOutNaqdIngredient = new Prisma.Decimal(0);
    let cashOutNaqdOther = new Prisma.Decimal(0);
    // Egasi oldi, naqd: its own row in the cash panel. Ingredient + owner + other = naqd Chiqim of the expense rows.
    let cashOutNaqdOwner = new Prisma.Decimal(0);
    // Karta-paid Mahsulot xaridi, and every row's share of Chiqim (`sign` below), for Kunlik moliya's purchases block.
    let cashOutKartaIngredient = new Prisma.Decimal(0);
    const rowCounted: Record<string, string> = {};

    const byCategoryMap = new Map<string, { categoryId: string; categoryName: string; amount: Prisma.Decimal }>();

    for (const item of items) {
      const isSameDayReversal =
        item.status === ExpenseStatus.REVERSAL &&
        !!item.reversedExpenseId &&
        idsInDay.has(item.reversedExpenseId);

      if (item.status === ExpenseStatus.ACTIVE || item.status === ExpenseStatus.REVERSED) {
        gross = gross.plus(item.amount);
      } else if (item.status === ExpenseStatus.REVERSAL) {
        reversal = reversal.plus(item.amount);
        if (isSameDayReversal) {
          sameDayReversal = sameDayReversal.plus(item.amount);
        }
      }

      // P&L side. Mahsulot xaridi rows contribute nothing to Xarajat whichever
      // filter the caller passed: that money is tan narx when the dish sells.
      const contribution = expenseContribution({
        status: item.status,
        amount: item.amount,
        repayable: item.repayable,
        writtenOffAt: item.writtenOffAt,
        returns: item.returns ?? [],
        original: item.reversedExpense ?? null,
      }, end);
      if (countsAsXarajat(item.categoryId)) {
        operating = operating.plus(contribution.operating);
      }
      pendingRepayable = pendingRepayable.plus(contribution.pending);
      const isAvans = item.repayable || !!item.reversedExpense?.repayable;
      // The avans block's rule, in this one pass: the money left today, so a given avans counts in full, also when it is
      // undone on a LATER day; it counts 0 when its undo is today (cancelled), and an undo row counts 0 (its original
      // is today's too, and folded, or an earlier day's, whose cash left then).
      const avansCounted = !isAvans
        ? null
        : item.status === ExpenseStatus.REVERSAL || undoneToday.has(item.id)
          ? new Prisma.Decimal(0)
          : item.amount;
      rowContributions[item.id] = {
        operating: decimalToString(countsAsXarajat(item.categoryId) ? contribution.operating : new Prisma.Decimal(0)),
        isAvans,
      };
      rowAvansCounted[item.id] = avansCounted === null ? null : decimalToString(avansCounted);
      if (avansCounted !== null) avansTotal = avansTotal.plus(avansCounted);
      rowKinds[item.id] = item.status === ExpenseStatus.REVERSAL
        ? { kind: isSameDayReversal ? 'CANCELLED_SAME_DAY' : 'EARLIER_DAY_UNDO', folded: isSameDayReversal }
        : undoneToday.has(item.id)
          ? { kind: 'CANCELLED_SAME_DAY', folded: false }
          : { kind: item.status === ExpenseStatus.REVERSED ? 'UNDONE_LATER' : 'ACTIVE', folded: false };

      // Cash "where money went" breakdown: cross-day reversals contribute 0
      // (their original cash belongs to an earlier day), so the per-category
      // sum reconciles to cashOut instead of producing phantom negatives.
      const sign = item.status === ExpenseStatus.REVERSAL
        ? (isSameDayReversal ? item.amount.negated() : new Prisma.Decimal(0))
        : item.amount;
      rowCounted[item.id] = decimalToString(sign);
      if (item.paymentMethod === ExpensePaymentMethod.CARD) {
        cashOutKarta = cashOutKarta.plus(sign);
        if (item.categoryId === INGREDIENT_EXPENSE_CATEGORY_ID) cashOutKartaIngredient = cashOutKartaIngredient.plus(sign);
      } else {
        cashOutNaqd = cashOutNaqd.plus(sign);
        if (item.categoryId === INGREDIENT_EXPENSE_CATEGORY_ID) cashOutNaqdIngredient = cashOutNaqdIngredient.plus(sign);
        else if (item.categoryId === OWNER_DRAW_CATEGORY_ID) cashOutNaqdOwner = cashOutNaqdOwner.plus(sign);
        else cashOutNaqdOther = cashOutNaqdOther.plus(sign);
      }
      const existing = byCategoryMap.get(item.categoryId) ?? {
        categoryId: item.categoryId,
        categoryName: item.category.name,
        amount: new Prisma.Decimal(0),
      };
      existing.amount = existing.amount.plus(sign);
      byCategoryMap.set(item.categoryId, existing);
    }

    // What was written off today — an avans less what came back, a nasiya's
    // unpaid balance — is today's Xarajat (D14), whatever day it was given or
    // sold on. No cash moves, so the cash figures above do not see it.
    const writeOffs = await writeOffService.lossesForRange(start, end);
    const writeOffLoss = writeOffs.reduce((sum, loss) => sum.plus(loss.amount), new Prisma.Decimal(0));
    operating = operating.plus(writeOffLoss);

    const keldiIds = await keldiIdsOf(items.map((item) => item.id));
    // Rows of this window were all booked inside it, so counts after its start are all that matter.
    const ctx = await correctionContext(new Date(start.getTime() - 1));
    const inWindow = ctx.closedAts.filter((d) => d.getTime() >= start.getTime() && d.getTime() < end.getTime());
    const mappedItems = items.map((item) => mapExpense({
      ...item,
      reversals: [],
    } as any, keldiIds, ctx)!);
    const tiles = listTotals(mappedItems);
    return {
      date: tradingDayOf(start),
      // The latest count's closedAt when it falls inside the viewed trading day: the form can say "sanoqdan keyin".
      countedUntil: inWindow.length > 0 && inWindow[inWindow.length - 1]!.getTime() === ctx.closedAts[ctx.closedAts.length - 1]!.getTime()
        ? inWindow[inWindow.length - 1]!.toISOString()
        : null,
      items: mappedItems,
      totals: {
        gross: decimalToString(gross),
        reversal: decimalToString(reversal),
        net: decimalToString(gross.minus(reversal)),
        // Real cash that left the till today: gross minus only the reversals
        // whose original was also today. Cross-day reversals excluded.
        sameDayReversal: decimalToString(sameDayReversal),
        cashOut: decimalToString(gross.minus(sameDayReversal)),
        cashOutNaqd: decimalToString(cashOutNaqd),
        cashOutKarta: decimalToString(cashOutKarta),
        cashOutNaqdIngredient: decimalToString(cashOutNaqdIngredient),
        cashOutNaqdOther: decimalToString(cashOutNaqdOther),
        cashOutNaqdOwner: decimalToString(cashOutNaqdOwner),
        cashOutKartaIngredient: decimalToString(cashOutKartaIngredient),
        operating: decimalToString(operating),
        pendingRepayable: decimalToString(pendingRepayable),
        writeOffLoss: decimalToString(writeOffLoss),
        // The Avans block's total: the sum of its rows' `rowAvansCounted`, added in the same pass.
        avans: decimalToString(avansTotal),
        // Chiqimlar' tiles: Qaytishi kutilayotgan avans (the listed avans still owed back now, an
        // undone one never) and Bekor qilingan (the undo rows of the list).
        pendingAvans: tiles.pendingAvans,
        reversedToday: tiles.reversed,
      },
      rowContributions,
      rowAvansCounted,
      rowKinds,
      rowCounted,
      writeOffs: writeOffs.map((loss) => ({
        kind: loss.kind,
        id: loss.id,
        name: loss.name,
        reason: loss.reason,
        amount: decimalToString(loss.amount),
        writtenOffAt: loss.writtenOffAt.toISOString(),
        writtenOffByName: loss.writtenOffByName,
      })),
      byCategory: Array.from(byCategoryMap.values())
        .filter((item) => !item.amount.isZero())
        .map((item) => ({
          categoryId: item.categoryId,
          categoryName: item.categoryName,
          amount: decimalToString(item.amount),
        })),
    };
  },

  async search(filters: {
    q?: string;
    repayable?: boolean;
    openRepayable?: boolean;
    from?: Date;
    to?: Date;
    limit?: number;
  }) {
    const items = await expenseRepo.search(filters);
    const keldiIds = await keldiIdsOf(items.map((item) => item.id));
    const earliest = items.reduce((m, i) => (i.occurredAt < m ? i.occurredAt : m), new Date());
    const ctx = await correctionContext(earliest);
    let mapped = items.map((item) => mapExpense({ ...item, reversals: [] } as any, keldiIds, ctx)!);

    // openRepayable also implies "not fully returned" — SQL filter covers
    // `repayable && !writtenOffAt`; drop fully-RETURNED here.
    if (filters.openRepayable) {
      mapped = mapped.filter((i) => i.repayStatus === 'PENDING' || i.repayStatus === 'PARTIAL');
      // The tile is what is still owed back in all, not what fits on the page:
      // the totals are over every open avans, the rows are cut to the limit.
      return { items: mapped.slice(0, filters.limit ?? 100), totals: listTotals(mapped) };
    }

    // The tiles over the matching rows, next to them: the renderer adds nothing up.
    return { items: mapped, totals: listTotals(mapped) };
  },

  async create(input: {
    categoryId?: string;
    amount: string | number;
    reason: string;
    note?: string;
    /** Absent: now, stamped inside the writing transaction. */
    occurredAt?: Date;
    repayable?: boolean;
    paymentMethod?: ExpensePaymentMethod;
    kind?: ExpenseKind;
    correction?: boolean;
    actorUserId: string;
  }) {
    // A kind and a category that disagree: filing by the category alone would hide the contradiction.
    if (
      input.kind !== undefined &&
      input.categoryId !== undefined &&
      input.kind !== kindOfCategory(input.categoryId)
    ) {
      throw Errors.Validation('Chiqim turi va turkumi mos emas');
    }

    // Manual expenses are "Operatsion" unless the form says Mahsulot xaridi (food bought at the
    // bazaar) or Egasi oldi (cash the owner took).
    let categoryId = input.categoryId ?? categoryOfKind(input.kind ?? 'OPERATING');
    let category = await expenseRepo.findCategoryById(categoryId);

    // A category the caller named must exist and be active. An unknown one is
    // refused, never silently refiled under the default: the row would carry
    // a category the admin did not choose, and the figures would move with it.
    if (input.categoryId !== undefined && (!category || !category.isActive)) {
      throw Errors.Validation('Chiqim turi topilmadi yoki faol emas');
    }
    // The same for a kind that is not an ordinary expense: falling back to "Operatsion" below
    // would turn the owner's cash, or food, into Xarajat without anyone choosing that.
    if (input.kind !== undefined && input.kind !== 'OPERATING' && (!category || !category.isActive)) {
      throw Errors.Validation('Chiqim turi topilmadi yoki faol emas');
    }

    // If the default category doesn't exist (very old dev seed), fall back to
    // any active category — preferring one named "Operatsion" or "Boshqa".
    if (!category || !category.isActive) {
      const all = await expenseRepo.listCategories();
      const fallback =
        all.find((c) => c.name === 'Operatsion') ??
        all.find((c) => c.name === 'Boshqa') ??
        all[0];
      if (!fallback) {
        throw Errors.NotFound('Expense category');
      }
      category = fallback;
      categoryId = fallback.id;
    }

    const amount = new Prisma.Decimal(input.amount);
    if (amount.lte(0)) {
      throw Errors.Validation('Chiqim summasi 0 dan katta bo\'lishi kerak');
    }

    const kind = kindOfCategory(categoryId);
    if (input.repayable && !mayBeRepayable(kind)) {
      throw Errors.Validation(kind === 'OWNER_DRAW'
        ? "Egasi olgan pul qaytariladigan bo'lmaydi"
        : "Mahsulot xaridi qaytariladigan bo'lmaydi");
    }

    // A client-sent moment decides the day and whether a close has counted it. Without one the
    // entry is booked now, stamped inside its transaction, so it can never land behind a close
    // that committed first.
    let occurredAt = input.occurredAt;
    const decidedAt = occurredAt ?? new Date();
    const day = tradingDayOf(decidedAt);
    const rule = expenseDayRule({
      day,
      today: tradingDayOf(new Date()),
      closed: await dayCorrectionService.isCounted(day, decidedAt),
      correction: input.correction === true,
    });
    if (!rule.ok) {
      throw rule.error === 'FUTURE_DAY' ? Errors.FutureDay() : Errors.PastDayNeedsCorrection();
    }
    // A later moment of today would skip a count made before it (money rules D13).
    if (input.occurredAt && isLaterThanNow(input.occurredAt, new Date())) throw Errors.FutureMoment();

    const paymentMethod = input.paymentMethod ?? ExpensePaymentMethod.CASH;
    const write = async (tx: Tx) => {
      const created = await expenseRepo.create({
        category: { connect: { id: categoryId } },
        amount,
        reason: input.reason.trim(),
        note: input.note?.trim() || null,
        occurredAt: occurredAt ?? new Date(),
        // The JS clock, not Prisma's: isCorrection compares createdAt with occurredAt.
        createdAt: new Date(),
        repayable: input.repayable ?? false,
        paymentMethod,
        createdBy: { connect: { id: input.actorUserId } },
      }, tx);

      await auditService.log({
        userId: input.actorUserId,
        action: 'EXPENSE_CREATED',
        entityType: 'Expense',
        entityId: created.id,
        metadata: {
          categoryId,
          categoryName: category.name,
          amount: created.amount.toFixed(0),
          reason: created.reason,
          repayable: input.repayable ?? false,
          paymentMethod: created.paymentMethod,
          occurredAt: created.occurredAt.toISOString(),
          kind,
          correction: rule.isCorrection ? { tradingDay: day } : null,
        },
      }, tx);

      return created;
    };

    if (rule.isCorrection) {
      // Booked at the moment given: the close whose window holds it (if any) is the count that held
      // that money, so that close's Kutilgan moves; a moment after the latest count is the next one's.
      occurredAt = decidedAt;
      const tags = `${kindTag(kind)}${paymentMethod === ExpensePaymentMethod.CARD ? ' (Karta)' : ''}`;
      const { result } = await dayCorrectionService.apply({
        tradingDay: day,
        actorUserId: input.actorUserId,
        what: `Chiqim qo'shildi: ${input.reason.trim()} — ${formatUZS(amount.toFixed(0))} so'm${tags}`,
        entityType: 'Expense',
        write,
        entityIdOf: (row) => row.id,
        at: occurredAt,
      });
      // No "Katta chiqim" alert as well: the correction message already carries the amount.
      return mapOne(await expenseRepo.findById(result.id));
    }

    const expense = await getPrisma().$transaction(async (tx) => {
      // A close may have committed since the rule was read: its window may now hold this moment.
      if (occurredAt && (await dayCorrectionService.isCounted(day, occurredAt, tx))) throw Errors.PastDayNeedsCorrection();
      return write(tx);
    });

    // Owner alert (post-commit, fire-and-forget) for a manual expense. A paid Keldi
    // raises the same alert from stock.service.ts; purchaseService expenses are not
    // alerted here.
    void alertService.largeExpense({
      reason: input.reason.trim(),
      amount: amount.toNumber(),
      categoryName: category.name,
    });

    return mapOne(await expenseRepo.findById(expense.id));
  },

  async recordReturn(input: {
    expenseId: string;
    amount: string | number;
    /** Absent: now, stamped inside the writing transaction. */
    receivedAt?: Date;
    note?: string;
    actorUserId: string;
  }) {
    const original = await expenseRepo.findById(input.expenseId);
    if (!original) {
      throw Errors.NotFound('Expense');
    }
    if (!original.repayable) {
      throw Errors.Validation('Bu chiqim qaytariladigan emas');
    }
    if (original.status !== ExpenseStatus.ACTIVE) {
      throw Errors.AvansReversed();
    }
    if (original.writtenOffAt) {
      throw Errors.Validation('Bu avans allaqachon hisobdan chiqarilgan');
    }

    const amount = new Prisma.Decimal(input.amount);
    if (amount.lte(0)) {
      throw Errors.Validation('Qaytgan summa 0 dan katta bo\'lishi kerak');
    }

    // Sum of existing returns must not exceed the original amount.
    const remainingOf = (row: NonNullable<typeof original>) => row.amount.minus(
      (row.returns ?? []).reduce((sum, r) => sum.plus(r.amount), new Prisma.Decimal(0)),
    );
    const overRemaining = (remaining: Prisma.Decimal) => Errors.Validation(
      `Qaytgan summa qoldiqdan oshib ketmasligi kerak (qoldiq: ${remaining.toFixed(0)})`,
    );
    if (amount.gt(remainingOf(original))) throw overRemaining(remainingOf(original));

    await getPrisma().$transaction(async (tx) => {
      // The checks above ran outside the transaction: an undo, a write-off or another return may
      // have committed since. Read the row again here. On the one SQLite connection this
      // transaction holds the connection from this read to its commit, so nothing else can write
      // between the read and the insert below: two returns at once are booked one after the other,
      // and the second sees the first.
      const fresh = await expenseRepo.findById(original.id, tx);
      if (!fresh) throw Errors.NotFound('Expense');
      if (fresh.status !== ExpenseStatus.ACTIVE) throw Errors.AvansReversed();
      if (fresh.writtenOffAt) throw Errors.Validation('Bu avans allaqachon hisobdan chiqarilgan');
      const remaining = remainingOf(fresh);
      if (amount.gt(remaining)) throw overRemaining(remaining);

      // Stamped inside the transaction: a close that committed first ends its window before this moment.
      const receivedAt = input.receivedAt ?? new Date();
      const created = await expenseRepo.createReturn({
        expense: { connect: { id: original.id } },
        amount,
        receivedAt,
        note: input.note?.trim() || null,
        receivedBy: { connect: { id: input.actorUserId } },
      }, tx);

      await auditService.log({
        userId: input.actorUserId,
        action: 'EXPENSE_RETURN_RECEIVED',
        entityType: 'Expense',
        entityId: original.id,
        metadata: {
          expenseReturnId: created.id,
          amount: amount.toFixed(0),
          receivedAt: receivedAt.toISOString(),
          remainingAfter: remaining.minus(amount).toFixed(0),
        },
      }, tx);
    });

    return mapOne(await expenseRepo.findById(original.id));
  },

  async writeOff(input: {
    expenseId: string;
    reason: string;
    actorUserId: string;
  }) {
    const original = await expenseRepo.findById(input.expenseId);
    if (!original) {
      throw Errors.NotFound('Expense');
    }
    if (!original.repayable) {
      throw Errors.Validation('Bu chiqim qaytariladigan emas');
    }
    if (original.status === ExpenseStatus.REVERSED) {
      throw Errors.AvansReversed();
    }
    if (original.writtenOffAt) {
      throw Errors.ExpenseAlreadyWrittenOff();
    }

    const writeOffReason = input.reason.trim();
    if (!writeOffReason) {
      throw Errors.Validation('Yo\'qotish sababini yozish kerak');
    }

    // Claim the avans before writing anything else: two write-offs at the same
    // moment — a double tap, two stations — write it off once, and the loss is
    // read from the row as it is inside the transaction, not from the read
    // above (a return could have landed in between).
    const lossAmount = await getPrisma().$transaction(async (tx) => {
      const writtenOffAt = new Date();
      const fresh = await expenseRepo.findById(original.id, tx);
      if (!fresh) {
        throw Errors.NotFound('Expense');
      }
      const claimed = await expenseRepo.markWrittenOffIfOpen(
        original.id,
        { writtenOffById: input.actorUserId, writtenOffReason: writeOffReason, writtenOffAt },
        tx,
      );
      if (!claimed) {
        // Undone after the checks above ran: say that, not "already written off".
        throw fresh.status === ExpenseStatus.REVERSED ? Errors.AvansReversed() : Errors.ExpenseAlreadyWrittenOff();
      }

      const returned = (fresh.returns ?? []).reduce(
        (sum, r) => sum.plus(r.amount),
        new Prisma.Decimal(0),
      );
      const loss = fresh.amount.minus(returned);
      // Nothing is left to lose on an avans that came back in full: writing it
      // off would relabel "Qaytarildi" as "Yo'qotildi" and alert the owner
      // about a 0 so'm loss. The throw rolls the claim above back.
      if (loss.lte(0)) {
        throw Errors.Validation("Bu avans to'liq qaytarilgan — yo'qotish yozib bo'lmaydi");
      }

      await auditService.log({
        userId: input.actorUserId,
        action: 'EXPENSE_WRITTEN_OFF',
        entityType: 'Expense',
        entityId: original.id,
        metadata: {
          reason: writeOffReason,
          originalAmount: fresh.amount.toFixed(0),
          returnedTotal: returned.toFixed(0),
          lossAmount: loss.toFixed(0),
          writtenOffAt: writtenOffAt.toISOString(),
        },
      }, tx);

      return loss;
    });

    // Owner alert (post-commit, fire-and-forget): a write-off always goes out,
    // naming who did it (money rules D14).
    const actor = await userRepo.findById(input.actorUserId);
    void alertService.avansWriteOff({
      reason: original.reason,
      amount: lossAmount.toFixed(0),
      writeOffReason,
      actorName: actor?.fullName ?? null,
    });

    return mapOne(await expenseRepo.findById(original.id));
  },

  async reverse(input: {
    expenseId: string;
    note: string;
    correction?: boolean;
    actorUserId: string;
  }) {
    return withEmitContext(async () => {
      const original = await expenseRepo.findById(input.expenseId);
      if (!original) {
        throw Errors.NotFound('Expense');
      }
      if (original.status !== ExpenseStatus.ACTIVE) {
        if (original.status === ExpenseStatus.REVERSED) {
          throw Errors.ExpenseAlreadyReversed();
        }
        throw Errors.ExpenseReversalInvalid();
      }
      if (original.reversals.length > 0) {
        throw Errors.ExpenseAlreadyReversed();
      }
      // An avans money came back on, or that was written off, stays: undoing it would leave the
      // returns as Kirim with no avans behind them and drop the write-off day's loss unrecorded.
      if (original.repayable && original.writtenOffAt) throw Errors.AvansWrittenOff();
      if (original.repayable && original.returns.length > 0) throw Errors.AvansHasReturns();
      // The undo takes the original's moment, so it is a correction whenever the original's moment
      // is counted: a past day, or today before today's count (the same rule as create).
      const day = tradingDayOf(original.occurredAt);
      const closed = await dayCorrectionService.isCounted(day, original.occurredAt);
      if (closed && !input.correction) {
        throw Errors.PastDayNeedsCorrection();
      }

      const write = async (tx: Tx) => {
        // Claim the expense first: the checks above ran outside the transaction, so another
        // undo may have got here before us. Only one of two simultaneous undos changes the row.
        if (!(await expenseRepo.markReversedIfActive(original.id, tx))) {
          // Why the claim failed, read inside this transaction: a return or a write-off may have
          // committed after the checks above.
          const fresh = await expenseRepo.findById(original.id, tx);
          if (fresh?.status === ExpenseStatus.ACTIVE && fresh.writtenOffAt) throw Errors.AvansWrittenOff();
          if (fresh?.status === ExpenseStatus.ACTIVE && fresh.returns.length > 0) throw Errors.AvansHasReturns();
          throw Errors.ExpenseAlreadyReversed();
        }

        const reversal = await expenseRepo.create({
          category: { connect: { id: original.categoryId } },
          amount: original.amount,
          reason: `REVERSAL: ${original.reason}`,
          note: input.note.trim(),
          // The original's own moment, always: an undo never moves money between days, so its
          // day's cashOut nets it as a same-day reversal and no other day changes.
          occurredAt: original.occurredAt,
          createdAt: new Date(),
          status: ExpenseStatus.REVERSAL,
          // The undo takes back the same money the expense took: Naqd or Karta, as the original.
          paymentMethod: original.paymentMethod,
          reversedExpense: { connect: { id: original.id } },
          createdBy: { connect: { id: input.actorUserId } },
        }, tx);

        // A Keldi payment takes its portions and tan narx back with it (money rules §4 (19)).
        const keldi = await stockService.undoKeldiPayment(original.id, tx);

        await auditService.log({
          userId: input.actorUserId,
          action: 'EXPENSE_REVERSED',
          entityType: 'Expense',
          entityId: original.id,
          metadata: {
            originalExpenseId: original.id,
            reversalExpenseId: reversal.id,
            amount: original.amount.toFixed(0),
            note: input.note.trim(),
            keldi,
            correction: closed ? { tradingDay: day } : null,
          },
        }, tx);

        return { originalId: original.id, reversalId: reversal.id };
      };

      const result = closed
        ? (await dayCorrectionService.apply({
            tradingDay: day,
            actorUserId: input.actorUserId,
            what: `Chiqim bekor qilindi: ${original.reason} — ${formatUZS(original.amount.toFixed(0))} so'm`,
            entityType: 'Expense',
            write,
            entityIdOf: (r) => r.originalId,
            at: original.occurredAt,
          })).result
        : await getPrisma().$transaction(async (tx) => {
            // A close may have committed since the rule was read and counted the original.
            if (await dayCorrectionService.isCounted(day, original.occurredAt, tx)) throw Errors.PastDayNeedsCorrection();
            return write(tx);
          });

      await flushDeferredEmits();
      const keldiIds = await keldiIdsOf([result.originalId, result.reversalId]);
      const undone = await expenseRepo.findById(result.originalId);
      const reversalRow = await expenseRepo.findById(result.reversalId);
      return {
        original: undone && { ...undone, isKeldi: keldiIds.has(undone.id) },
        reversal: reversalRow && { ...reversalRow, isKeldi: keldiIds.has(reversalRow.id) },
      };
    });
  },
};
