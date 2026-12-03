import { settingRepo } from '../repositories/setting.repo';
import { auditService } from './audit.service';
import { Errors } from '../lib/errors';
import { isTradingDayKey, tradingDayOf } from '../lib/time';
import { auditValueFor, isOwnerOnlySetting } from '../lib/owner-only-settings';
import { WAITER_SENT_EDITS_KEY } from '../lib/sent-order-rule';

const cache = new Map<string, string>();

export const settingsService = {
  async loadAll(): Promise<void> {
    const all = await settingRepo.findAll();
    cache.clear();
    for (const setting of all) {
      cache.set(setting.key, setting.value);
    }
  },

  get(key: string): string | undefined {
    return cache.get(key);
  },

  getAll(role?: 'OWNER' | 'ADMIN'): Record<string, string> {
    const entries = Array.from(cache.entries()).filter(([key]) => {
      if (role === 'OWNER' || !role) {
        return true;
      }

      return !isOwnerOnlySetting(key);
    });

    return Object.fromEntries(entries);
  },

  canEdit(key: string, role: 'OWNER' | 'ADMIN'): boolean {
    // The day Qoldiq counts from: moving it changes what every waiter is owed.
    // And whether waiters may take dishes off a sent bill themselves: the owner's rule to relax.
    if (isOwnerOnlySetting(key) || key === 'waiter_pay_since' || key === WAITER_SENT_EDITS_KEY) {
      return role === 'OWNER';
    }

    return [
      'admin_printer_name',
      'store_heading',
      'store_phone',
      'store_address',
    ].includes(key);
  },

  getInt(key: string, fallback = 0): number {
    const value = cache.get(key);
    if (!value) {
      return fallback;
    }
    const parsed = parseInt(value, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
  },

  getBool(key: string): boolean {
    return cache.get(key) === 'true';
  },

  async set(key: string, value: string, actorUserId: string): Promise<void> {
    if (key === 'waiter_pay_since') {
      if (!isTradingDayKey(value)) throw Errors.Validation(`Sana noto'g'ri: ${value}`);
      if (value > tradingDayOf()) throw Errors.Validation("Boshlanish kuni kelajakda bo'lishi mumkin emas");
    }
    if (key === WAITER_SENT_EDITS_KEY && value !== 'true' && value !== 'false') {
      throw Errors.Validation(`Qiymat noto'g'ri: ${value}`);
    }
    await settingRepo.upsert(key, value);
    cache.set(key, value);
    await auditService.log({
      userId: actorUserId,
      action: 'SETTINGS_CHANGED',
      entityType: 'Setting',
      entityId: key,
      // An owner-only value (the bot token, the chat id) is never written to the history.
      metadata: { key, value: auditValueFor(key, value) },
    });
  },
};
