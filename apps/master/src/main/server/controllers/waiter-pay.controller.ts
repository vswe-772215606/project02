import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { somSigned } from '../lib/money-input';
import { waiterPayService } from '../services/waiter-pay.service';

const monthQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional(),
});

const payoutBody = z.object({
  waiterId: z.string().min(1),
  amount: somSigned,
  note: z.string().trim().max(200).optional(),
});

export const waiterPayController = {
  async month(req: Request, res: Response, next: NextFunction) {
    try {
      const q = monthQuery.parse(req.query);
      res.json(await waiterPayService.month(q.month));
    } catch (error) {
      next(error);
    }
  },

  async recordPayout(req: Request, res: Response, next: NextFunction) {
    try {
      const body = payoutBody.parse(req.body);
      res.status(201).json(await waiterPayService.recordPayout({ ...body, actorUserId: req.user!.id }));
    } catch (error) {
      next(error);
    }
  },
};
