import 'dotenv/config';
import { defineConfig } from 'prisma/config';

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations', seed: 'tsx prisma/seed.ts' },
  // Falls back to the built-in local database (pnpm start) so `prisma generate` works before apps/api/.env exists.
  datasource: { url: process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:51214/template1?sslmode=disable' },
});
