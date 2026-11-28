/** A set's price: what addCombo will bill — each dish at its current price × its quantity. */
export function comboPrice(components: Array<{ quantity: number; menuItem: { price: { toString(): string } | number | string } }>): number {
  return components.reduce((sum, c) => sum + Number(String(c.menuItem.price)) * c.quantity, 0);
}
