import { z } from 'zod';
import { isTradingDayKey } from './time';

/**
 * A trading-day key in a request: "YYYY-MM-DD", and a day that exists.
 *
 * A bare `z.string()` or a shape-only regex let "2026-13-45" through to Prisma,
 * which refused the Invalid Date with a 500 for the caller's typo. A day that
 * does not exist is a validation error, so it answers 400 VALIDATION like every
 * other bad input (PRD 14 G3). The key names a trading day; see lib/time.ts.
 */
export const tradingDaySchema = z.string().refine(isTradingDayKey, { message: "Sana noto'g'ri" });
