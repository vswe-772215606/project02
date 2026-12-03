/**
 * The three kinds of Chiqim, and which of them reduce profit.
 *
 *   OPERATING      Xarajat: gas, wages, rent. Leaves the till and reduces profit.
 *   FOOD_PURCHASE  Mahsulot xaridi: food bought. Leaves the till; profit sees it only as the
 *                  tan narx of the dishes sold (money rules D15), never a second time here.
 *   OWNER_DRAW     Egasi oldi: cash the owner takes. Leaves the till; it is the owner's own
 *                  money, not a cost, so profit never sees it.
 *
 * A kind is its built-in category, so every surface that sums by category agrees with every
 * surface that asks "is this Xarajat". Any other category is an ordinary expense.
 */
export type ExpenseKind = 'OPERATING' | 'FOOD_PURCHASE' | 'OWNER_DRAW';

export const FOOD_PURCHASE_CATEGORY_ID = 'seed-cat-ingredients';
export const OPERATING_CATEGORY_ID = 'seed-cat-operational';
export const OWNER_DRAW_CATEGORY_ID = 'seed-cat-owner-draw';
export const OWNER_DRAW_CATEGORY_NAME = 'Egasi oldi';

/** Categories whose money leaves the till without ever being Xarajat. */
export const NOT_XARAJAT_CATEGORY_IDS: readonly string[] = [FOOD_PURCHASE_CATEGORY_ID, OWNER_DRAW_CATEGORY_ID];

export function countsAsXarajat(categoryId: string): boolean {
  return !NOT_XARAJAT_CATEGORY_IDS.includes(categoryId);
}

export function kindOfCategory(categoryId: string): ExpenseKind {
  if (categoryId === FOOD_PURCHASE_CATEGORY_ID) return 'FOOD_PURCHASE';
  if (categoryId === OWNER_DRAW_CATEGORY_ID) return 'OWNER_DRAW';
  return 'OPERATING';
}

export function categoryOfKind(kind: ExpenseKind): string {
  if (kind === 'FOOD_PURCHASE') return FOOD_PURCHASE_CATEGORY_ID;
  if (kind === 'OWNER_DRAW') return OWNER_DRAW_CATEGORY_ID;
  return OPERATING_CATEGORY_ID;
}

/** An avans is owed back; a food purchase and the owner's own money are not. */
export function mayBeRepayable(kind: ExpenseKind): boolean {
  return kind === 'OPERATING';
}

/** The words after a correction's line in the owner's message: "(Mahsulot xaridi)", "(Egasi oldi)" or nothing. */
export function kindTag(kind: ExpenseKind): string {
  if (kind === 'FOOD_PURCHASE') return ' (Mahsulot xaridi)';
  if (kind === 'OWNER_DRAW') return ` (${OWNER_DRAW_CATEGORY_NAME})`;
  return '';
}
