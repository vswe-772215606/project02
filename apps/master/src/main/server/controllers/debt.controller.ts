import { DebtStatus, PaymentMethod } from '@prisma/client';
import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { debtService } from '../services/debt.service';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { somAmount } from '../lib/money-input';
import { tradingDayStart } from '../lib/time';

const debtListQuery = z.object({
  status: z.nativeEnum(DebtStatus).optional(),
  date: tradingDaySchema.optional(),
});

// No `paidAt`: a payment is booked when it is recorded. A client-sent time could move money into
// a past day without a correction, or into the future past a same-day write-off (C5).
const repaymentSchema = z.object({
  amount: somAmount,
  method: z.enum([PaymentMethod.CASH, PaymentMethod.CARD]),
  note: z.string().optional(),
});

const writeOffSchema = z.object({
  reason: z.string().trim().min(3),
});

export const debtController = {
  async list(req: Request, res: Response, next: NextFunction) {
    try {
      const query = debtListQuery.parse(req.query);
      res.json(await debtService.list({
        status: query.status,
        date: query.date ? tradingDayStart(query.date) : undefined,
      }));
    } catch (error) {
      next(error);
    }
  },

  async getById(req: Request, res: Response, next: NextFunction) {
    try {
      res.json(await debtService.getById(req.params.id));
    } catch (error) {
      next(error);
    }
  },

  async recordRepayment(req: Request, res: Response, next: NextFunction) {
    try {
      const body = repaymentSchema.parse(req.body);
      res.status(201).json(await debtService.recordRepayment({
        debtId: req.params.id,
        amount: body.amount,
        method: body.method,
        paidAt: new Date(),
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
      res.json(await debtService.writeOff({
        debtId: req.params.id,
        reason: body.reason,
        actorUserId: req.user!.id,
      }));
    } catch (error) {
      next(error);
    }
  },
};
