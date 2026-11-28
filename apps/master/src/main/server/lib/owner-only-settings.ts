/**
 * Settings only the OWNER may read or change: the Telegram bot's secrets and the owner's own
 * alert switches. ONE list: `settingsService.getAll` hides these from ADMIN, `canEdit` gives
 * them to OWNER only, the audit row stores `***` for their value, and an audit row listed to
 * anyone but OWNER has its values redacted (rows written before `***` held the raw value).
 */
export const OWNER_ONLY_SETTING_KEYS: readonly string[] = [
  'daily_report_telegram_enabled',
  'monthly_report_telegram_enabled',
  'monthly_report_telegram_time',
  'telegram_bot_token',
  'owner_telegram_chat_id',
  'alerts_telegram_enabled',
  'alert_discount_threshold',
  'alert_expense_threshold',
  'alert_low_stock_enabled',
];

export const REDACTED = '***';
const VALUE_FIELDS = ['value', 'before', 'after', 'oldValue', 'newValue'] as const;

export function isOwnerOnlySetting(key: string): boolean {
  return OWNER_ONLY_SETTING_KEYS.includes(key);
}

/** The value a SETTINGS_CHANGED audit row stores. */
export function auditValueFor(key: string, value: string): string {
  return isOwnerOnlySetting(key) ? REDACTED : value;
}

type AuditRowLike = { action: string; metadata: unknown };

/**
 * The row as `role` may see it: a SETTINGS_CHANGED row for an owner-only key keeps its key (the
 * reader sees that it changed) but every value field reads `***` unless the reader is OWNER.
 * Returns the same object when nothing is hidden; never mutates its input.
 */
export function redactAuditRow<T extends AuditRowLike>(row: T, role: string): T {
  if (role === 'OWNER' || row.action !== 'SETTINGS_CHANGED') return row;
  const m = row.metadata;
  if (typeof m !== 'object' || m === null || Array.isArray(m)) return row;
  const meta = m as Record<string, unknown>;
  if (typeof meta.key !== 'string' || !isOwnerOnlySetting(meta.key)) return row;
  const hidden: Record<string, unknown> = { ...meta };
  for (const f of VALUE_FIELDS) if (f in hidden) hidden[f] = REDACTED;
  return { ...row, metadata: hidden };
}
