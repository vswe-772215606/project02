import { Request, Response, NextFunction } from 'express';
import { z } from 'zod';
import { reportsService } from '../services/reports.service';
import { Errors } from '../lib/errors';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { tradingMonthRange, tradingDayStart } from '../lib/time';

const dailyQuery = z.object({ date: tradingDaySchema });
const monthlyQuery = z.object({ month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/) });
const summaryQuery = z.object({
  from: tradingDaySchema,
  to: tradingDaySchema,
});

export const reportsController = {
  async daily(req: Request, res: Response, next: NextFunction) {
    try {
      const { date } = dailyQuery.parse(req.query);
      const report = await reportsService.daily(tradingDayStart(date));
      res.json(report);
    } catch (e) {
      next(e);
    }
  },

  async monthly(req: Request, res: Response, next: NextFunction) {
    try {
      const { month } = monthlyQuery.parse(req.query);
      // tradingMonthRange validates format and returns the Tashkent-anchored
      // first-day instant — the canonical "month start" the service expects.
      const { start } = tradingMonthRange(month);
      const report = await reportsService.monthly(start);
      res.json(report);
    } catch (e) {
      next(e);
    }
  },

  async summary(req: Request, res: Response, next: NextFunction) {
    try {
      const { from, to } = summaryQuery.parse(req.query);
      const fromDate = tradingDayStart(from);
      const toDate = tradingDayStart(to);
      if (toDate < fromDate) throw Errors.Validation('Tugash sanasi boshlanish sanasidan keyin bo\'lishi kerak');
      const report = await reportsService.summary({ from: fromDate, to: toDate });
      res.json(report);
    } catch (e) {
      next(e);
    }
  },
};
