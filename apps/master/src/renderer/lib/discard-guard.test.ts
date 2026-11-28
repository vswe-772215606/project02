import { describe, expect, it } from 'vitest';
import { DISCARD_WARNING, FRESH_DISCARD, isTyped, pressClose, typedAgain } from './discard-guard';

describe('pressClose', () => {
  it('leaves at once when nothing is typed', () => {
    expect(pressClose(FRESH_DISCARD, false)).toEqual({ close: true, state: FRESH_DISCARD });
  });

  it('warns on the first press when something is typed, and leaves on the second', () => {
    const first = pressClose(FRESH_DISCARD, true);
    expect(first).toEqual({ close: false, state: { warned: true } });
    expect(pressClose(first.state, true)).toEqual({ close: true, state: FRESH_DISCARD });
  });

  it('leaves on a warned press even if the field was cleared meanwhile', () => {
    expect(pressClose({ warned: true }, false).close).toBe(true);
  });
});

describe('typedAgain', () => {
  it('clears a warning, so the next press warns again', () => {
    const warned = pressClose(FRESH_DISCARD, true).state;
    const cleared = typedAgain(warned);
    expect(cleared).toEqual(FRESH_DISCARD);
    expect(pressClose(cleared, true).close).toBe(false);
  });

  it('leaves a fresh state as it is', () => {
    expect(typedAgain(FRESH_DISCARD)).toBe(FRESH_DISCARD);
  });
});

describe('isTyped and the words', () => {
  it('blanks do not count as typed', () => {
    expect([isTyped(''), isTyped('  '), isTyped('0'), isTyped('Gaz')]).toEqual([false, false, true, true]);
  });

  it('the warning line is the agreed Uzbek text', () => {
    expect(DISCARD_WARNING).toBe("Kiritilgan ma'lumot o'chadi. Chiqish uchun yana Esc bosing.");
  });
});
