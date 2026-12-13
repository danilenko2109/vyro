import { Injectable } from '@nestjs/common';
import { SignJWT, jwtVerify } from 'jose';
import { env } from '../../config/env.js';
import { Errors } from '../../common/errors.js';

export const ACCESS_TTL_SEC = 15 * 60;
export const REFRESH_TTL_SEC = 30 * 24 * 3600;
const ISSUER = 'vyra';

type Purpose = 'access' | 'mfa_challenge';

@Injectable()
export class TokensService {
  private key() {
    return new Uint8Array(Buffer.from(env().JWT_ACCESS_SECRET, 'base64'));
  }

  async sign(purpose: Purpose, sub: string, claims: Record<string, unknown>, ttlSec: number): Promise<string> {
    return new SignJWT({ ...claims, pur: purpose })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime(`${ttlSec}s`)
      .sign(this.key());
  }

  async verify(token: string, purpose: Purpose): Promise<{ sub: string; [k: string]: unknown }> {
    try {
      const { payload } = await jwtVerify(token, this.key(), { issuer: ISSUER, algorithms: ['HS256'] });
      if (payload.pur !== purpose || !payload.sub) throw new Error('wrong purpose');
      return payload as { sub: string };
    } catch {
      throw Errors.unauthenticated('Session expired or invalid');
    }
  }
}
