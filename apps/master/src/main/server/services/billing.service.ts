import { MenuItemKind, Prisma } from '@prisma/client';
import { billTotals } from '../lib/bill-math';

/**
 * Billing math (money-model §3):
 *
 *   subtotal = Σ qty × price over FOOD lines   Xizmat haqi is the waiter's pay, never discounted
 *   discount = min(typed, subtotal)
 *   total    = subtotal − discount + Xizmat haqi
 *
 * Service charge comes from SERVICE lines; there is no setting, no preset and no cap (money rules D3).
 */

type OrderForBilling = {
  lines: Array<{
    quantity: number;
    isCanceled: boolean;
    unitPriceSnapshot: Prisma.Decimal;
    menuItem: { kind: MenuItemKind };
  }>;
};

function decimalToInt(value: Prisma.Decimal | number | string | null | undefined): number {
  if (value === null || value === undefined) {
    return 0;
  }

  if (value instanceof Prisma.Decimal) {
    return value.toNumber();
  }

  if (typeof value === 'number') {
    return value;
  }

  return new Prisma.Decimal(value).toNumber();
}

function toDecimal(value: number): Prisma.Decimal {
  return new Prisma.Decimal(value);
}

export const billingService = {
  /**
   * The bill as Decimals, from the order's lines and the typed discount. Reads
   * nothing else — no preset, no setting — so it can run inside a transaction
   * without a client of its own.
   */
  async computeTotals(order: OrderForBilling, opts: { discountAmount?: number | string | null }) {
    const totals = billTotals(
      order.lines.map((line) => ({
        kind: line.menuItem.kind === MenuItemKind.SERVICE ? 'SERVICE' : 'FOOD',
        unitPrice: decimalToInt(line.unitPriceSnapshot),
        quantity: line.quantity,
        isCanceled: line.isCanceled,
      })),
      opts.discountAmount === undefined || opts.discountAmount === null ? null : decimalToInt(opts.discountAmount),
    );
    return {
      subtotal: toDecimal(totals.subtotal),
      discountAmount: toDecimal(totals.discountAmount),
      serviceCharge: toDecimal(totals.serviceCharge),
      total: toDecimal(totals.total),
    };
  },
};
