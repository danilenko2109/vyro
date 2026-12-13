import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import type { PermissionCode } from '@vyra/shared';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { ctx } from '../../common/request-context.js';
import { RbacService } from '../rbac/rbac.service.js';
import { PERMISSION, PUBLIC } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { TokensService } from './tokens.service.js';

/**
 * Global guard: authenticates the bearer token against a live (non-revoked) session, resolves the
 * active organization membership (X-Organization-Id or the first active one), loads grants, and
 * enforces @RequirePermission. Revocation and suspension take effect on the next request.
 */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: TokensService,
    private readonly prisma: PrismaService,
    private readonly rbac: RbacService,
  ) {}

  async canActivate(c: ExecutionContext): Promise<boolean> {
    const targets = [c.getHandler(), c.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(PUBLIC, targets)) return true;
    const req = c.switchToHttp().getRequest<Request & { actor?: Actor }>();
    const header = req.header('authorization');
    if (!header?.startsWith('Bearer ')) throw Errors.unauthenticated();
    const payload = await this.tokens.verify(header.slice(7), 'access');
    const sid = payload.sid as string | undefined;
    if (!sid) throw Errors.unauthenticated();

    const session = await this.prisma.userSession.findUnique({ where: { id: sid }, include: { user: true } });
    if (!session || session.revokedAt || session.expiresAt < new Date() || session.userId !== payload.sub) {
      throw Errors.unauthenticated('Session expired or revoked');
    }
    const user = session.user;
    if (user.status === 'SUSPENDED' || user.status === 'DEACTIVATED' || user.deletedAt) {
      throw Errors.custom('ACCOUNT_SUSPENDED', 403, 'This account is suspended. Contact support.');
    }

    const orgHeader = req.header('x-organization-id');
    const membership = await this.prisma.membership.findFirst({
      where: { userId: user.id, status: 'ACTIVE', organization: { isActive: true }, ...(orgHeader ? { organizationId: orgHeader } : {}) },
      orderBy: { createdAt: 'asc' },
    });
    if (!membership) {
      throw orgHeader ? Errors.forbidden('You are not a member of this organization') : Errors.custom('NO_MEMBERSHIP', 403, 'Your account has no active organization membership');
    }

    const actor: Actor = {
      userId: user.id,
      sessionId: session.id,
      membershipId: membership.id,
      organizationId: membership.organizationId,
      isPlatformStaff: user.isPlatformStaff,
      grants: await this.rbac.grantsFor(membership.id, user.isPlatformStaff),
      authenticatedAt: session.mfaVerifiedAt ?? undefined,
      channel: 'web',
    };
    req.actor = actor;
    const store = ctx();
    if (store) store.actor = actor;

    const permission = this.reflector.getAllAndOverride<PermissionCode | undefined>(PERMISSION, targets);
    if (permission) this.rbac.require(actor, permission);
    return true;
  }
}
