import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { tradingDayRange, tradingDayStart } from '../lib/time';
import { auditService } from '../services/audit.service';

const querySchema = z.object({
  action: z.string().optional(),
  userId: z.string().optional(),
  from: tradingDaySchema.optional(),
  to: tradingDaySchema.optional(),
  page: z.coerce.number().int().positive().optional(),
  pageSize: z.coerce.number().int().positive().optional(),
});

export const auditController = {
  async list(req: Request, res: Response, next: NextFunction) {
    try {
      const query = querySchema.parse(req.query);
      res.json(await auditService.list({
        action: query.action || undefined,
        userId: query.userId || undefined,
        // Whole trading days (05:00 to 05:00): `to` is the start of the NEXT day, read as `lt`.
        from: query.from ? tradingDayStart(query.from) : undefined,
        to: query.to ? tradingDayRange(query.to).end : undefined,
        page: query.page,
        pageSize: query.pageSize,
        role: req.user!.role,
      }));
    } catch (error) {
      next(error);
    }
  },
};
