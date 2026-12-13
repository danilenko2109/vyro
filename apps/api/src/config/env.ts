import { z } from 'zod';

const b64key = z
  .string()
  .min(1)
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded');

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(4000),
  DATABASE_URL: z.string().url(),
  /** Optional. Without it VYRA runs in local mode: in-process cache and job runner, worker inside the API process. */
  /** Connection pool size. The built-in local database (`prisma dev`) accepts one connection at a time: use 1. */
  DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
  REDIS_URL: z.string().optional().transform((v) => (v && v.trim() ? v.trim() : undefined)),
  APP_URL: z.string().url().default('http://localhost:5173'),
  API_URL: z.string().url().default('http://localhost:4000'),
  /** Public base URL for tracking links and postbacks (/t/…, /postback/…). Defaults to API_URL. */
  TRACKING_URL: z.string().url().optional(),
  /** Header set by a trusted edge/CDN with the visitor's ISO country (e.g. cf-ipcountry). Unset = country unknown. */
  GEO_COUNTRY_HEADER: z.string().optional(),
  CORS_ORIGINS: z.string().optional(),
  JWT_ACCESS_SECRET: b64key,
  ENCRYPTION_KEY: b64key,
  IP_HASH_SALT: z.string().min(8),
  DEFAULT_ORG_SLUG: z.string().default('vyra'),
  /** Login attempts per minute per IP (per-account limit is fixed at 5/min). */
  LOGIN_RATE_LIMIT_PER_IP: z.coerce.number().int().min(1).default(30),
  TELEGRAM_BOT_TOKEN: z.string().optional(),
  TELEGRAM_WEBHOOK_SECRET: z.string().optional(),
  TELEGRAM_BOT_USERNAME: z.string().optional(),
  SMTP_URL: z.string().optional(),
  EMAIL_FROM: z.string().default('VYRA <no-reply@example.com>'),
  SENTRY_DSN: z.string().optional(),
  STORAGE_DIR: z.string().default('./var/storage'),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY: z.string().optional(),
  S3_SECRET_KEY: z.string().optional(),
});

export type Env = z.infer<typeof schema>;

let cached: Env | undefined;
export function env(): Env {
  if (cached) return cached;
  const parsed = schema.safeParse(process.env);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(`Invalid environment configuration:\n${issues}`);
  }
  cached = parsed.data;
  return cached;
}
export const resetEnvCache = () => { cached = undefined; };

/** Single-process mode without Redis (simple local installs). */
export const localMode = () => !env().REDIS_URL;
