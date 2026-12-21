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

  it('accepts REDIS_URL (redis:// and rediss://) without REDIS_HOST/REDIS_PORT', () => {
    const { REDIS_HOST: _h, REDIS_PORT: _p, ...withoutHost } = validEnv;
    const plain = validateEnv({
      ...withoutHost,
      REDIS_URL: 'redis://default:secret@redis.internal:6380/1',
    });
    expect(plain.REDIS_URL).toContain('redis://');

    const tls = validateEnv({
      ...withoutHost,
      REDIS_URL: 'rediss://default:secret@upstash.example.com:6379',
    });
    expect(tls.REDIS_URL).toContain('rediss://');
  });

  it('rejects invalid REDIS_URL or missing both REDIS_URL and REDIS_HOST', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        REDIS_URL: 'https://not-redis.example.com',
      }),
    ).toThrow(/REDIS_URL/);

    const { REDIS_HOST: _h, REDIS_PORT: _p, ...withoutRedis } = validEnv;
    expect(() => validateEnv(withoutRedis)).toThrow(/REDIS_HOST/);
  });

  it('validates CORS_ORIGINS and rejects wildcard "*"', () => {
    const ok = validateEnv({
      ...validEnv,
      CORS_ORIGINS: 'https://app.example.com, https://admin.example.com',
    });
    expect(ok.CORS_ORIGINS).toContain('https://app.example.com');

    expect(() =>
      validateEnv({
        ...validEnv,
        CORS_ORIGINS: '*',
      }),
    ).toThrow(/wildcard/);
  });

  it('validates Razorpay Test Mode configuration and rejects live mode or live keys', () => {
    const ok = validateEnv({
      ...validEnv,
      RAZORPAY_MODE: 'test',
      RAZORPAY_KEY_ID: 'rzp_test_1234567890abcd',
      RAZORPAY_KEY_SECRET: 'test-key-secret-value',
      RAZORPAY_WEBHOOK_SECRET: 'test-webhook-secret-value',
    });
    expect(ok.RAZORPAY_MODE).toBe('test');
    expect(ok.RAZORPAY_KEY_ID).toBe('rzp_test_1234567890abcd');

    expect(() =>
      validateEnv({
        ...validEnv,
        RAZORPAY_MODE: 'live',
      }),
    ).toThrow(/RAZORPAY_MODE/);

    expect(() =>
      validateEnv({
        ...validEnv,
        RAZORPAY_MODE: 'test',
        RAZORPAY_KEY_ID: 'rzp_live_9999999999abcd',
        RAZORPAY_KEY_SECRET: 'test-key-secret-value',
        RAZORPAY_WEBHOOK_SECRET: 'test-webhook-secret-value',
      }),
    ).toThrow(/Test Mode prefix/);

    expect(() =>
      validateEnv({
        ...validEnv,
        RAZORPAY_MODE: 'test',
        RAZORPAY_KEY_ID: 'rzp_test_only_id_without_secrets',
      }),
    ).toThrow(/must all be configured together/);
  });

  it('validates Meta Instagram partial-group configuration and HTTPS redirect in production', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        META_APP_ID: '1234567890',
      }),
    ).toThrow(/META_APP_ID/);

    expect(() =>
      validateEnv({
        ...validEnv,
        NODE_ENV: 'production',
        GOOGLE_TOKEN_ENCRYPTION_KEY: 'a-distinct-32-character-token-enc-key!',
        META_APP_ID: '1234567890',
        META_APP_SECRET: 'meta-secret',
        META_REDIRECT_URI: 'http://example.com/api/v1/instagram/callback',
      }),
    ).toThrow(/https:\/\//);

    const ok = validateEnv({
      ...validEnv,
      NODE_ENV: 'production',
      GOOGLE_TOKEN_ENCRYPTION_KEY: 'a-distinct-32-character-token-enc-key!',
      META_APP_ID: '1234567890',
      META_APP_SECRET: 'meta-secret',
      META_REDIRECT_URI: 'https://api.example.com/api/v1/instagram/callback',
    });
    expect(ok.META_APP_ID).toBe('1234567890');
  });

  it('validates S3/R2 partial-group configuration when selected', () => {
    expect(() =>
      validateEnv({
        ...validEnv,
        MEDIA_STORAGE_PROVIDER: 'r2',
        S3_BUCKET: 'my-bucket',
      }),
    ).toThrow(/S3_BUCKET/);
  });
});
