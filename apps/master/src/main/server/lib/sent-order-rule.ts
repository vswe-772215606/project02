/**
 * Who may take something off a bill that has already been sent to the till.
 *
 * `decisions.md`: a waiter cancels and removes only while the order is a
 * DRAFT; once it is SENT that is the admin's. The server had drifted to
 * letting a waiter cancel a sent order, remove its lines and cut quantities
 * alone, with the portions going back to stock each time. The rule is back,
 * with one switch the owner holds (setting `waiter_sent_edits`, "true" to let
 * waiters do it as before). Adding to a sent bill is never restricted.
 */
export const WAITER_SENT_EDITS_KEY = 'waiter_sent_edits';

export const SENT_NEEDS_ADMIN_MESSAGE =
  "Yuborilgan buyurtmadan taomni olib tashlash yoki uni bekor qilish faqat kassada (admin) bajariladi";

export function sentChangeNeedsAdmin(input: {
  role: string;
  status: string;
  /** The owner's switch: waiters may change sent bills themselves. */
  waiterSentEdits: boolean;
}): boolean {
  return input.role === 'WAITER' && input.status === 'SENT' && !input.waiterSentEdits;
}
