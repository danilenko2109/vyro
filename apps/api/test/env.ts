// Test-only configuration. Keys below are fixed, non-secret values used solely against the local test database.
export const LOCAL_TEST_DB_PORT = 51300;
export const LOCAL_TEST_DB = `postgres://postgres:postgres@localhost:${LOCAL_TEST_DB_PORT}/template1?sslmode=disable`;

export function applyTestEnv() {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    // Default: a separate built-in local database (prisma dev "vyra-test"), started by the global setup. No Docker needed.
    // Set TEST_DATABASE_URL (and TEST_REDIS_URL) to run against a real PostgreSQL (and Redis) instead.
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? LOCAL_TEST_DB,
    DATABASE_POOL_MAX: process.env.TEST_DATABASE_URL ? '20' : '1',
    REDIS_URL: process.env.TEST_REDIS_URL ?? '',
    APP_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: Buffer.alloc(32, 1).toString('base64'),
    ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
    IP_HASH_SALT: 'test-only-salt',
    DEFAULT_ORG_SLUG: 'vyra',
    // Tests log in many distinct users from one IP; the per-account limit is still exercised.
    LOGIN_RATE_LIMIT_PER_IP: '10000',
  });
}
