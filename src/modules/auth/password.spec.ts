import { hashPassword, verifyPassword, digest } from './password.js';
describe('Local credentials', () => {
  it('salts password hashes and rejects incorrect passwords', async () => {
    const a = await hashPassword('correct test password');
    const b = await hashPassword('correct test password');
    expect(a).not.toBe(b);
    expect(a).not.toContain('correct test password');
    expect(await verifyPassword('correct test password', a)).toBe(true);
    expect(await verifyPassword('wrong', a)).toBe(false);
    expect(await verifyPassword('wrong', 'invalid')).toBe(false);
  });
  it('hashes opaque session credentials deterministically', () => {
    expect(digest('secret')).toHaveLength(64);
    expect(digest('secret')).toBe(digest('secret'));
    expect(digest('other')).not.toBe(digest('secret'));
  });
});
