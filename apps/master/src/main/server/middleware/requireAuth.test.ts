import type { NextFunction, Request, Response } from 'express';
import { afterEach, describe, expect, it, vi } from 'vitest';

const touch = vi.hoisted(() => vi.fn<(id: string) => Promise<unknown>>());
vi.mock('../repositories/session.repo', () => ({ sessionRepo: { touchLastUsed: touch } }));
vi.mock('../services/auth.service', () => ({
  authService: {
    validateSession: vi.fn(async () => ({ id: 's1', token: 't', user: { id: 'u1', role: 'ADMIN', fullName: 'Admin' } })),
  },
}));

import { requireAuth } from './requireAuth';

const request = (authorization?: string) =>
  ({ header: (name: string) => (name === 'Authorization' ? authorization : undefined) }) as unknown as Request;

describe('requireAuth', () => {
  afterEach(() => vi.restoreAllMocks());

  it('a failed session touch is logged, never an unhandled rejection, and the request goes on', async () => {
    touch.mockRejectedValueOnce(new Error('SQLITE_BUSY'));
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    const next = vi.fn() as unknown as NextFunction;
    try {
      await requireAuth(request('Bearer t'), {} as Response, next);
      await new Promise((resolve) => setImmediate(resolve));
    } finally {
      process.off('unhandledRejection', unhandled);
    }
    expect({
      next: (next as unknown as ReturnType<typeof vi.fn>).mock.calls,
      logged: logged.mock.calls.map((call) => call[0]),
      unhandled: unhandled.mock.calls.length,
    }).toEqual({ next: [[]], logged: ['[requireAuth] session touch failed'], unhandled: 0 });
  });

  it('no token answers 401', async () => {
    const next = vi.fn() as unknown as NextFunction;
    await requireAuth(request(undefined), {} as Response, next);
    expect((next as unknown as ReturnType<typeof vi.fn>).mock.calls[0]?.[0]).toMatchObject({ httpStatus: 401, code: 'UNAUTHORIZED' });
  });
});
