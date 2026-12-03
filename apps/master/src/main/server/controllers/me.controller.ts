import { NextFunction, Request, Response } from 'express';
import { OrderStatus, Prisma } from '@prisma/client';
import { z } from 'zod';
import { tradingDaySchema } from '../lib/trading-day-schema';
import { getPrisma } from '../lib/prisma';
import { NOT_AUTO_CANCELED } from '../lib/stale-draft';
import { sentChangeNeedsAdmin, WAITER_SENT_EDITS_KEY } from '../lib/sent-order-rule';
import { settingsService } from '../services/settings.service';
import { tradingDayOf, tradingDayRange, tradingDayStart } from '../lib/time';

const todayStatsQuery = z.object({
  date: tradingDaySchema.optional(),
});

const rangeStatsQuery = z.object({
  from: tradingDaySchema,
  to: tradingDaySchema,
});

/**
 * Waiter-scoped stats endpoints. Lets a waiter see their own service charge
 * earned etc. without exposing the admin /api/users/today-stats endpoint.
 */
export const meController = {
  /**
   * The rules a waiter app needs to draw its buttons: whether this user may
   * take a dish off a bill that is already sent (sent-order-rule.ts). The
   * server refuses it either way; this only keeps a dead button off the screen.
   */
  rules(req: Request, res: Response, next: NextFunction) {
    try {
      const role = req.user!.role;
      res.json({
        canChangeSentOrders: !sentChangeNeedsAdmin({
          role,
          status: 'SENT',
          waiterSentEdits: settingsService.getBool(WAITER_SENT_EDITS_KEY),
        }),
      });
    } catch (error) {
      next(error);
    }
  },

  async todayStats(req: Request, res: Response, next: NextFunction) {
    try {
      const { date } = todayStatsQuery.parse(req.query);
      const dayKey = date ?? tradingDayOf();
      const { start: dayStart, end: dayEnd } = tradingDayRange(dayKey);

      const userId = req.user!.id;

      const [closedOrders, canceledOrders] = await Promise.all([
        getPrisma().order.findMany({
          where: {
            status: OrderStatus.CLOSED,
            closedAt: { gte: dayStart, lt: dayEnd },
            waiterId: userId,
          },
          select: {
            id: true,
            totalSnapshot: true,
            serviceChargeSnapshot: true,
            subtotalSnapshot: true,
            discountAmountSnapshot: true,
          },
        }),
        getPrisma().order.count({
          where: {
            status: OrderStatus.CANCELED,
            canceledAt: { gte: dayStart, lt: dayEnd },
            waiterId: userId,
            AND: [NOT_AUTO_CANCELED],
          },
        }),
      ]);

      let foodRevenue = new Prisma.Decimal(0);
      let serviceEarned = new Prisma.Decimal(0);
      let totalBilled = new Prisma.Decimal(0);

      for (const order of closedOrders) {
        const subtotal = order.subtotalSnapshot ?? new Prisma.Decimal(0);
        const discount = order.discountAmountSnapshot ?? new Prisma.Decimal(0);
        foodRevenue = foodRevenue.plus(subtotal.minus(discount));
        serviceEarned = serviceEarned.plus(order.serviceChargeSnapshot ?? new Prisma.Decimal(0));
        totalBilled = totalBilled.plus(order.totalSnapshot ?? new Prisma.Decimal(0));
      }

      res.json({
        date: dayKey,
        userId,
        orderCount: closedOrders.length,
        ordersClosed: closedOrders.length,
        ordersCanceled: canceledOrders,
        foodRevenue: foodRevenue.toFixed(0),
        serviceEarned: serviceEarned.toFixed(0),
        totalBilled: totalBilled.toFixed(0),
      });
    } catch (error) {
      next(error);
    }
  },

  /**
   * Per-day breakdown for the requesting waiter over a date range.
   * Used by the mobile calendar to show which days have activity and
   * to populate the day-detail card without N requests.
   *
   * Capped to 92 days to keep payload bounded.
   */
  async rangeStats(req: Request, res: Response, next: NextFunction) {
    try {
      const { from, to } = rangeStatsQuery.parse(req.query);
      const dayStart = tradingDayStart(from);
      // Range is half-open [dayStart, rangeEnd) where rangeEnd = start of the
      // day AFTER `to` — so `to` itself is included.
      const rangeEnd = tradingDayRange(to).end;

      if (rangeEnd <= dayStart) {
        res.status(400).json({ error: { code: 'INVALID_RANGE', message: 'to must be >= from' } });
        return;
      }

      const spanDays = Math.round((rangeEnd.getTime() - dayStart.getTime()) / 86400000);
      if (spanDays > 92) {
        res.status(400).json({ error: { code: 'RANGE_TOO_LARGE', message: 'Range capped at 92 days' } });
        return;
      }

      const userId = req.user!.id;

      const closedOrders = await getPrisma().order.findMany({
        where: {
          status: OrderStatus.CLOSED,
          closedAt: { gte: dayStart, lt: rangeEnd },
          waiterId: userId,
        },
        select: {
          closedAt: true,
          serviceChargeSnapshot: true,
        },
      });

      type Bucket = { ordersClosed: number; serviceEarned: Prisma.Decimal };
      const buckets = new Map<string, Bucket>();

      for (const o of closedOrders) {
        if (!o.closedAt) continue;
        const key = tradingDayOf(o.closedAt);
        const b = buckets.get(key) ?? { ordersClosed: 0, serviceEarned: new Prisma.Decimal(0) };
        b.ordersClosed += 1;
        b.serviceEarned = b.serviceEarned.plus(o.serviceChargeSnapshot ?? new Prisma.Decimal(0));
        buckets.set(key, b);
      }

      const days: Array<{ date: string; ordersClosed: number; serviceEarned: string }> = [];
      // Walk the [dayStart, rangeEnd) window one trading day at a time. Adding
      // 24h to a trading-day start (05:00) gives the next one (no DST in
      // Tashkent, so this is exact).
      const MS_PER_DAY = 86_400_000;
      for (let cursor = dayStart; cursor < rangeEnd; cursor = new Date(cursor.getTime() + MS_PER_DAY)) {
        const key = tradingDayOf(cursor);
        const b = buckets.get(key);
        days.push({
          date: key,
          ordersClosed: b?.ordersClosed ?? 0,
          serviceEarned: (b?.serviceEarned ?? new Prisma.Decimal(0)).toFixed(0),
        });
      }

      let totalOrders = 0;
      let totalService = new Prisma.Decimal(0);
      for (const d of days) {
        totalOrders += d.ordersClosed;
        totalService = totalService.plus(d.serviceEarned);
      }

      res.json({
        from,
        to,
        userId,
        days,
        totalOrders,
        totalServiceEarned: totalService.toFixed(0),
      });
    } catch (error) {
      next(error);
    }
  },
};
