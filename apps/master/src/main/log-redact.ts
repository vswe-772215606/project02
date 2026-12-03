/**
 * Secrets that must never reach a log file.
 *
 * The Telegram bot token is part of every Bot API URL
 * (`https://api.telegram.org/bot<id>:<secret>/sendMessage`), and a failed request
 * carries that URL in its error text and stack. Logs are copied off the till for
 * support, so the token is cut out where the line is written.
 */
const BOT_TOKEN = /\d{6,}:[A-Za-z0-9_-]{30,}/g;
/** A session token in a logged header or request dump. */
const BEARER = /(Bearer\s+)[A-Za-z0-9._~+/=-]{16,}/gi;

export const REDACTED = '[yashirilgan]';

/** Never throws: a logger that fails on odd input loses the line it was asked to keep. */
export function redactSecrets(text: string): string {
  try {
    return text.replace(BOT_TOKEN, REDACTED).replace(BEARER, `$1${REDACTED}`);
  } catch {
    return text;
  }
}
