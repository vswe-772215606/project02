import type { Prisma } from '@prisma/client';

/** A draft left unsent this long is cancelled by the scheduler (PRD 14 G4). */
export const STALE_DRAFT_HOURS = 12;

/** Every reason the scheduler writes starts with this (money rules D27 reads it). */
export const AUTO_CANCEL_REASON_PREFIX = 'Avtomatik bekor qilindi';

export const STALE_DRAFT_REASON = `${AUTO_CANCEL_REASON_PREFIX}: ${STALE_DRAFT_HOURS} soat yuborilmadi`;

export function staleDraftCutoff(now: Date): Date {
  return new Date(now.getTime() - STALE_DRAFT_HOURS * 60 * 60 * 1000);
}

/**
 * Whether a reason starts with the cleanup's prefix, ignoring case. SQLite's
 * LIKE (what Prisma's `startsWith` becomes) folds ASCII letters only, so this
 * folds the same ones: the JS check and the SQL filter then always agree.
 */
export function hasAutoCancelPrefix(reason: string): boolean {
  const fold = (text: string) => text.replace(/[A-Z]/g, (c) => c.toLowerCase());
  return fold(reason).startsWith(fold(AUTO_CANCEL_REASON_PREFIX));
}

export function isAutoCanceled(cancelReason: string | null | undefined): boolean {
  return typeof cancelReason === 'string' && hasAutoCancelPrefix(cancelReason);
}

/**
 * Orders a person cancelled: money rules D27 leaves the cleanup's cancels out of
 * every cancelled count. The null branch is required — in SQL
 * NOT (NULL LIKE 'x%') is NULL, which would drop the row.
 */
export const NOT_AUTO_CANCELED = {
  OR: [
    { cancelReason: null },
    { NOT: { cancelReason: { startsWith: AUTO_CANCEL_REASON_PREFIX } } },
  ],
} satisfies Prisma.OrderWhereInput;
