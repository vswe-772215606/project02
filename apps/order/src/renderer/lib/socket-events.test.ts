import { describe, expect, it } from 'vitest';
import {
  INVALIDATING_SOCKET_EVENTS,
  RECONNECT_INVALIDATIONS,
  SOCKET_INVALIDATIONS,
  shutdownNotice,
} from './socket-events';

describe('SOCKET_INVALIDATIONS', () => {
  it('every order event refetches orders and the floor', () => {
    for (const event of ['order:updated', 'order:canceled', 'order:closed', 'order:transferred'] as const) {
      expect(SOCKET_INVALIDATIONS[event]).toEqual([['orders'], ['tables']]);
    }
  });

  it('every menu event refetches the menu', () => {
    expect(SOCKET_INVALIDATIONS['menu:changed']).toEqual([['menu']]);
    expect(SOCKET_INVALIDATIONS['menu:itemAvailability']).toEqual([['menu']]);
  });

  it('listens for exactly the events the master sends to waiters', () => {
    expect([...INVALIDATING_SOCKET_EVENTS].sort()).toEqual([
      'menu:changed',
      'menu:itemAvailability',
      'order:canceled',
      'order:closed',
      'order:transferred',
      'order:updated',
    ]);
  });

  it('has no entry for events the master never emits', () => {
    const events: readonly string[] = INVALIDATING_SOCKET_EVENTS;
    expect(events).not.toContain('ingredient:stockChanged');
    expect(events).not.toContain('connection:closed');
  });

  it('a reconnect refetches orders, the floor and the menu', () => {
    expect(RECONNECT_INVALIDATIONS).toEqual([['orders'], ['tables'], ['menu'], ['rules']]);
  });
});

describe('shutdownNotice', () => {
  it('returns the message the master sent', () => {
    const message = 'Master yangilanmoqda. Aloqa 1–2 daqiqaga uziladi.';
    expect(shutdownNotice({ reason: 'update', message })).toBe(message);
  });

  it('is null when there is nothing to show', () => {
    expect(shutdownNotice(undefined)).toBeNull();
    expect(shutdownNotice({ reason: 'update' })).toBeNull();
    expect(shutdownNotice({ message: '   ' })).toBeNull();
    expect(shutdownNotice({ message: 42 })).toBeNull();
  });
});
