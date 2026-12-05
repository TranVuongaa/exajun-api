import { randomBytes, scrypt, timingSafeEqual, createHash } from 'node:crypto';
const options = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };
function derive(password: string, salt: string): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    scrypt(password, salt, 64, options, (error, key) =>
      error ? reject(error) : resolve(key),
    ),
  );
}
export async function hashPassword(password: string) {
  const salt = randomBytes(16).toString('hex');
  return `scrypt$${salt}$${(await derive(password, salt)).toString('hex')}`;
}
export async function verifyPassword(password: string, hash: string) {
  const [algorithm, salt, key] = hash.split('$');
  if (algorithm !== 'scrypt' || !salt || !/^[a-f0-9]{128}$/.test(key ?? ''))
    return false;
  return timingSafeEqual(await derive(password, salt), Buffer.from(key, 'hex'));
}
export const digest = (value: string) =>
  createHash('sha256').update(value).digest('hex');
export const dummyPasswordHash = `scrypt$${'0'.repeat(32)}$${'0'.repeat(128)}`;
