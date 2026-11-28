export type BillSummaryInput = {
  status: string;
  lines: Array<{ price: number; quantity: number; isCanceled: boolean; menuItemKind?: 'FOOD' | 'SERVICE' }>;
  subtotalSnapshot?: number | null;
  discountAmountSnapshot?: number | null;
  serviceChargeSnapshot?: number | null;
  totalSnapshot?: number | null;
};

export type BillSummary = { food: number; discount: number; service: number; total: number; charged: boolean };

/**
 * The bill as the waiter should read it. Once closed it is what was charged —
 * the server's snapshots, discount included (money rules §4, 17). Before that it
 * is the live lines: food, then Xizmat haqi.
 */
export function billSummary(order: BillSummaryInput): BillSummary {
  if (order.status === 'CLOSED' && order.totalSnapshot != null) {
    return {
      food: order.subtotalSnapshot ?? 0,
      discount: order.discountAmountSnapshot ?? 0,
      service: order.serviceChargeSnapshot ?? 0,
      total: order.totalSnapshot,
      charged: true,
    };
  }
  let food = 0;
  let service = 0;
  for (const line of order.lines) {
    if (line.isCanceled) continue;
    if (line.menuItemKind === 'SERVICE') service += line.price * line.quantity;
    else food += line.price * line.quantity;
  }
  return { food, discount: 0, service, total: food + service, charged: false };
}
