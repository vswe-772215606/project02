/**
 * Whether a table may be switched off from Stollar.
 *
 * A table with an open order must stay active: switched off, it leaves the
 * floor and the waiter apps while its bill is still unpaid. The server refuses
 * the change too; this is the same rule, so the button is not offered at all.
 * Switching a table back on is never blocked.
 */

type TableState = { isActive: boolean; activeOrderId?: string | null };

export const DEACTIVATE_BLOCKED_NOTE = 'Bu stolda ochiq buyurtma bor. Avval buyurtmani yoping.';

export function deactivateBlocked(table: TableState): boolean {
  return table.isActive && !!table.activeOrderId;
}
