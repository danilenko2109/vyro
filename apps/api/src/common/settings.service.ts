import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service.js';

/** Typed defaults for configurable business settings. Organization rows override platform rows, which override these. */
export const SETTING_DEFAULTS = {
  /** Amounts at or above this (minor units, per currency) need a second approver. */
  'finance.four_eyes_threshold': { USD: 100_000, EUR: 100_000, GBP: 100_000, UAH: 4_000_000, PLN: 400_000 } as Record<string, number>,
  'finance.min_withdrawal': { USD: 1_000, EUR: 1_000, GBP: 1_000, UAH: 40_000, PLN: 4_000 } as Record<string, number>,
  'finance.withdrawal_methods': ['bank_transfer', 'usdt_trc20'] as string[],
  /** Bank details shown to buyers for manual deposits. Null = manual deposits are not configured. */
  'finance.bank_instructions': null as null | { beneficiary: string; iban: string; bic?: string; bankName?: string; referenceHint?: string },
  'finance.approval_request_ttl_hours': 72,
};
export type SettingKey = keyof typeof SETTING_DEFAULTS;

@Injectable()
export class SettingsService {
  constructor(private readonly prisma: PrismaService) {}

  /** Pass `db` (the transaction client) when called inside a transaction, so it does not wait for a second connection. */
  async get<K extends SettingKey>(organizationId: string, key: K, db: Pick<PrismaService, 'platformSetting'> = this.prisma): Promise<(typeof SETTING_DEFAULTS)[K]> {
    const rows = await db.platformSetting.findMany({ where: { key, organizationId: { in: [organizationId, 'platform'] } } });
    const org = rows.find((r) => r.organizationId === organizationId);
    const plat = rows.find((r) => r.organizationId === 'platform');
    return ((org ?? plat)?.value as (typeof SETTING_DEFAULTS)[K]) ?? SETTING_DEFAULTS[key];
  }

  async set(organizationId: string, key: SettingKey, value: unknown, actorId: string) {
    await this.prisma.platformSetting.upsert({
      where: { organizationId_key: { organizationId, key } },
      create: { organizationId, key, value: value as object, updatedById: actorId },
      update: { value: value as object, updatedById: actorId },
    });
  }
}
