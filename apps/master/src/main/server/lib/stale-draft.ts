/** A draft left unsent this long is cancelled by the scheduler (PRD 14 G4). */
export const STALE_DRAFT_HOURS = 12;

/** Every reason the scheduler writes starts with this (money rules D27 reads it). */
export const AUTO_CANCEL_REASON_PREFIX = 'Avtomatik bekor qilindi';

export const STALE_DRAFT_REASON = `${AUTO_CANCEL_REASON_PREFIX}: ${STALE_DRAFT_HOURS} soat yuborilmadi`;

export function staleDraftCutoff(now: Date): Date {
  return new Date(now.getTime() - STALE_DRAFT_HOURS * 60 * 60 * 1000);
}
