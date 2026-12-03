import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { expenseService } from '../services/expense.service';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { somAmount } from '../lib/money-input';
import { tradingDayRange, tradingDayStart } from '../lib/time';

const createExpenseSchema = z.object({
  categoryId: z.string().min(1).optional(),
  kind: z.enum(['OPERATING', 'FOOD_PURCHASE', 'OWNER_DRAW']).optional(),
  amount: somAmount,
  reason: z.string().trim().min(3),
  note: z.string().optional(),
  occurredAt: z.string().datetime().optional(),
  repayable: z.boolean().optional(),
  correction: z.boolean().optional(),
  paymentMethod: z.enum(['CASH', 'CARD']).optional(),
});

const reverseExpenseSchema = z.object({
  note: z.string().trim().min(3),
  correction: z.boolean().optional(),
});

const recordReturnSchema = z.object({
  amount: somAmount,
  note: z.string().optional(),
});

const writeOffSchema = z.object({
  reason: z.string().trim().min(3),
});

const listExpensesQuery = z.object({
  date: tradingDaySchema,
});

const searchQuery = z.object({
  q: z.string().optional(),
  repayable: z.enum(['true', 'false']).optional(),
  openRepayable: z.enum(['true', 'false']).optional(),
  from: tradingDaySchema.optional(),
  to: tradingDaySchema.optional(),
  limit: z.coerce.number().int().positive().max(500).optional(),
});

export const expenseController = {
  async listCategories(_req: Request, res: Response, next: NextFunction) {
    try {
      res.json(await expenseService.listCategories());
    } catch (error) {
      next(error);
    }
  },

  async list(req: Request, res: Response, next: NextFunction) {
    try {
      const { date } = listExpensesQuery.parse(req.query);
      res.json(await expenseService.listByDate(tradingDayStart(date)));
    } catch (error) {
      next(error);
    }
  },

  async search(req: Request, res: Response, next: NextFunction) {
    try {
      const q = searchQuery.parse(req.query);
      res.json(
        await expenseService.search({
          q: q.q,
          repayable: q.repayable ? q.repayable === 'true' : undefined,
          openRepayable: q.openRepayable === 'true',
          // search range is half-open: [from-day-start, to-day-end-exclusive)
          from: q.from ? tradingDayStart(q.from) : undefined,
          to: q.to ? tradingDayRange(q.to).end : undefined,
          limit: q.limit,
        }),
      );
    } catch (error) {
      next(error);
    }
  },

  async create(req: Request, res: Response, next: NextFunction) {
    try {
      const body = createExpenseSchema.parse(req.body);
      res.status(201).json(await expenseService.create({
        categoryId: body.categoryId,
        amount: body.amount,
        reason: body.reason,
        note: body.note,
        // No time sent: the server books it now, inside the writing transaction.
        occurredAt: body.occurredAt ? new Date(body.occurredAt) : undefined,
        kind: body.kind,
        correction: body.correction,
        repayable: body.repayable,
        paymentMethod: body.paymentMethod,
        actorUserId: req.user!.id,
      }));
    } catch (error) {
      next(error);
    }
  },

  async reverse(req: Request, res: Response, next: NextFunction) {
    try {
      const body = reverseExpenseSchema.parse(req.body);
      res.json(await expenseService.reverse({
        expenseId: req.params.id,
        note: body.note,
        correction: body.correction,
        actorUserId: req.user!.id,
      }));
    } catch (error) {
      next(error);
    }
  },

  async recordReturn(req: Request, res: Response, next: NextFunction) {
    try {
      const body = recordReturnSchema.parse(req.body);
      res.status(201).json(await expenseService.recordReturn({
        expenseId: req.params.id,
        amount: body.amount,
        // No receivedAt: never a client-sent time. The service stamps it inside its transaction,
        // and it decides the trading day of the Kirim.
        note: body.note,
        actorUserId: req.user!.id,
      }));
    } catch (error) {
      next(error);
    }
  },

  async writeOff(req: Request, res: Response, next: NextFunction) {
    try {
      const body = writeOffSchema.parse(req.body);
      res.json(await expenseService.writeOff({
        expenseId: req.params.id,
        reason: body.reason,
        actorUserId: req.user!.id,
      }));
    } catch (error) {
      next(error);
    }
  },
};
