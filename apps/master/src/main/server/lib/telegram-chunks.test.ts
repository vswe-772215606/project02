import { describe, expect, it } from 'vitest';
import { chunkTelegramLines } from './telegram-chunks';

const HEADER = "📦 <b>Omborxona qoldig'i</b>";

describe('chunkTelegramLines', () => {
  it('what fits is one message with the header and no part number', () => {
    expect(chunkTelegramLines(HEADER, ['a', 'b'])).toEqual([`${HEADER}\n\na\nb`]);
  });
  it('a long list splits into numbered parts, each within the limit, every line once', () => {
    const lines = Array.from({ length: 30 }, (_, i) => `${String(i).padStart(2, '0')}${'x'.repeat(38)}`);
    const parts = chunkTelegramLines(HEADER, lines, 300);
    const body = parts.map((p) => p.split('\n\n')[1]).join('\n').split('\n');
    expect({
      several: parts.length > 1,
      fit: parts.every((p) => p.length <= 300),
      firstHeader: parts[0]!.startsWith(`${HEADER} — 1/${parts.length}\n\n`),
      lines: body,
    }).toEqual({ several: true, fit: true, firstHeader: true, lines });
  });
  it('a single line longer than the limit is cut, never sent over it', () => {
    expect(chunkTelegramLines(HEADER, ['y'.repeat(500)], 200).every((p) => p.length <= 200)).toBe(true);
  });
});
