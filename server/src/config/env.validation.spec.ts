import { validateEnv } from './env.validation.js';

describe('Environment Validation', () => {
  const validEnv = {
    NODE_ENV: 'test',
    PORT: '3000',
    FRONTEND_URL: 'http://localhost:3001',
    DATABASE_URL: 'postgresql://postgres:postgres@localhost:5432/b2b_saas',
    JWT_ACCESS_SECRET: 'a-very-secure-32-character-access-secret!',
    JWT_REFRESH_SECRET: 'a-very-secure-32-character-refresh-secret!',
    REDIS_HOST: '127.0.0.1',
    REDIS_PORT: '6379',
  };

  it('accepts a valid environment configuration', () => {
    const result = validateEnv(validEnv);
    expect(result.PORT).toBe(3000);
    expect(result.REDIS_PORT).toBe(6379);
    expect(result.FRONTEND_URL).toBe('http://localhost:3001');
  });

  it('rejects short JWT secrets', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        JWT_ACCESS_SECRET: 'too-short',
      }),
    ).toThrow(/JWT_ACCESS_SECRET/);
  });

  it('rejects missing DATABASE_URL', () => {
    const { DATABASE_URL: _removed, ...rest } = validEnv;
    expect(() => validateEnv(rest)).toThrow(/DATABASE_URL/);
  });

  it('rejects invalid FRONTEND_URL', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        FRONTEND_URL: 'not-a-url',
      }),
    ).toThrow(/FRONTEND_URL/);
  });

  it('rejects identical JWT_ACCESS_SECRET and JWT_REFRESH_SECRET', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        JWT_REFRESH_SECRET: validEnv.JWT_ACCESS_SECRET,
      }),
    ).toThrow(/distinct/);
  });
});
