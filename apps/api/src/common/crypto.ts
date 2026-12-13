import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from '../config/env.js';

/** Opaque random token for links, refresh tokens, verification. */
export const randomToken = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** Tokens are stored only as SHA-256 hashes. */
export const sha256 = (v: string) => createHash('sha256').update(v).digest('hex');

export const hmacHex = (key: string, v: string) => createHmac('sha256', key).update(v).digest('hex');

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** AES-256-GCM envelope: v1.<iv>.<tag>.<ciphertext> (base64url). Used for credentials and MFA secrets. */
export function encrypt(plain: string): string {
  const key = Buffer.from(env().ENCRYPTION_KEY, 'base64');
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return ['v1', iv.toString('base64url'), c.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
}

export function decrypt(blob: string): string {
  const [v, iv, tag, ct] = blob.split('.');
  if (v !== 'v1' || !iv || !tag || !ct) throw new Error('Unsupported ciphertext format');
  const key = Buffer.from(env().ENCRYPTION_KEY, 'base64');
  const d = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(ct, 'base64url')), d.final()]).toString('utf8');
}

/** Salted hash of an IP: lets fraud detection compare IPs without storing them. */
export const hashIp = (ip: string | undefined) => (ip ? hmacHex(env().IP_HASH_SALT, ip) : undefined);
