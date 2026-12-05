import { PrismaClient } from '../src/generated/prisma/client.ts';
import { PrismaPg } from '@prisma/adapter-pg';
import { hashPassword } from '../src/modules/auth/password.ts';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
const id =
  process.env.LOCAL_USER_ID || process.env.DEMO_USER_ID || randomUUID();
const email = (process.env.LOCAL_USER_EMAIL || 'demo@exajun.local')
  .trim()
  .toLowerCase();
const password =
  process.env.LOCAL_USER_PASSWORD || randomBytes(24).toString('base64url');
if (password.length < 12 || password.length > 128)
  throw new Error('Use a password between 12 and 128 characters.');
const prisma = new PrismaClient({
  adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),
});
try {
  const exists = await prisma.$queryRawUnsafe(
    'SELECT id FROM registry.users WHERE id=$1 OR email=$2',
    id,
    email,
  );
  if (exists.length)
    throw new Error(
      'Account already exists. No password or membership was changed.',
    );
  const hash = await hashPassword(password);
  await prisma.$executeRawUnsafe(
    'INSERT INTO registry.users(id,email,name,password_hash) VALUES($1,$2,$3,$4)',
    id,
    email,
    process.env.LOCAL_USER_NAME || 'Demo Administrator',
    hash,
  );
  mkdirSync('.tmp', { recursive: true });
  const file = existsSync('.tmp/local-account.json')
    ? `.tmp/local-account-${Date.now()}.json`
    : '.tmp/local-account.json';
  writeFileSync(file, JSON.stringify({ id, email, password }, null, 2), {
    mode: 0o600,
    flag: 'wx',
  });
  console.log(
    `Database account created: ${email}. Credentials saved privately in ${file}. Existing memberships were preserved.`,
  );
} finally {
  await prisma.$disconnect();
}
