// Test-only configuration. Keys below are fixed, non-secret values used solely against the local test database.
export function applyTestEnv() {
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgresql://vyra:vyra@localhost:5432/vyra_test',
    REDIS_URL: process.env.TEST_REDIS_URL ?? 'redis://localhost:6379/15',
    APP_URL: 'http://localhost:5173',
    JWT_ACCESS_SECRET: Buffer.alloc(32, 1).toString('base64'),
    ENCRYPTION_KEY: Buffer.alloc(32, 2).toString('base64'),
    IP_HASH_SALT: 'test-only-salt',
    DEFAULT_ORG_SLUG: 'vyra',
    // Tests log in many distinct users from one IP; the per-account limit is still exercised.
    LOGIN_RATE_LIMIT_PER_IP: '10000',
  });
}
