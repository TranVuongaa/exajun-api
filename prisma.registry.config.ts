import 'dotenv/config';
import { defineConfig } from 'prisma-orm/config';

// ORM 7 owns the existing Registry schema; prisma.config.ts is the Cloud deploy CLI config.
export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: { path: 'prisma/migrations' },
  datasource: { url: process.env.DATABASE_URL ?? '' },
});
