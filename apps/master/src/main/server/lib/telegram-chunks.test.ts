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

  const count = (text: string, tag: string) => text.split(tag).length - 1;
  const loneSurrogate = (text: string) => /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(text);

  it('a 6 000-character dish name inside <b> is cut inside the limit with its markup closed and no split emoji', () => {
    for (const unit of ['x', '🍲', '&amp;']) {
      const dish = `<b>${unit.repeat(Math.ceil(6000 / unit.length))}</b>`;
      const parts = chunkTelegramLines(HEADER, [dish, 'oxirgi qator'], 4096);
      expect(parts.every((p) => p.length <= 4096), unit).toBe(true);
      expect(parts.every((p) => count(p, '<b>') === count(p, '</b>')), unit).toBe(true);
      expect(parts.some((p) => loneSurrogate(p)), unit).toBe(false);
      expect(parts.some((p) => /<[^>]*$|&[^;\s]*$/.test(p.split('\n\n')[1]!.split('\n')[0]!)), unit).toBe(false);
    }
  });
  it('a cut that would land inside a tag or an entity backs up to before it', () => {
    const budget = 200 - HEADER.length - ' — 99/99'.length - 2;
    const lines = [`${'a'.repeat(budget - 2)}</b>`, `${'b'.repeat(budget - 3)}&amp;zz`];
    const parts = chunkTelegramLines(HEADER, lines, 200);
    const bodies = parts.map((p) => p.split('\n\n')[1]!);
    expect(bodies[0]).toBe('a'.repeat(budget - 2));
    expect(bodies[1]).toBe('b'.repeat(budget - 3));
  });
  it('a header too long for the limit still never goes negative', () => {
    expect(() => chunkTelegramLines('h'.repeat(300), ['abc'], 200)).not.toThrow();
  });
  it('every part k of n carries its own k/n header', () => {
    const lines = Array.from({ length: 60 }, (_, i) => `${String(i).padStart(2, '0')}${'x'.repeat(38)}`);
    const parts = chunkTelegramLines(HEADER, lines, 300);
    expect(parts.length).toBeGreaterThan(2);
    parts.forEach((part, i) => expect(part.startsWith(`${HEADER} — ${i + 1}/${parts.length}\n\n`)).toBe(true));
  });
});
