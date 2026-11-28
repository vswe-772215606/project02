import { NextFunction, Request, Response } from 'express';
import { z } from 'zod';
import { somAmountOrZero } from '../lib/money-input';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { dayCloseService } from '../services/day-close.service';

// Every amount the admin types is whole so'm, never below zero. There is no
// timestamp here: the server stamps the moment of the count.
const closeBody = z.object({
  counted: somAmountOrZero,
  carryOver: somAmountOrZero,
  opening: somAmountOrZero.optional(),
  expectedSeen: z.number().int(), // Kutilgan may be below zero
});

export const dayCloseController = {
  async preview(_req: Request, res: Response, next: NextFunction) {
    try {
      res.json(await dayCloseService.preview());
    } catch (error) {
      next(error);
    }
  },

  async forDay(req: Request, res: Response, next: NextFunction) {
    try {
      const day = tradingDaySchema.parse(req.params.day);
      res.json(await dayCloseService.forDay(day));
    } catch (error) {
      next(error);
    }
  },

  async close(req: Request, res: Response, next: NextFunction) {
    try {
      const body = closeBody.parse(req.body);
      res.status(201).json(await dayCloseService.close({ ...body, actorUserId: req.user!.id }));
    } catch (error) {
      next(error);
    }
  },
};
