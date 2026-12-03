import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { Session, User } from '@prisma/client';
import { Errors } from '../lib/errors';
import { isLoopbackAddress } from '../lib/loopback';
import { PinLockout, pinLockout } from '../lib/pin-lockout';
import { isSeedPassword, SEED_PASSWORD_REMOTE_MESSAGE, seedPasswordRefused } from '../lib/seed-password';
import { getPrisma } from '../lib/prisma';
import { sessionRepo } from '../repositories/session.repo';
import { userRepo } from '../repositories/user.repo';
import { kickUser } from '../socket';

const BCRYPT_ROUNDS = 10;
const PIN_BLACKLIST = new Set([
  '0000',
  '1111',
  '2222',
  '3333',
  '4444',
  '5555',
  '6666',
  '7777',
  '8888',
  '9999',
  '1234',
  '4321',
]);

type AuthResult = {
  token: string;
  user: User;
  /** The login used a first-start password; the screen tells the user to change it. */
  mustChangePassword?: boolean;
};

let seedPasswordsLocalOnly = false;

/** Set once at start-up. A packaged till refuses a first-start password from another device. */
export function configureAuth(options: { seedPasswordsLocalOnly: boolean }): void {
  seedPasswordsLocalOnly = options.seedPasswordsLocalOnly;
}

function ensureNotLocked(user: User): void {
  if (user.lockedUntil && user.lockedUntil > new Date()) {
    throw Errors.Locked(user.lockedUntil);
  }
}

async function recordFailedLogin(user: User): Promise<never> {
  const updated = await userRepo.incrementFailedLogins(user.id);

  if (updated.failedLogins >= 5) {
    const lockedUntil = new Date(Date.now() + 5 * 60 * 1000);
    await userRepo.setLockedUntil(user.id, lockedUntil);
    throw Errors.Locked(lockedUntil);
  }

  throw Errors.Unauthorized();
}

/**
 * Wrong passwords, per device — the same rule PIN login has. Without it the only
 * brake on password guessing was the account's own lock, and `/login` answered
 * unknown usernames without counting anything.
 */
const passwordLockout = new PinLockout();

async function createSession(user: User, deviceLabel: string | undefined, expiresAt: Date): Promise<AuthResult> {
  const token = crypto.randomBytes(32).toString('base64url');
  // One transaction: the old session goes and the new one appears together.
  // These were separate writes, and a failure between them left the user with
  // no session at all, or with two.
  await getPrisma().$transaction(async (tx) => {
    await userRepo.resetFailedLogins(user.id, tx);
    await sessionRepo.deleteByUserId(user.id, tx);
    await sessionRepo.create({
      token,
      deviceLabel: deviceLabel ?? null,
      expiresAt,
      user: {
        connect: {
          id: user.id,
        },
      },
    }, tx);
  });
  // After the commit: the sockets of the session just replaced. The new
  // client connects only once it has the token this returns.
  kickUser(user.id);

  return { token, user };
}

export const authService = {
  async hashPassword(plain: string): Promise<string> {
    if (!plain.trim()) {
      throw Errors.Validation('Password is required');
    }
    // Nobody is given, or keeps, a password that is printed in the source.
    if (isSeedPassword(plain)) {
      throw Errors.Validation("Bu parol hammaga ma'lum — boshqasini tanlang");
    }
    return bcrypt.hash(plain, BCRYPT_ROUNDS);
  },

  async hashPin(plain: string): Promise<string> {
    if (!/^\d{4}$/.test(plain)) {
      throw Errors.Validation('PIN must be exactly 4 digits');
    }
    if (PIN_BLACKLIST.has(plain)) {
      throw Errors.Validation('PIN is too easy');
    }
    return bcrypt.hash(plain, BCRYPT_ROUNDS);
  },

  /**
   * Password login. A wrong password counts against the device it came from:
   * five misses (an unknown username is one) make that device wait five
   * minutes. One attempt per device runs at a time, for the reason given at
   * `loginPin`.
   *
   * From the network a wrong password also counts against the account, and a
   * locked account is refused. The till's own screen is exempt from the
   * account's lock: anyone on the Wi-Fi could keep the owner's account locked
   * by guessing at it, and the owner could then not open their own till. The
   * device lock is the brake there.
   */
  async login(username: string, password: string, deviceLabel?: string, deviceKey = 'unknown'): Promise<AuthResult> {
    const now = Date.now();
    const deviceLockedUntil = passwordLockout.lockedUntil(deviceKey, now);
    if (deviceLockedUntil !== null) {
      throw Errors.Locked(new Date(deviceLockedUntil));
    }
    if (!passwordLockout.tryBegin(deviceKey)) {
      throw Errors.Conflict('Oldingi urinish hali tugamadi, biroz kuting');
    }

    try {
      const user = await userRepo.findByUsername(username);
      if (!user || !user.isActive || !user.passwordHash) {
        const lockedUntil = passwordLockout.recordMiss(deviceKey, now);
        if (lockedUntil !== null) throw Errors.Locked(new Date(lockedUntil));
        throw Errors.Unauthorized();
      }

      const fromTill = isLoopbackAddress(deviceKey);
      if (!fromTill) ensureNotLocked(user);
      const ok = await bcrypt.compare(password, user.passwordHash);

      if (!ok) {
        const lockedUntil = passwordLockout.recordMiss(deviceKey, now);
        if (lockedUntil !== null) {
          console.warn('[auth] password device locked', deviceKey, new Date(lockedUntil).toISOString());
        }
        if (fromTill) {
          if (lockedUntil !== null) throw Errors.Locked(new Date(lockedUntil));
          throw Errors.Unauthorized();
        }
        return await recordFailedLogin(user);
      }

      if (seedPasswordRefused({ password, fromTill, enforce: seedPasswordsLocalOnly })) {
        throw Errors.Forbidden(SEED_PASSWORD_REMOTE_MESSAGE);
      }

      const session = await createSession(user, deviceLabel, new Date(now + 8 * 60 * 60 * 1000));
      return isSeedPassword(password) ? { ...session, mustChangePassword: true } : session;
    } finally {
      passwordLockout.end(deviceKey);
    }
  },

  /**
   * PIN login. The PIN is compared first, and only the matched waiter's own lock
   * applies to them. A PIN that matches nobody counts against the device it came
   * from — five lock that device for five minutes, never the floor (PRD 14 G5).
   * `deviceKey` is the client's address. A device runs one attempt at a time:
   * parallel guesses would all pass the lock check before the first miss is
   * counted, and a late correct PIN would erase the lock the misses had set.
   */
  async loginPin(pin: string, deviceLabel: string | undefined, deviceKey: string): Promise<AuthResult> {
    const now = Date.now();
    const deviceLockedUntil = pinLockout.lockedUntil(deviceKey, now);
    if (deviceLockedUntil !== null) {
      throw Errors.Locked(new Date(deviceLockedUntil));
    }
    if (!pinLockout.tryBegin(deviceKey)) {
      throw Errors.Conflict('Oldingi urinish hali tugamadi, biroz kuting');
    }

    try {
      const waiters = await userRepo.findActiveByPin(pin);
      for (const waiter of waiters) {
        if (!waiter.pinHash) {
          continue;
        }
        if (await bcrypt.compare(pin, waiter.pinHash)) {
          ensureNotLocked(waiter);
          // `await` keeps the device claimed until the session exists.
          return await createSession(waiter, deviceLabel, new Date(now + 30 * 24 * 60 * 60 * 1000));
        }
      }

      const lockedUntil = pinLockout.recordMiss(deviceKey, now);
      if (lockedUntil !== null) {
        console.warn('[auth] PIN device locked', deviceKey, new Date(lockedUntil).toISOString());
        throw Errors.Locked(new Date(lockedUntil));
      }
      throw Errors.Unauthorized();
    } finally {
      pinLockout.end(deviceKey);
    }
  },

  async logout(token: string): Promise<void> {
    const session = await sessionRepo.findByToken(token);
    await sessionRepo.deleteByToken(token);
    if (session) {
      kickUser(session.userId, { code: 'LOGGED_OUT' });
    }
  },

  async validateSession(token: string): Promise<(Session & { user: User }) | null> {
    const session = await sessionRepo.findActiveByToken(token);
    if (!session) {
      return null;
    }
    return session;
  },
};
