import { describe, expect, it } from 'vitest';
import { deactivates, roleChanges, userUpdateRefusal, type UserUpdateFacts } from './user-update-guard';

const admin = { role: 'ADMIN' as const, isActive: true, hasUsername: true, hasPassword: true, hasPin: false };
const owner = { ...admin, role: 'OWNER' as const };
const waiter = { role: 'WAITER' as const, isActive: true, hasUsername: false, hasPassword: false, hasPin: true };

const ask = (facts: Partial<UserUpdateFacts>) => userUpdateRefusal({
  actorRole: 'OWNER',
  existing: admin,
  change: {},
  activeOwners: 2,
  ...facts,
});

describe('editing a staff record', () => {
  it('an admin cannot make anyone owner — themselves included', () => {
    expect(ask({ actorRole: 'ADMIN', existing: admin, change: { role: 'OWNER' } })).toBe('ROLE_CHANGE');
  });

  it('an admin cannot change any role at all', () => {
    expect([
      ask({ actorRole: 'ADMIN', existing: waiter, change: { role: 'ADMIN', username: 'a', password: 'secret' } }),
      ask({ actorRole: 'ADMIN', existing: admin, change: { role: 'WAITER', pin: '5738' } }),
    ]).toEqual(['ROLE_CHANGE', 'ROLE_CHANGE']);
  });

  it('an admin still edits names, PINs and passwords, and the form may send the unchanged role', () => {
    expect([
      ask({ actorRole: 'ADMIN', existing: waiter, change: { role: 'WAITER', fullName: 'Aziz', pin: '5738' } as UserUpdateFacts['change'] }),
      ask({ actorRole: 'ADMIN', existing: admin, change: { role: 'ADMIN', password: 'secret' } }),
      ask({ actorRole: 'ADMIN', existing: waiter, change: { isActive: false } }),
    ]).toEqual([null, null, null]);
  });

  it("an admin cannot touch an owner's record", () => {
    expect(ask({ actorRole: 'ADMIN', existing: owner, change: { password: 'x' } })).toBe('OWNER_RECORD');
  });

  it('the last active owner cannot be demoted or switched off, by anyone', () => {
    expect([
      ask({ existing: owner, change: { role: 'ADMIN' }, activeOwners: 1 }),
      ask({ existing: owner, change: { isActive: false }, activeOwners: 1 }),
    ]).toEqual(['LAST_OWNER', 'LAST_OWNER']);
  });

  it('with a second active owner, one of them may be demoted or switched off', () => {
    expect([
      ask({ existing: owner, change: { role: 'ADMIN' }, activeOwners: 2 }),
      ask({ existing: owner, change: { isActive: false }, activeOwners: 2 }),
    ]).toEqual([null, null]);
  });

  it('the last owner may still change their own name and password', () => {
    expect(ask({ existing: owner, change: { password: 'new-secret' }, activeOwners: 1 })).toBeNull();
  });

  it('an inactive owner is not the last active owner: switching it off again changes nothing', () => {
    expect(ask({ existing: { ...owner, isActive: false }, change: { isActive: false }, activeOwners: 1 })).toBeNull();
  });

  it('a waiter made admin needs a username and a password', () => {
    expect([
      ask({ existing: waiter, change: { role: 'ADMIN' } }),
      ask({ existing: waiter, change: { role: 'ADMIN', username: 'aziz' } }),
      ask({ existing: waiter, change: { role: 'ADMIN', username: 'aziz', password: 'secret' } }),
    ]).toEqual(['NEEDS_LOGIN', 'NEEDS_LOGIN', null]);
  });

  it('an admin made waiter needs a PIN; clearing the username on the way is fine', () => {
    expect([
      ask({ existing: admin, change: { role: 'WAITER', username: null } }),
      ask({ existing: admin, change: { role: 'WAITER', username: null, pin: '5738' } }),
    ]).toEqual(['NEEDS_PIN', null]);
  });

  it('a role change that clears the username of a non-waiter is refused', () => {
    expect(ask({ existing: admin, change: { role: 'OWNER', username: null } })).toBe('NEEDS_LOGIN');
  });

  it('knows a role change from an unchanged role, and a switch-off from a no-op', () => {
    expect([
      roleChanges({ existing: admin, change: { role: 'ADMIN' } }),
      roleChanges({ existing: admin, change: {} }),
      roleChanges({ existing: admin, change: { role: 'OWNER' } }),
      deactivates({ existing: admin, change: { isActive: false } }),
      deactivates({ existing: { ...admin, isActive: false }, change: { isActive: false } }),
    ]).toEqual([false, false, true, true, false]);
  });
});
