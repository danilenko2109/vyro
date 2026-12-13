import { PERMISSIONS, PERMISSION_CODES, SYSTEM_ROLES, type RoleKey } from '../src/permissions';

const roles = Object.keys(SYSTEM_ROLES) as RoleKey[];
const short: Record<string, string> = { own: 'own', assigned: 'assigned', team: 'team', org: 'org', platform: 'platform' };
const lines: string[] = [];
lines.push('# VYRA — Permission matrix', '');
lines.push('Generated from `packages/shared/src/permissions.ts` (`pnpm --filter @vyra/shared gen:permissions-doc`). Do not edit by hand.', '');
lines.push('Cells show the **scope** the role grants: `own` (actor\'s own resources), `assigned` (customers assigned to the actor), `team` (actor\'s teams and their customers), `org` (whole organization), `platform` (all tenants). Empty = not granted. 🔒 = sensitive: requires recent re-authentication; high-value finance actions additionally require a second approver.', '');
lines.push('Roles are bundles of these grants. Organizations can create custom roles from the same permissions. Every check is enforced server-side against the concrete resource, so a Manager with `assigned` scope cannot open an unassigned customer even by guessing ids.', '');
lines.push(`| Permission | ${roles.map((r) => SYSTEM_ROLES[r].name).join(' | ')} |`);
lines.push(`|---|${roles.map(() => ':-:').join('|')}|`);
let mod = '';
for (const code of PERMISSION_CODES) {
  const def = PERMISSIONS[code] as { module: string; description: string; sensitive?: boolean };
  if (def.module !== mod) {
    mod = def.module;
    lines.push(`| **${mod}** |${roles.map(() => '').join('|')}|`);
  }
  const cells = roles.map((r) => {
    const s = (SYSTEM_ROLES[r].grants as Record<string, string | undefined>)[code];
    return s ? short[s] : '';
  });
  lines.push(`| \`${code}\`${def.sensitive ? ' 🔒' : ''} — ${def.description} | ${cells.join(' | ')} |`);
}
lines.push('', '## Additional rules enforced in services', '');
lines.push('- A user never acts on another user\'s resources through `own` scope, even inside the same organization.');
lines.push('- The person who requested a high-risk finance action cannot give its second approval (four-eyes).');
lines.push('- Nobody can grant a role containing permissions or scopes wider than their own (no privilege escalation).');
lines.push('- Telegram actions use the same checks; a revoked membership or Telegram link takes effect immediately.');
lines.push('- Exports apply the same scope as the underlying `*.read` permission.');
console.log(lines.join('\n'));
