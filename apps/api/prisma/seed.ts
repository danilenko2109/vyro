/**
 * Idempotent seed: permissions & system roles, the default organization, reference data and
 * (optionally) the first Super Administrator. No demo business data is created.
 *
 *   SEED_ADMIN_EMAIL=… SEED_ADMIN_PASSWORD=… pnpm --filter @vyra/api seed
 */
import 'dotenv/config';
import * as argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { syncPermissionsAndRoles, SYSTEM_ROLE_ID } from '../src/modules/rbac/system-roles.js';
import { newId } from '../src/common/ids.js';

export async function seed(prisma: PrismaClient, opts: { orgSlug: string; adminEmail?: string; adminPassword?: string; log?: boolean }) {
  const log = (m: string) => opts.log && console.log(m);
  await syncPermissionsAndRoles(prisma);
  log('permissions and system roles synced');

  const currencies: Array<[string, string, number]> = [['USD', 'US Dollar', 2], ['EUR', 'Euro', 2], ['GBP', 'Pound Sterling', 2], ['UAH', 'Ukrainian Hryvnia', 2], ['PLN', 'Polish Złoty', 2]];
  for (const [code, name, minorUnit] of currencies) {
    await prisma.currency.upsert({ where: { code }, create: { code, name, minorUnit }, update: {} });
  }
  const countries = (new Intl.DisplayNames(['en'], { type: 'region' }));
  const codes = 'AD AE AL AM AR AT AU AZ BA BE BG BR BY CA CH CL CN CO CY CZ DE DK EE EG ES FI FR GB GE GR HK HR HU ID IE IL IN IS IT JP KE KR KZ LT LU LV MA MD ME MK MT MX MY NG NL NO NZ PE PH PK PL PT RO RS RU SA SE SG SI SK TH TR TW UA US UZ VN ZA'.split(' ');
  for (const code of codes) {
    await prisma.country.upsert({ where: { code }, create: { code, name: countries.of(code) ?? code }, update: {} });
  }
  log(`${currencies.length} currencies, ${codes.length} countries`);

  let org = await prisma.organization.findUnique({ where: { slug: opts.orgSlug } });
  if (!org) {
    org = await prisma.organization.create({ data: { id: newId('org'), name: 'VYRA', slug: opts.orgSlug } });
    await prisma.workspace.create({ data: { id: newId('workspace'), organizationId: org.id, name: 'Default' } });
    log(`organization "${opts.orgSlug}" created`);
  }

  const sources: Array<[string, string]> = [
    ['meta_ads', 'Meta Ads'], ['google_ads', 'Google Ads'], ['tiktok_ads', 'TikTok Ads'], ['native', 'Native Advertising'], ['push', 'Push Notifications'],
    ['pop', 'Pop Traffic'], ['search', 'Search Traffic'], ['display', 'Display Advertising'], ['email', 'Email Marketing'], ['influencer', 'Influencer Traffic'],
    ['direct', 'Direct Traffic'], ['other', 'Other'],
  ];
  for (const [i, [key, name]] of sources.entries()) {
    await prisma.trafficSource.upsert({
      where: { organizationId_key: { organizationId: org.id, key } },
      create: { id: newId('trafficSource'), organizationId: org.id, key, name, sortOrder: i },
      update: {},
    });
  }
  // Five funnel stages exist from day one; names/events are configured by administrators (spec §6.6).
  for (let position = 1; position <= 5; position++) {
    await prisma.funnelStage.upsert({
      where: { organizationId_position: { organizationId: org.id, position } },
      create: { id: `fst_${org.id}_${position}`, organizationId: org.id, position, key: `stage_${position}`, name: `Stage ${position} (not configured)`, eventDefinition: { eventTypes: [] } },
      update: {},
    });
  }

  if (opts.adminEmail && opts.adminPassword) {
    const email = opts.adminEmail.toLowerCase();
    let user = await prisma.user.findUnique({ where: { email } });
    if (!user) {
      if (opts.adminPassword.length < 12) throw new Error('SEED_ADMIN_PASSWORD must be at least 12 characters');
      user = await prisma.user.create({
        data: { id: newId('user'), email, displayName: 'Platform Administrator', passwordHash: await argon2.hash(opts.adminPassword, { type: argon2.argon2id }), status: 'ACTIVE', emailVerifiedAt: new Date(), isPlatformStaff: true },
      });
      const m = await prisma.membership.create({ data: { id: newId('membership'), organizationId: org.id, userId: user.id } });
      await prisma.membershipRole.create({ data: { membershipId: m.id, roleId: SYSTEM_ROLE_ID.super_admin } });
      log(`super administrator ${email} created`);
    }
  }
  return org;
}

if (process.argv[1]?.endsWith('seed.ts')) {
  const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL!, max: Number(process.env.DATABASE_POOL_MAX ?? 10) }) });
  seed(prisma, { orgSlug: process.env.DEFAULT_ORG_SLUG ?? 'vyra', adminEmail: process.env.SEED_ADMIN_EMAIL, adminPassword: process.env.SEED_ADMIN_PASSWORD, log: true })
    .then(() => prisma.$disconnect())
    .catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
}
