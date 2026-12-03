import { describe, expect, it } from 'vitest';
import { CLOSE_PROMPT, closeAction } from './window-close';

const till = { packaged: true, appQuitting: false, confirmed: false, promptOpen: false };

describe("closing the till's window", () => {
  it('asks before a packaged till closes', () => {
    expect(closeAction(till)).toBe('ask');
  });

  it('does not stack a second question on the first', () => {
    expect(closeAction({ ...till, promptOpen: true })).toBe('wait');
  });

  it('closes once the operator has said so', () => {
    expect(closeAction({ ...till, confirmed: true })).toBe('close');
  });

  it('never questions a quit the app started itself: an update, a failed start', () => {
    expect(closeAction({ ...till, appQuitting: true })).toBe('close');
    expect(closeAction({ ...till, appQuitting: true, promptOpen: true })).toBe('close');
  });

  it('leaves a development window alone', () => {
    expect(closeAction({ ...till, packaged: false })).toBe('close');
  });

  it('keeps the window open on Esc and on Enter', () => {
    expect(CLOSE_PROMPT.buttons[CLOSE_PROMPT.keepIndex]).toBe('Ochiq qoldirish');
    expect(CLOSE_PROMPT.buttons[CLOSE_PROMPT.closeIndex]).toBe('Yopish');
  });
});
