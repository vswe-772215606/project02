import { describe, expect, it } from 'vitest';
import { isLoopbackAddress } from './loopback';

describe('a request from the till itself', () => {
  it('is any loopback address, in either family', () => {
    expect(['127.0.0.1', '127.0.1.1', '::1', '::ffff:127.0.0.1'].map(isLoopbackAddress)).toEqual([true, true, true, true]);
  });

  it('is never a device on the network, nor an address that was not given', () => {
    expect(['192.168.1.132', '::ffff:192.168.1.20', '10.127.0.1', '1127.0.0.1', 'unknown', '', undefined, null].map(isLoopbackAddress))
      .toEqual([false, false, false, false, false, false, false, false]);
  });
});
