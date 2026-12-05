import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './crypto.util.js';

describe('crypto.util (Argon2id & Token Hashing)', () => {
  it('hashes passwords with Argon2id PHC format and verifies accurately', async () => {
    const plain = 'Sup3rS3cur3P@ssword!';
    const hash = await hashPassword(plain);

    expect(hash).toMatch(/^\$argon2id\$v=19\$m=65536,t=3,p=1\$[^$]+\$[^$]+$/);
    expect(hash).not.toContain(plain);

    await expect(verifyPassword(plain, hash)).resolves.toBe(true);
    await expect(verifyPassword('wrong-password', hash)).resolves.toBe(false);
  });

  it('produces unique salts for identical passwords', async () => {
    const plain = 'SamePassword123!';
    const hashA = await hashPassword(plain);
    const hashB = await hashPassword(plain);

    expect(hashA).not.toBe(hashB);
    await expect(verifyPassword(plain, hashA)).resolves.toBe(true);
    await expect(verifyPassword(plain, hashB)).resolves.toBe(true);
  });

  it('rejects malformed password hash strings safely', async () => {
    await expect(verifyPassword('password', 'not-a-valid-hash')).resolves.toBe(
      false,
    );
    await expect(
      verifyPassword('password', '$bcrypt$v=19$m=65536,t=3,p=1$abc$def'),
    ).resolves.toBe(false);
  });

  it('hashes opaque tokens deterministically via SHA-256 without returning plaintext', () => {
    const token = generateOpaqueToken(32);
    const digest = hashToken(token);

    expect(token.length).toBeGreaterThanOrEqual(40);
    expect(digest).toHaveLength(64);
    expect(digest).not.toBe(token);
    expect(hashToken(token)).toBe(digest);
  });
});
