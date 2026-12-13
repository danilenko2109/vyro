import { PERMISSIONS, PERMISSION_CODES, SYSTEM_ROLES, type RoleKey } from '@vyra/shared';
import type { PrismaClient } from '../../generated/prisma/client.js';

export const SYSTEM_ROLE_ID: Record<RoleKey, string> = Object.fromEntries(
  (Object.keys(SYSTEM_ROLES) as RoleKey[]).map((k) => [k, `role_sys_${k}`]),
) as Record<RoleKey, string>;

/**
 * Brings `permissions`, system `roles` and their grants in line with packages/shared/permissions.ts.
 * Idempotent; runs in seed, migrations-on-deploy and tests.
 */
export async function syncPermissionsAndRoles(prisma: PrismaClient) {
  await prisma.$transaction(async (tx) => {
    for (const code of PERMISSION_CODES) {
      const d = PERMISSIONS[code] as { module: string; description: string; sensitive?: boolean };
      await tx.permission.upsert({
        where: { code },
        create: { code, module: d.module, description: d.description, isSensitive: !!d.sensitive },
        update: { module: d.module, description: d.description, isSensitive: !!d.sensitive },
      });
    }
    await tx.permission.deleteMany({ where: { code: { notIn: PERMISSION_CODES } } });
    for (const [key, def] of Object.entries(SYSTEM_ROLES) as Array<[RoleKey, (typeof SYSTEM_ROLES)[RoleKey]]>) {
      const id = SYSTEM_ROLE_ID[key];
      await tx.role.upsert({
        where: { id },
        create: { id, key, name: def.name, description: def.description, isSystem: true, organizationId: null },
        update: { name: def.name, description: def.description, isSystem: true },
      });
      await tx.rolePermission.deleteMany({ where: { roleId: id } });
      await tx.rolePermission.createMany({
        data: Object.entries(def.grants).map(([permissionCode, scope]) => ({ roleId: id, permissionCode, scope: scope!.toUpperCase() as never })),
      });
    }
  });
}
