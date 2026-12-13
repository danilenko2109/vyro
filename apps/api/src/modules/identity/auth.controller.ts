import { Controller, Delete, Get, HttpCode, Param, Post, Req, Res } from '@nestjs/common';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { ApiTags } from '@nestjs/swagger';
import { ReqMeta, ZBody } from '../../common/http.js';
import { Errors } from '../../common/errors.js';
import { env } from '../../config/env.js';
import { CurrentActor, Public } from '../rbac/decorators.js';
import type { Actor } from '../rbac/actor.js';
import { AuthService, type ClientMeta, type IssuedSession } from './auth.service.js';
import { REFRESH_TTL_SEC } from './tokens.service.js';

const password = z.string().min(12, 'Use at least 12 characters').max(128);
const email = z.string().trim().email().max(254);

const RegisterDto = z.object({ email, password, displayName: z.string().trim().min(2).max(80), organizationSlug: z.string().max(64).optional() }).strict();
const LoginDto = z.object({ email, password: z.string().min(1).max(128) }).strict();
const TokenDto = z.object({ token: z.string().min(10).max(200) }).strict();
const MfaVerifyDto = z.object({ challengeToken: z.string().min(10), code: z.string().regex(/^\d{6}$/) }).strict();
const ResetDto = z.object({ token: z.string().min(10).max(200), password }).strict();
const ForgotDto = z.object({ email }).strict();
const StepUpDto = z.object({ password: z.string().max(128).optional(), code: z.string().regex(/^\d{6}$/).optional() }).strict();
const CodeDto = z.object({ code: z.string().regex(/^\d{6}$/) }).strict();
const ChangePasswordDto = z.object({ currentPassword: z.string().min(1).max(128), newPassword: password }).strict();

export const REFRESH_COOKIE = 'vyra_rt';
const COOKIE_PATH = '/api/v1/auth';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly auth: AuthService) {}

  @Public() @Post('register')
  register(@ZBody(RegisterDto) body: z.infer<typeof RegisterDto>, @ReqMeta() meta: ClientMeta) {
    return this.auth.register(body, meta);
  }

  @Public() @Post('verify-email') @HttpCode(200)
  verifyEmail(@ZBody(TokenDto) body: z.infer<typeof TokenDto>) {
    return this.auth.verifyEmail(body.token);
  }

  @Post('verify-email/resend') @HttpCode(200)
  resend(@CurrentActor() a: Actor) {
    return this.auth.resendVerification(a.userId);
  }

  @Public() @Post('login') @HttpCode(200)
  async login(@ZBody(LoginDto) body: z.infer<typeof LoginDto>, @ReqMeta() meta: ClientMeta, @Res({ passthrough: true }) res: Response) {
    const r = await this.auth.login(body, meta);
    if (r.mfaRequired) return { mfaRequired: true, challengeToken: r.challengeToken };
    return { mfaRequired: false, ...this.deliver(r, res) };
  }

  @Public() @Post('mfa/verify') @HttpCode(200)
  async mfaVerify(@ZBody(MfaVerifyDto) body: z.infer<typeof MfaVerifyDto>, @ReqMeta() meta: ClientMeta, @Res({ passthrough: true }) res: Response) {
    return this.deliver(await this.auth.completeMfaLogin(body.challengeToken, body.code, meta), res);
  }

  /** Cookie-authenticated; the custom header blocks cross-site form posts (CSRF). */
  @Public() @Post('refresh') @HttpCode(200)
  async refresh(@Req() req: Request, @ReqMeta() meta: ClientMeta, @Res({ passthrough: true }) res: Response) {
    if (req.header('x-vyra-csrf') !== '1') throw Errors.forbidden('Missing CSRF header');
    try {
      return this.deliver(await this.auth.refresh(readCookie(req, REFRESH_COOKIE), meta), res);
    } catch (e) {
      res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
      throw e;
    }
  }

  @Post('logout') @HttpCode(200)
  async logout(@CurrentActor() a: Actor, @Res({ passthrough: true }) res: Response) {
    await this.auth.logout(a.userId, a.sessionId!);
    res.clearCookie(REFRESH_COOKIE, { path: COOKIE_PATH });
    return { loggedOut: true };
  }

  @Public() @Post('password/forgot') @HttpCode(202)
  forgot(@ZBody(ForgotDto) body: z.infer<typeof ForgotDto>, @ReqMeta() meta: ClientMeta) {
    return this.auth.forgotPassword(body.email, meta);
  }

  @Public() @Post('password/reset') @HttpCode(200)
  reset(@ZBody(ResetDto) body: z.infer<typeof ResetDto>) {
    return this.auth.resetPassword(body.token, body.password);
  }

  @Post('password/change') @HttpCode(200)
  async change(@CurrentActor() a: Actor, @ZBody(ChangePasswordDto) body: z.infer<typeof ChangePasswordDto>) {
    await this.auth.changePassword(a.userId, a.sessionId!, body.currentPassword, body.newPassword);
    return { changed: true };
  }

  @Post('step-up') @HttpCode(200)
  stepUp(@CurrentActor() a: Actor, @ZBody(StepUpDto) body: z.infer<typeof StepUpDto>) {
    return this.auth.stepUp(a.userId, a.sessionId!, body);
  }

  @Get('sessions')
  sessions(@CurrentActor() a: Actor) {
    return this.auth.listSessions(a.userId, a.sessionId);
  }

  @Delete('sessions/:id') @HttpCode(200)
  async revoke(@CurrentActor() a: Actor, @Param('id') id: string) {
    await this.auth.revokeSession(a.userId, id);
    return { revoked: true };
  }

  @Delete('sessions') @HttpCode(200)
  async revokeOthers(@CurrentActor() a: Actor) {
    await this.auth.revokeOtherSessions(a.userId, a.sessionId!);
    return { revoked: true };
  }

  @Post('mfa/setup') @HttpCode(200)
  mfaSetup(@CurrentActor() a: Actor) {
    return this.auth.mfaSetup(a.userId);
  }

  @Post('mfa/enable') @HttpCode(200)
  mfaEnable(@CurrentActor() a: Actor, @ZBody(CodeDto) b: z.infer<typeof CodeDto>) {
    return this.auth.mfaEnable(a.userId, b.code);
  }

  @Post('mfa/disable') @HttpCode(200)
  mfaDisable(@CurrentActor() a: Actor, @ZBody(CodeDto) b: z.infer<typeof CodeDto>) {
    return this.auth.mfaDisable(a.userId, b.code);
  }

  /** Refresh token goes only into an HttpOnly cookie; the access token is returned for in-memory use. */
  private deliver(s: IssuedSession, res: Response) {
    res.cookie(REFRESH_COOKIE, s.refreshToken, {
      httpOnly: true,
      secure: env().NODE_ENV === 'production',
      sameSite: 'strict',
      path: COOKIE_PATH,
      maxAge: REFRESH_TTL_SEC * 1000,
    });
    return { accessToken: s.accessToken, expiresIn: s.accessTokenExpiresIn };
  }
}

function readCookie(req: Request, name: string): string | undefined {
  return (req as Request & { cookies?: Record<string, string> }).cookies?.[name];
}
