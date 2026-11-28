export const TELEGRAM_MESSAGE_LIMIT = 4096;

/**
 * Packs lines into as few Telegram messages as fit under `limit`, in order.
 * With more than one, each header gains " — k/n" so the owner can tell they
 * belong together. Measured on the raw HTML, which is never shorter than what
 * Telegram counts, so a part never comes back as too long.
 */
export function chunkTelegramLines(header: string, lines: string[], limit = TELEGRAM_MESSAGE_LIMIT): string[] {
  const budget = limit - header.length - ' — 99/99'.length - 2; // "\n\n" after the header
  const parts: string[][] = [];
  let current: string[] = [];
  let size = 0;
  for (const raw of lines) {
    const line = raw.length > budget ? raw.slice(0, budget) : raw;
    const cost = (current.length > 0 ? 1 : 0) + line.length;
    if (current.length > 0 && size + cost > budget) {
      parts.push(current);
      current = [];
      size = 0;
    }
    size += (current.length > 0 ? 1 : 0) + line.length;
    current.push(line);
  }
  parts.push(current);
  return parts.map((part, i) => `${parts.length > 1 ? `${header} — ${i + 1}/${parts.length}` : header}\n\n${part.join('\n')}`);
}
