import { describe, expect, it } from 'vitest';
import { reloadDecision, RELOAD_LIMIT, RELOAD_WINDOW_MS } from './renderer-recovery';

const T0 = 1_000_000;

describe('a dead admin window', () => {
  it('is reloaded after a crash', () => {
    expect(reloadDecision('crashed', [], T0)).toEqual({ reload: true, recent: [T0] });
  });

  it('is reloaded when the system killed it or it ran out of memory', () => {
    expect(['killed', 'oom', 'launch-failed', 'abnormal-exit'].map((r) => reloadDecision(r, [], T0).reload))
      .toEqual([true, true, true, true]);
  });

  it('is left alone after a clean exit', () => {
    expect(reloadDecision('clean-exit', [], T0)).toEqual({ reload: false, recent: [] });
  });

  it('stops after three reloads inside a minute, so a broken build cannot loop', () => {
    let recent: number[] = [];
    const outcomes: boolean[] = [];
    for (let i = 0; i < RELOAD_LIMIT + 2; i += 1) {
      const d = reloadDecision('crashed', recent, T0 + i * 1000);
      recent = d.recent;
      outcomes.push(d.reload);
    }
    expect(outcomes).toEqual([true, true, true, false, false]);
  });

  it('reloads again once the earlier crashes are more than a minute old', () => {
    const recent = [T0, T0 + 1000, T0 + 2000];
    expect(reloadDecision('crashed', recent, T0 + 2000 + RELOAD_WINDOW_MS)).toEqual({
      reload: true,
      recent: [T0 + 2000 + RELOAD_WINDOW_MS],
    });
  });
});
