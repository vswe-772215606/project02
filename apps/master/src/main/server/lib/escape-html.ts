/**
 * Owner messages go to Telegram as HTML, so a name, reason or note typed by a
 * person must not be read as markup: one stray "<" or "&" makes Telegram refuse
 * the whole message. Every typed value in a message passes through here.
 */
export function escapeHtml(value: unknown): string {
  return String(value ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
