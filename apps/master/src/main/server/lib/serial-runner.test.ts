import { describe, expect, it } from 'vitest';
import { createSerialRunner } from './serial-runner';

const tick = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('createSerialRunner', () => {
  it('runs one job at a time, in the order they arrive', async () => {
    const run = createSerialRunner();
    const log: string[] = [];
    const job = (name: string, ms: number) => run(async () => { log.push(`${name} start`); await tick(ms); log.push(`${name} end`); return name; });
    expect(await Promise.all([job('a', 30), job('b', 1)])).toEqual(['a', 'b']);
    expect(log).toEqual(['a start', 'a end', 'b start', 'b end']);
  });

  it('a failed job rejects its caller and does not stop the next', async () => {
    const run = createSerialRunner();
    const failed = run(async () => { throw new Error('boom'); });
    const next = run(async () => 'ok');
    await expect(failed).rejects.toThrow('boom');
    await expect(next).resolves.toBe('ok');
  });
});
