import { Prisma, UserRole } from '@prisma/client';
import { Errors, AppError } from '../lib/errors';
import { sessionRepo } from '../repositories/session.repo';
import { userRepo } from '../repositories/user.repo';
import { auditService } from './audit.service';
import { authService } from './auth.service';
import { kickUser } from '../socket';
import { getPrisma } from '../lib/prisma';
import { deactivates, roleChanges, userUpdateRefusal, type UserUpdateRefusal } from '../lib/user-update-guard';

const REFUSALS: Record<UserUpdateRefusal, () => AppError> = {
  OWNER_RECORD: () => Errors.Forbidden("Ega (Owner) ma'lumotlarini faqat boshqa Ega o'zgartira oladi"),
  ROLE_CHANGE: () => Errors.Forbidden("Lavozimni faqat Ega o'zgartira oladi"),
  LAST_OWNER: () => Errors.Conflict("Oxirgi faol egasini o'chirib yoki lavozimini o'zgartirib bo'lmaydi"),
  NEEDS_LOGIN: () => Errors.Validation('Admin yoki Ega uchun foydalanuvchi nomi va parol kerak'),
  NEEDS_PIN: () => Errors.Validation('Ofitsiant uchun PIN kerak'),
};

export const userService = {
  async list(includeInactive = false) {
    return userRepo.findAll(includeInactive);
  },

  async create(
    input: {
      role: UserRole;
      fullName: string;
      username?: string;
      password?: string;
      pin?: string;
    },
    actor: { id: string; role: UserRole },
  ) {
    if (input.role === UserRole.OWNER && actor.role !== UserRole.OWNER) {
      throw Errors.Forbidden('Only owner can create owner users');
    }

    if (input.role === UserRole.WAITER) {
      if (!input.pin) {
        throw Errors.Validation('PIN is required for waiter');
      }
    } else if (!input.username || !input.password) {
      throw Errors.Validation('Username and password are required');
    }

    const passwordHash = input.password ? await authService.hashPassword(input.password) : null;
    const pinHash = input.pin ? await authService.hashPin(input.pin) : null;

    const user = await userRepo.create({
      username: input.username ?? null,
      passwordHash,
      pinHash,
      fullName: input.fullName,
      role: input.role,
    });

    await auditService.log({
      userId: actor.id,
      action: 'USER_CREATED',
      entityType: 'User',
      entityId: user.id,
      metadata: {
        role: user.role,
        fullName: user.fullName,
      },
    });

    return user;
  },

  async update(
    id: string,
    input: {
      fullName?: string;
      username?: string | null;
      password?: string;
      pin?: string;
      isActive?: boolean;
      role?: UserRole;
    },
    actor: { id: string; role: UserRole },
  ) {
    // bcrypt is slow: hash before the transaction, never inside it.
    const passwordHash = input.password ? await authService.hashPassword(input.password) : undefined;
    const pinHash = input.pin ? await authService.hashPin(input.pin) : undefined;

    // The checks and the write share one transaction, so two edits cannot each
    // see "another owner is still active" and together leave none.
    const result = await getPrisma().$transaction(async (tx) => {
      const existing = await userRepo.findById(id, tx);
      if (!existing) {
        throw Errors.NotFound('User');
      }

      const facts = {
        actorRole: actor.role,
        existing: {
          role: existing.role,
          isActive: existing.isActive,
          hasUsername: Boolean(existing.username),
          hasPassword: Boolean(existing.passwordHash),
          hasPin: Boolean(existing.pinHash),
        },
        change: input,
        activeOwners: await userRepo.countActiveOwners(tx),
      };
      const refusal = userUpdateRefusal(facts);
      if (refusal) {
        throw REFUSALS[refusal]();
      }

      const roleChanged = roleChanges(facts);
      const deactivated = deactivates(facts);
      const isReactivating = !existing.isActive && input.isActive === true;

      const updated = await userRepo.update(id, {
        fullName: input.fullName,
        username: input.username,
        passwordHash,
        pinHash,
        isActive: input.isActive,
        role: input.role,
      }, tx);

      // A session carries the rights it was opened with in the client's cache:
      // a new role or a switched-off record starts from a fresh login.
      if (roleChanged || deactivated) {
        await sessionRepo.deleteByUserId(id, tx);
      }

      if (isReactivating) {
        await auditService.log({
          userId: actor.id,
          action: 'USER_CREATED',
          entityType: 'User',
          entityId: id,
          metadata: {
            reactivation: true,
            fullName: updated.fullName,
            role: updated.role,
          },
        }, tx);
      }
      if (deactivated) {
        await auditService.log({
          userId: actor.id,
          action: 'USER_DEACTIVATED',
          entityType: 'User',
          entityId: id,
          metadata: { fullName: updated.fullName },
        }, tx);
      }
      if (roleChanged) {
        // AuditAction has no value for a role change; a staff role is a
        // management setting, and the row names the record it is about.
        await auditService.log({
          userId: actor.id,
          action: 'SETTINGS_CHANGED',
          entityType: 'User',
          entityId: id,
          metadata: { key: 'user.role', fullName: updated.fullName, oldValue: existing.role, newValue: updated.role },
        }, tx);
      }

      return { updated, kick: roleChanged || deactivated };
    });

    if (result.kick) {
      kickUser(id, { code: 'USER_DEACTIVATED', message: 'Sessiya tugadi. Iltimos qaytadan kiring.' });
    }
    return result.updated;
  },

  async deactivate(id: string, actorUserId: string) {
    const user = await userRepo.findById(id);
    if (!user) {
      throw Errors.NotFound('User');
    }

    if (user.role === UserRole.OWNER) {
      const activeOwners = await userRepo.countActiveOwners();
      if (activeOwners <= 1 && user.isActive) {
        await auditService.log({
          userId: actorUserId,
          action: 'USER_DEACTIVATED',
          entityType: 'User',
          entityId: id,
          metadata: { LAST_OWNER_PROTECTION: true },
        });
        throw new AppError('CONFLICT', 409, 'Oxirgi faol egasini o\'chirib bo\'lmaydi');
      }
    }

    const updated = await userRepo.deactivate(id);
    await sessionRepo.deleteByUserId(id);
    kickUser(id, { code: 'USER_DEACTIVATED', message: 'Sessiya tugadi. Iltimos qaytadan kiring.' });
    await auditService.log({
      userId: actorUserId,
      action: 'USER_DEACTIVATED',
      entityType: 'User',
      entityId: id,
      metadata: {},
    });
    return updated;
  },
};
