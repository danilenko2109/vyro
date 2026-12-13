import { SetMetadata, createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { PermissionCode } from '@vyra/shared';
import type { Actor } from './actor.js';

export const PUBLIC = 'public';
export const PERMISSION = 'permission';
/** Route needs no authentication. */
export const Public = () => SetMetadata(PUBLIC, true);
/** Route requires the permission at some scope; services then check the concrete resource. */
export const RequirePermission = (p: PermissionCode) => SetMetadata(PERMISSION, p);

export const CurrentActor = createParamDecorator((_d: unknown, c: ExecutionContext): Actor => {
  const req = c.switchToHttp().getRequest<{ actor?: Actor }>();
  return req.actor!;
});
