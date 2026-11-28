import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { financeService } from '../services/finance.service';
import { tradingDaySchema } from '../lib/trading-day-schema';
import {
  tradingDayOf,
  tradingDayStart,
  tradingMonthOf,
  tradingMonthRange,
} from '../lib/time';

const dailyQuery = z.object({
  date: tradingDaySchema.optional(),
});

// Either { from, to } as ISO dates, or legacy { month: YYYY-MM }, or
// neither (defaults to the current trading month).
const serviceChargeQuery = z.object({
  from: tradingDaySchema.optional(),
  to: tradingDaySchema.optional(),
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
});

export const financeController = {
  async daily(req: Request, res: Response, next: NextFunction) {
    try {
      const q = dailyQuery.parse(req.query);
      const date = tradingDayStart(q.date ?? tradingDayOf());
      res.json(await financeService.dailyForAdmin(date));
    } catch (error) {
      next(error);
    }
  },

  async serviceChargeMatrix(req: Request, res: Response, next: NextFunction) {
    try {
      const q = serviceChargeQuery.parse(req.query);
      let from: Date;
      let to: Date;
      if (q.from && q.to) {
        from = tradingDayStart(q.from);
        // `to` is the LAST day in the range; service code expects an instant
        // that lives inside that day so its inclusive-loop logic finds it.
        // Half-open downstream queries will compute the proper exclusive end.
        to = tradingDayStart(q.to);
      } else if (q.month) {
        const range = tradingMonthRange(q.month);
        from = range.start;
        // Last trading day of the month, as its 05:00 anchor.
        to = new Date(range.end.getTime() - 24 * 60 * 60 * 1000);
      } else {
        const range = tradingMonthRange(tradingMonthOf());
        from = range.start;
        to = new Date(range.end.getTime() - 24 * 60 * 60 * 1000);
      }
      if (from > to) {
        return res.status(400).json({
          error: { code: 'VALIDATION', message: '"to" sanasi "from" sanasidan oldin bo\'lishi mumkin emas' },
        });
      }
      res.json(await financeService.serviceChargeMatrix({ from, to }));
    } catch (error) {
      next(error);
    }
  },
};
