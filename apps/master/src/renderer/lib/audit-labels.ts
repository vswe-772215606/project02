/**
 * User-facing Uzbek labels for AuditAction enum values. Update this when
 * a new action is added to schema.prisma's AuditAction enum.
 */
export const AUDIT_LABELS: Record<string, string> = {
  USER_CREATED: 'Foydalanuvchi yaratildi',
  USER_DEACTIVATED: 'Foydalanuvchi o‘chirildi',

  DISCOUNT_CREATED: 'Chegirma yaratildi',
  DISCOUNT_EDITED: 'Chegirma o‘zgartirildi',
  DISCOUNT_DELETED: 'Chegirma o‘chirildi',
  DISCOUNT_APPLIED: 'Chegirma qo‘llanildi',

  ORDER_CONFIRMED: "Buyurtma tasdiqlandi va to'landi",
  ORDER_CANCELED: 'Buyurtma bekor qilindi',
  ORDER_LINE_ADDED: "Hisobga taom qo'shildi",
  ORDER_LINE_CHANGED: "Hisobda miqdor o'zgardi",
  ORDER_LINE_REMOVED: 'Hisobdan taom olib tashlandi',
  // Historical only — walkout was removed 2026-08-14. Kept so old audit rows
  // still render a name and a tone. Do not add it back to the AUDIT_GROUPS
  // filter array below — that one drives filter chips for actions a user can
  // still cause, and none can produce this any more.
  WALKOUT_MARKED: 'To‘lamay ketdi',
  TABLE_TRANSFERRED: 'Stol o‘zgartirildi',
  RECEIPT_REPRINTED: 'Chek qaytadan chop etildi',

  SETTINGS_CHANGED: 'Sozlama o‘zgartirildi',
  SERVICE_CHARGE_WAIVED: 'Xizmat haqi olib tashlandi',

  // Xarajatlar (chiqim)
  EXPENSE_CREATED: 'Chiqim qo‘shildi',
  EXPENSE_REVERSED: 'Chiqim bekor qilindi',
  DAY_CORRECTED: 'O‘tgan kun tuzatildi',
  EXPENSE_RETURN_RECEIVED: 'Chiqim qaytarildi (qisman/to‘liq)',
  EXPENSE_WRITTEN_OFF: 'Chiqim hisobdan chiqarildi',
  WAITER_PAYOUT_RECORDED: 'Ofitsiantga maosh berildi',

  // Qarz
  DEBT_CREATED: 'Qarz ochildi',
  DEBT_PAYMENT_RECORDED: 'Qarz to‘lovi qabul qilindi',
  DEBT_CLOSED: 'Qarz yopildi',
  DEBT_WRITTEN_OFF: 'Qarz hisobdan chiqarildi',

  // Mahsulot (ingredient)
  INGREDIENT_CREATED: 'Mahsulot yaratildi',
  INGREDIENT_UPDATED: 'Mahsulot o‘zgartirildi',
  INGREDIENT_ACTIVATED: 'Mahsulot faollashtirildi',
  INGREDIENT_DEACTIVATED: 'Mahsulot to‘xtatildi',
  INGREDIENT_DELETED: 'Mahsulot o‘chirildi',
  INGREDIENT_COST_ADJUSTED: 'Mahsulot tannarxi qo‘lda tuzatildi',

  // Xarid
  PURCHASE_RECORDED: 'Xarid kiritildi',
  PURCHASE_UPDATED: 'Xarid o‘zgartirildi',
  PURCHASE_REVERSED: 'Xarid bekor qilindi',

  // Retsept
  RECIPE_CREATED: 'Retsept yaratildi',
  RECIPE_UPDATED: 'Retsept o‘zgartirildi',
  RECIPE_ACTIVATED: 'Retsept faollashtirildi',
  RECIPE_DEACTIVATED: 'Retsept to‘xtatildi',
  RECIPE_DELETED: 'Retsept o‘chirildi',

  // Sanoq (stocktake)
  STOCKTAKE_OPENED: 'Sanoq boshlandi',
  STOCKTAKE_COMPLETED: 'Sanoq tugatildi',
  STOCKTAKE_VARIANCE_CATEGORIZED: 'Farq sababi belgilandi',

  // Yo‘qotish
  WASTE_RECORDED: 'Yo‘qotish yozildi',

  // Hisobot
  REPORT_SENT: 'Hisobot yuborildi',
  REPORT_SEND_FAILED: 'Hisobot yuborilmadi',

  // Kunni yopish
  DAY_CLOSED: 'Kun yopildi',
  DAY_CLOSE_CORRECTED: 'Kun yopilishi tuzatildi',
};

/**
 * Grouping for the action filter on the audit page.
 */
export const AUDIT_GROUPS: Array<{ label: string; values: string[] }> = [
  {
    label: 'Buyurtma',
    values: ['ORDER_CONFIRMED', 'ORDER_CANCELED', 'ORDER_LINE_ADDED', 'ORDER_LINE_CHANGED', 'ORDER_LINE_REMOVED', 'TABLE_TRANSFERRED', 'RECEIPT_REPRINTED', 'DISCOUNT_APPLIED', 'SERVICE_CHARGE_WAIVED'],
  },
  {
    label: 'Mahsulot va retsept',
    values: [
      'INGREDIENT_CREATED', 'INGREDIENT_UPDATED', 'INGREDIENT_ACTIVATED', 'INGREDIENT_DEACTIVATED',
      'INGREDIENT_DELETED', 'INGREDIENT_COST_ADJUSTED',
      'PURCHASE_RECORDED', 'PURCHASE_UPDATED', 'PURCHASE_REVERSED',
      'RECIPE_CREATED', 'RECIPE_UPDATED', 'RECIPE_ACTIVATED', 'RECIPE_DEACTIVATED', 'RECIPE_DELETED',
    ],
  },
  {
    label: 'Chiqim va qarz',
    values: [
      'EXPENSE_CREATED', 'EXPENSE_REVERSED', 'EXPENSE_RETURN_RECEIVED', 'EXPENSE_WRITTEN_OFF', 'WAITER_PAYOUT_RECORDED',
      'DAY_CORRECTED', 'DAY_CLOSED', 'DAY_CLOSE_CORRECTED',
      'DEBT_CREATED', 'DEBT_PAYMENT_RECORDED', 'DEBT_CLOSED', 'DEBT_WRITTEN_OFF',
    ],
  },
  {
    label: 'Sozlama va boshqaruv',
    values: ['SETTINGS_CHANGED', 'USER_CREATED', 'USER_DEACTIVATED', 'DISCOUNT_CREATED', 'DISCOUNT_EDITED', 'DISCOUNT_DELETED'],
  },
  {
    label: 'Sanoq va yo‘qotish',
    values: ['STOCKTAKE_OPENED', 'STOCKTAKE_COMPLETED', 'STOCKTAKE_VARIANCE_CATEGORIZED', 'WASTE_RECORDED'],
  },
];

/** The label of an audit row: a day correction of today's counted window says so (`sameDay` in its metadata). */
export function auditLabel(action: string, metadata: unknown): string {
  if (action === 'DAY_CORRECTED' && typeof metadata === 'object' && metadata !== null && (metadata as { sameDay?: unknown }).sameDay === true) {
    return 'Bugungi sanoq tuzatildi';
  }
  return AUDIT_LABELS[action] ?? action;
}

/**
 * Color tone for a given action, for badges on the audit page.
 */
export function auditActionTone(action: string): 'neutral' | 'success' | 'warning' | 'danger' | 'info' {
  if (
    ['ORDER_CANCELED', 'WALKOUT_MARKED', 'EXPENSE_REVERSED', 'EXPENSE_WRITTEN_OFF',
     'DEBT_WRITTEN_OFF', 'PURCHASE_REVERSED',
     'USER_DEACTIVATED', 'INGREDIENT_DEACTIVATED', 'INGREDIENT_DELETED',
     'RECIPE_DEACTIVATED', 'RECIPE_DELETED',
     'REPORT_SEND_FAILED'].includes(action)
  ) return 'danger';

  if (
    ['DISCOUNT_APPLIED', 'STOCKTAKE_VARIANCE_CATEGORIZED', 'SERVICE_CHARGE_WAIVED', 'ORDER_LINE_REMOVED', 'DAY_CORRECTED'].includes(action)
  ) return 'warning';

  if (
    ['ORDER_CONFIRMED', 'USER_CREATED', 'INGREDIENT_CREATED', 'INGREDIENT_ACTIVATED',
     'RECIPE_CREATED', 'RECIPE_ACTIVATED', 'DISCOUNT_CREATED',
     'EXPENSE_RETURN_RECEIVED', 'DEBT_PAYMENT_RECORDED', 'DEBT_CLOSED',
     'STOCKTAKE_COMPLETED', 'REPORT_SENT', 'DAY_CLOSED'].includes(action)
  ) return 'success';

  if (
    ['PURCHASE_RECORDED', 'EXPENSE_CREATED', 'DEBT_CREATED',
     'INGREDIENT_UPDATED', 'RECIPE_UPDATED', 'SETTINGS_CHANGED',
     'TABLE_TRANSFERRED', 'STOCKTAKE_OPENED', 'ORDER_LINE_ADDED', 'ORDER_LINE_CHANGED'].includes(action)
  ) return 'info';

  return 'neutral';
}
