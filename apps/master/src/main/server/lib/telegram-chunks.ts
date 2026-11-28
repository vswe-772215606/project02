export const TELEGRAM_MESSAGE_LIMIT = 4096;

const CLOSE_BOLD = '</b>';

/** How many <b> are still open at the end of `html` (a cut line has no later </b>). */
function openBold(html: string): number {
  let open = 0;
  for (const tag of html.matchAll(/<(\/?)b>/g)) open += tag[1] ? -1 : 1;
  return Math.max(open, 0);
}

/**
 * Cuts one over-long line to at most `budget` characters without breaking what
 * Telegram parses: never inside a tag or an entity, never between the halves of
 * a surrogate pair, and a <b> left open is closed within the budget. A line that
 * already fits is returned as it is.
 */
function cutLine(raw: string, budget: number): string {
  const max = Math.max(0, budget);
  if (raw.length <= max) return raw;
  for (let room = max; room > 0; ) {
    let cut = raw.slice(0, room);
    const lt = cut.lastIndexOf('<');
    if (lt > cut.lastIndexOf('>')) cut = cut.slice(0, lt);
    const amp = cut.lastIndexOf('&');
    if (amp >= 0 && amp > cut.lastIndexOf(';') && /^&#?\w*$/.test(cut.slice(amp))) cut = cut.slice(0, amp);
    const last = cut.charCodeAt(cut.length - 1);
    if (last >= 0xd800 && last <= 0xdbff) cut = cut.slice(0, -1);
    const closing = CLOSE_BOLD.repeat(openBold(cut));
    if (cut.length + closing.length <= max) return cut + closing;
    room = cut.length - (cut.length + closing.length - max);
  }
  return '';
}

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
    const line = cutLine(raw, budget);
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
