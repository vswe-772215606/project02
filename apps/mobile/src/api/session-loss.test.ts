import { describe, expect, it } from 'vitest';
import { isSessionLoss } from './session-loss';

describe('isSessionLoss', () => {
  it('a 401 to a request that carried a session ends it', () => {
    expect(isSessionLoss(401, true)).toBe(true);
  });
  it('a 401 to a login without a session is a wrong PIN', () => {
    expect(isSessionLoss(401, false)).toBe(false);
  });
  it('another refusal is not session loss', () => {
    expect(isSessionLoss(403, true)).toBe(false);
  });
});
