/**
 * The passwords a first start gives its two logins. They are in the source,
 * so they are known to anyone: a till still using one accepts it only from its
 * own screen, never from the network, and is told to change it.
 */
export const SEED_PASSWORDS: readonly string[] = ['owner123', 'admin123'];

export const SEED_PASSWORD_REMOTE_MESSAGE =
  "Boshlang'ich parol bilan faqat kassaning o'zidan kirish mumkin. Avval kassada parolni o'zgartiring.";

export function isSeedPassword(password: string): boolean {
  return SEED_PASSWORDS.includes(password);
}

/**
 * True when a correct login must still be refused: a first-start password,
 * sent from another device, on a till that enforces the rule (a packaged
 * build; a development server is reached through Docker and never looks local).
 */
export function seedPasswordRefused(input: { password: string; fromTill: boolean; enforce: boolean }): boolean {
  return input.enforce && !input.fromTill && isSeedPassword(input.password);
}
