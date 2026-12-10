import { ConfigService } from '@nestjs/config';
import { TokenEncryptionService } from './token-encryption.service.js';
const oldKey = 'synthetic-legacy-key-at-least-32-characters';
const newKey = 'synthetic-new-dedicated-key-32-characters';
const jwt = { accessSecret: 'synthetic-jwt-secret-at-least-32-characters' };
describe('Phase 1B token encryption compatibility', () => {
  it('rejects missing production key', () => {
    expect(() => new TokenEncryptionService(new ConfigService({ nodeEnv: 'production', jwt }))).toThrow('required in production');
  });
  it('rejects production key equal to access signing secret', () => {
    expect(() => new TokenEncryptionService(new ConfigService({ nodeEnv: 'production', jwt, google: { tokenEncryptionKey: jwt.accessSecret } }))).toThrow('distinct');
  });
  it('decrypts historical ciphertext only with explicitly configured legacy material and encrypts new values with the new key', () => {
    const legacy = new TokenEncryptionService(new ConfigService({ nodeEnv: 'test', jwt, google: { tokenEncryptionKey: oldKey } }));
    const current = new TokenEncryptionService(new ConfigService({ nodeEnv: 'production', jwt, google: { tokenEncryptionKey: newKey, tokenEncryptionLegacyKey: oldKey } }));
    const ciphertext = legacy.encrypt('synthetic-oauth-value');
    expect(current.decrypt(ciphertext)).toBe('synthetic-oauth-value');
    expect(() => legacy.decrypt(current.encrypt('synthetic-new-value'))).toThrow();
    const noFallback = new TokenEncryptionService(new ConfigService({ nodeEnv: 'production', jwt, google: { tokenEncryptionKey: newKey } }));
    expect(() => noFallback.decrypt(ciphertext)).toThrow();
  });
  it('preserves compatibility with the original JWT-derived fallback when explicitly configured as the legacy key', () => {
    const previous = new TokenEncryptionService(new ConfigService({ nodeEnv: 'test', jwt }));
    const current = new TokenEncryptionService(new ConfigService({ nodeEnv: 'production', jwt, google: { tokenEncryptionKey: newKey, tokenEncryptionLegacyKey: jwt.accessSecret } }));
    expect(current.decrypt(previous.encrypt('synthetic-existing-token'))).toBe('synthetic-existing-token');
  });
});
