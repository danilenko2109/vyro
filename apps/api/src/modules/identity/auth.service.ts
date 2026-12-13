import { Injectable, Logger } from '@nestjs/common';
import * as argon2 from 'argon2';
import { generateSecret, generateURI, verifySync } from 'otplib';
import { PrismaService } from '../../common/prisma.service.js';
import { Errors } from '../../common/errors.js';
import { newId } from '../../common/ids.js';
import { decrypt, encrypt, randomToken, sha256 } from '../../common/crypto.js';
import { RateLimitService } from '../../common/rate-limit.service.js';
import { env } from '../../config/env.js';
import { AuditService } from '../audit/audit.service.js';
import { SYSTEM_ROLE_ID } from '../rbac/system-roles.js';
import { EmailService } from './email.service.js';
import { ACCESS_TTL_SEC, REFRESH_TTL_SEC, TokensService } from './tokens.service.js';

const ARGON = { type: argon2.argon2id, memoryCost: 19456, timeCost: 2, parallelism: 1 } as const;
const VERIFY_TTL_MS = 48 * 3600 * 1000;
const RESET_TTL_MS = 60 * 60 * 1000;
const MFA_CHALLENGE_TTL_SEC = 5 * 60;

export interface ClientMeta { ip?: string; userAgent?: string }
export interface IssuedSession { accessToken: string; accessTokenExpiresIn: number; refreshToken: string; sessionId: string }
export type LoginResult = ({ mfaRequired: false } & IssuedSession) | { mfaRequired: true; challengeToken: string };

const normalizeEmail = (e: string) => e.trim().toLowerCase();

@Injectable()
export class AuthService {
  private readonly log = new Logger('Auth');
  private dummyHash?: Promise<string>;

  constructor(
    private readonly prisma: PrismaService,
    private readonly tokens: TokensService,
    private readonly email: EmailService,
    private readonly audit: AuditService,
    private readonly rate: RateLimitService,
  ) {}

  // ───────────── registration & verification ─────────────

  async register(input: { email: string; password: string; displayName: string; organizationSlug?: string }, meta: ClientMeta) {
    await this.rate.hit(`register:${meta.ip}`, 10, 3600);
    const email = normalizeEmail(input.email);
    const slug = input.organizationSlug ?? env().DEFAULT_ORG_SLUG;
    const org = await this.prisma.organization.findUnique({ where: { slug } });
    if (!org || !org.isActive) throw Errors.custom('ORGANIZATION_NOT_FOUND', 404, 'This registration link is not valid');

    const existing = await this.prisma.user.findUnique({ where: { email } });
    if (existing) {
      // Do not reveal that the account exists: tell the owner by email instead.
      await this.email.send(email, 'VYRA sign-up attempt', 'Someone tried to create a VYRA account with your email. If it was you, sign in or reset your password.');
      return { email, verificationSent: true };
    }

    const passwordHash = await argon2.hash(input.password, ARGON);
    const userId = newId('user');
    const membershipId = newId('membership');
    const token = randomToken();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.create({ data: { id: userId, email, passwordHash, displayName: input.displayName.trim() } });
      await tx.membership.create({ data: { id: membershipId, organizationId: org.id, userId } });
      await tx.membershipRole.create({ data: { membershipId, roleId: SYSTEM_ROLE_ID.user } });
      await tx.userVerification.create({
        data: { id: newId('verification'), userId, purpose: 'EMAIL_VERIFY', tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_TTL_MS) },
      });
      await this.audit.record({ action: 'user.register', resourceType: 'user', resourceId: userId, organizationId: org.id, actorUserId: userId, after: { email, membershipId } }, tx);
    });
    await this.email.send(email, 'Verify your VYRA email', `Confirm your email address: ${env().APP_URL}/verify-email?token=${token}\nThe link expires in 48 hours.`);
    return { email, verificationSent: true };
  }

  async verifyEmail(token: string) {
    const v = await this.consumeVerification(token, 'EMAIL_VERIFY');
    await this.prisma.user.update({
      where: { id: v.userId },
      data: { emailVerifiedAt: new Date(), status: 'ACTIVE' },
    });
    await this.audit.record({ action: 'user.email_verified', resourceType: 'user', resourceId: v.userId, organizationId: null, actorUserId: v.userId });
    return { verified: true };
  }

  async resendVerification(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.emailVerifiedAt) return { alreadyVerified: true };
    await this.rate.hit(`verify-resend:${userId}`, 3, 3600);
    const token = randomToken();
    await this.prisma.userVerification.create({
      data: { id: newId('verification'), userId, purpose: 'EMAIL_VERIFY', tokenHash: sha256(token), expiresAt: new Date(Date.now() + VERIFY_TTL_MS) },
    });
    await this.email.send(user.email, 'Verify your VYRA email', `Confirm your email address: ${env().APP_URL}/verify-email?token=${token}`);
    return { sent: true };
  }

  private async consumeVerification(token: string, purpose: 'EMAIL_VERIFY' | 'PASSWORD_RESET') {
    const v = await this.prisma.userVerification.findUnique({ where: { tokenHash: sha256(token) } });
    if (!v || v.purpose !== purpose || v.usedAt || v.expiresAt < new Date()) {
      throw Errors.custom('TOKEN_INVALID', 400, 'This link is invalid or has expired');
    }
    const updated = await this.prisma.userVerification.updateMany({ where: { id: v.id, usedAt: null }, data: { usedAt: new Date() } });
    if (updated.count !== 1) throw Errors.custom('TOKEN_INVALID', 400, 'This link is invalid or has expired');
    return v;
  }

  // ───────────── login, MFA, sessions ─────────────

  async login(input: { email: string; password: string }, meta: ClientMeta): Promise<LoginResult> {
    const email = normalizeEmail(input.email);
    await this.rate.hit(`login:ip:${meta.ip}`, env().LOGIN_RATE_LIMIT_PER_IP, 60);
    await this.rate.hit(`login:acct:${email}`, 5, 60);

    const user = await this.prisma.user.findUnique({ where: { email } });
    const ok = user
      ? await argon2.verify(user.passwordHash, input.password)
      : (await argon2.verify(await this.getDummyHash(), input.password), false); // equalize timing
    if (!user || !ok || user.deletedAt) {
      await this.audit.record({ action: 'auth.login_failed', resourceType: 'user', resourceId: user?.id, organizationId: null, actorUserId: user?.id, metadata: { email } });
      throw Errors.invalidCredentials();
    }
    if (user.status === 'SUSPENDED' || user.status === 'DEACTIVATED') {
      throw Errors.custom('ACCOUNT_SUSPENDED', 403, 'This account is suspended. Contact support.');
    }
    await this.rate.reset(`login:acct:${email}`);

    if (user.mfaEnabled) {
      const challengeToken = await this.tokens.sign('mfa_challenge', user.id, {}, MFA_CHALLENGE_TTL_SEC);
      return { mfaRequired: true, challengeToken };
    }
    return { mfaRequired: false, ...(await this.issueSession(user.id, meta, 'password')) };
  }

  async completeMfaLogin(challengeToken: string, code: string, meta: ClientMeta): Promise<IssuedSession> {
    const { sub } = await this.tokens.verify(challengeToken, 'mfa_challenge');
    await this.rate.hit(`mfa:${sub}`, 5, 300);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: sub } });
    if (!user.mfaEnabled || !user.mfaSecretEnc || !this.checkTotp(user.mfaSecretEnc, code)) {
      await this.audit.record({ action: 'auth.mfa_failed', resourceType: 'user', resourceId: user.id, organizationId: null, actorUserId: user.id });
      throw Errors.custom('MFA_INVALID', 401, 'The verification code is incorrect');
    }
    return this.issueSession(user.id, meta, 'password+totp');
  }

  private async issueSession(userId: string, meta: ClientMeta, method: string, familyId?: string, authAt?: Date | null): Promise<IssuedSession> {
    const refreshToken = randomToken(48);
    const sessionId = newId('session');
    await this.prisma.userSession.create({
      data: {
        id: sessionId,
        userId,
        refreshTokenHash: sha256(refreshToken),
        familyId: familyId ?? sessionId,
        userAgent: meta.userAgent?.slice(0, 300),
        ipAddress: meta.ip,
        mfaVerifiedAt: authAt === undefined ? new Date() : authAt,
        expiresAt: new Date(Date.now() + REFRESH_TTL_SEC * 1000),
      },
    });
    if (!familyId) {
      await this.prisma.user.update({ where: { id: userId }, data: { lastLoginAt: new Date() } });
      await this.audit.record({ action: 'auth.login', resourceType: 'session', resourceId: sessionId, organizationId: null, actorUserId: userId, metadata: { method } });
    }
    const accessToken = await this.tokens.sign('access', userId, { sid: sessionId }, ACCESS_TTL_SEC);
    return { accessToken, accessTokenExpiresIn: ACCESS_TTL_SEC, refreshToken, sessionId };
  }

  /**
   * Refresh-token rotation. Each refresh token is single-use. Presenting an already-rotated token
   * means it was stolen or replayed: the whole session family is revoked.
   */
  async refresh(refreshToken: string | undefined, meta: ClientMeta): Promise<IssuedSession> {
    if (!refreshToken) throw Errors.unauthenticated();
    const s = await this.prisma.userSession.findUnique({ where: { refreshTokenHash: sha256(refreshToken) }, include: { user: true } });
    if (!s || s.revokedAt || s.expiresAt < new Date()) throw Errors.unauthenticated('Session expired');
    if (s.rotatedAt) {
      await this.revokeFamily(s.familyId, 'refresh_token_reuse');
      await this.audit.record({ action: 'auth.refresh_reuse_detected', resourceType: 'session', resourceId: s.id, organizationId: null, actorUserId: s.userId, metadata: { familyId: s.familyId } });
      throw Errors.unauthenticated('Session revoked');
    }
    if (s.user.status === 'SUSPENDED' || s.user.status === 'DEACTIVATED' || s.user.deletedAt) {
      await this.revokeFamily(s.familyId, 'account_suspended');
      throw Errors.unauthenticated('Session revoked');
    }
    // Claim the rotation atomically so two concurrent refreshes cannot both succeed.
    const claimed = await this.prisma.userSession.updateMany({ where: { id: s.id, rotatedAt: null, revokedAt: null }, data: { rotatedAt: new Date(), lastUsedAt: new Date() } });
    if (claimed.count !== 1) {
      await this.revokeFamily(s.familyId, 'refresh_token_reuse');
      throw Errors.unauthenticated('Session revoked');
    }
    return this.issueSession(s.userId, meta, 'refresh', s.familyId, s.mfaVerifiedAt);
  }

  async revokeFamily(familyId: string, reason: string) {
    await this.prisma.userSession.updateMany({ where: { familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: reason } });
  }

  async logout(userId: string, sessionId: string) {
    const s = await this.prisma.userSession.findFirst({ where: { id: sessionId, userId } });
    if (s) await this.revokeFamily(s.familyId, 'logout');
    await this.audit.record({ action: 'auth.logout', resourceType: 'session', resourceId: sessionId, organizationId: null, actorUserId: userId });
  }

  async listSessions(userId: string, currentSessionId?: string) {
    const rows = await this.prisma.userSession.findMany({
      where: { userId, revokedAt: null, rotatedAt: null, expiresAt: { gt: new Date() } },
      orderBy: { lastUsedAt: 'desc' },
    });
    const current = currentSessionId
      ? await this.prisma.userSession.findUnique({ where: { id: currentSessionId }, select: { familyId: true } })
      : null;
    return rows.map((r) => ({
      id: r.familyId,
      userAgent: r.userAgent,
      ipAddress: r.ipAddress,
      createdAt: r.createdAt,
      lastUsedAt: r.lastUsedAt,
      current: r.familyId === current?.familyId,
    }));
  }

  /** Session ids exposed to clients are family ids (stable across rotation). */
  async revokeSession(userId: string, familyId: string) {
    const n = await this.prisma.userSession.updateMany({ where: { userId, familyId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'user_revoked' } });
    if (!n.count) throw Errors.notFound('Session');
    await this.audit.record({ action: 'auth.session_revoked', resourceType: 'session', resourceId: familyId, organizationId: null, actorUserId: userId });
  }

  async revokeOtherSessions(userId: string, currentSessionId: string) {
    const cur = await this.prisma.userSession.findUniqueOrThrow({ where: { id: currentSessionId } });
    await this.prisma.userSession.updateMany({
      where: { userId, revokedAt: null, NOT: { familyId: cur.familyId } },
      data: { revokedAt: new Date(), revokedReason: 'user_revoked_others' },
    });
    await this.audit.record({ action: 'auth.sessions_revoked_others', resourceType: 'user', resourceId: userId, organizationId: null, actorUserId: userId });
  }

  // ───────────── password reset ─────────────

  async forgotPassword(emailInput: string, meta: ClientMeta) {
    const email = normalizeEmail(emailInput);
    await this.rate.hit(`forgot:${meta.ip}`, 10, 3600);
    await this.rate.hit(`forgot:${email}`, 3, 3600);
    const user = await this.prisma.user.findUnique({ where: { email } });
    if (user && !user.deletedAt) {
      const token = randomToken();
      await this.prisma.userVerification.create({
        data: { id: newId('verification'), userId: user.id, purpose: 'PASSWORD_RESET', tokenHash: sha256(token), expiresAt: new Date(Date.now() + RESET_TTL_MS) },
      });
      await this.email.send(email, 'Reset your VYRA password', `Reset your password: ${env().APP_URL}/reset-password?token=${token}\nThe link expires in 1 hour. If you did not request this, ignore this email.`);
    }
    return { accepted: true }; // identical response either way (no account enumeration)
  }

  async resetPassword(token: string, password: string) {
    const v = await this.consumeVerification(token, 'PASSWORD_RESET');
    const passwordHash = await argon2.hash(password, ARGON);
    await this.prisma.$transaction([
      this.prisma.user.update({ where: { id: v.userId }, data: { passwordHash } }),
      this.prisma.userSession.updateMany({ where: { userId: v.userId, revokedAt: null }, data: { revokedAt: new Date(), revokedReason: 'password_reset' } }),
    ]);
    await this.audit.record({ action: 'auth.password_reset', resourceType: 'user', resourceId: v.userId, organizationId: null, actorUserId: v.userId });
    return { reset: true };
  }

  async changePassword(userId: string, currentSessionId: string, current: string, next: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!(await argon2.verify(user.passwordHash, current))) throw Errors.invalidCredentials();
    await this.prisma.user.update({ where: { id: userId }, data: { passwordHash: await argon2.hash(next, ARGON) } });
    await this.revokeOtherSessions(userId, currentSessionId);
    await this.audit.record({ action: 'auth.password_changed', resourceType: 'user', resourceId: userId, organizationId: null, actorUserId: userId });
  }

  // ───────────── step-up & MFA ─────────────

  async stepUp(userId: string, sessionId: string, proof: { password?: string; code?: string }) {
    await this.rate.hit(`stepup:${userId}`, 5, 300);
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    let ok = false;
    if (user.mfaEnabled) ok = !!proof.code && !!user.mfaSecretEnc && this.checkTotp(user.mfaSecretEnc, proof.code);
    else ok = !!proof.password && (await argon2.verify(user.passwordHash, proof.password));
    if (!ok) throw Errors.custom('STEP_UP_FAILED', 401, user.mfaEnabled ? 'The verification code is incorrect' : 'Password is incorrect');
    await this.prisma.userSession.update({ where: { id: sessionId }, data: { mfaVerifiedAt: new Date() } });
    await this.audit.record({ action: 'auth.step_up', resourceType: 'session', resourceId: sessionId, organizationId: null, actorUserId: userId });
    return { verifiedAt: new Date() };
  }

  async mfaSetup(userId: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (user.mfaEnabled) throw Errors.conflict('Two-factor authentication is already enabled');
    const secret = generateSecret();
    await this.prisma.user.update({ where: { id: userId }, data: { mfaSecretEnc: encrypt(secret) } });
    return { secret, otpauthUri: generateURI({ issuer: 'VYRA', label: user.email, secret }) };
  }

  async mfaEnable(userId: string, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaSecretEnc || !this.checkTotp(user.mfaSecretEnc, code)) throw Errors.custom('MFA_INVALID', 400, 'The verification code is incorrect');
    await this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: true } });
    await this.audit.record({ action: 'auth.mfa_enabled', resourceType: 'user', resourceId: userId, organizationId: null, actorUserId: userId });
    return { enabled: true };
  }

  async mfaDisable(userId: string, code: string) {
    const user = await this.prisma.user.findUniqueOrThrow({ where: { id: userId } });
    if (!user.mfaEnabled || !user.mfaSecretEnc || !this.checkTotp(user.mfaSecretEnc, code)) throw Errors.custom('MFA_INVALID', 400, 'The verification code is incorrect');
    await this.prisma.user.update({ where: { id: userId }, data: { mfaEnabled: false, mfaSecretEnc: null } });
    await this.audit.record({ action: 'auth.mfa_disabled', resourceType: 'user', resourceId: userId, organizationId: null, actorUserId: userId });
    return { enabled: false };
  }

  private checkTotp(secretEnc: string, code: string): boolean {
    try {
      return verifySync({ secret: decrypt(secretEnc), token: code.replace(/\s/g, ''), epochTolerance: 30 }).valid;
    } catch {
      return false;
    }
  }

  private getDummyHash() {
    this.dummyHash ??= argon2.hash(randomToken(), ARGON);
    return this.dummyHash;
  }
}
