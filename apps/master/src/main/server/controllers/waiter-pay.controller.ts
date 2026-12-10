import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { Errors } from '../lib/errors';
import { somSigned } from '../lib/money-input';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { waiterPayService } from '../services/waiter-pay.service';

/** A month, or a range of days (both ends, inclusive). With neither, the current trading month. */
const viewQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
  from: tradingDaySchema.optional(),
  to: tradingDaySchema.optional(),
});

const payoutBody = z.object({
  waiterId: z.string().min(1),
  amount: somSigned,
  note: z.string().trim().max(200).optional(),
  /** The days the payout pays for: both or neither. */
  periodFrom: tradingDaySchema.optional(),
  periodTo: tradingDaySchema.optional(),
});

export const waiterPayController = {
  async month(req: Request, res: Response, next: NextFunction) {
    try {
      const q = viewQuery.parse(req.query);
      if ((q.from === undefined) !== (q.to === undefined)) throw Errors.Validation('Davrning ikkala sanasi kerak');
      if (q.from !== undefined && q.to !== undefined) {
        res.json(await waiterPayService.range({ from: q.from, to: q.to }));
        return;
      }
      res.json(await waiterPayService.month(q.month));
    } catch (error) {
      next(error);
    }
  },

  async recordPayout(req: Request, res: Response, next: NextFunction) {
    try {
      const { periodFrom, periodTo, ...body } = payoutBody.parse(req.body);
      if ((periodFrom === undefined) !== (periodTo === undefined)) throw Errors.Validation('Davrning ikkala sanasi kerak');
      const period = periodFrom !== undefined && periodTo !== undefined ? { from: periodFrom, to: periodTo } : undefined;
      res.status(201).json(await waiterPayService.recordPayout({ ...body, ...(period ? { period } : {}), actorUserId: req.user!.id }));
    } catch (error) {
      next(error);
    }
  },
};
